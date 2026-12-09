# code.py - glider sim controller for a Raspberry Pi Pico running CircuitPython.
# Reads up to 8 AS5600 Hall sensors through a TCA9548A I2C multiplexer plus a few switches,
# and reports them to the PC as a USB joystick (descriptor in boot.py).
import struct
import time

import analogio
import bitbangio
import board
import busio
import digitalio
import pwmio
import usb_cdc
import usb_hid

import config

# sensor type -> (I2C address, angle register, bits per turn)
SENSORS = {"AS5600": (0x36, 0x0C, 12), "AS5048B": (0x40, 0xFE, 14), "MT6701": (0x06, 0x03, 14)}
AS5600_STATUS = 0x0B
AXIS_MAX = 32767


def find_joystick():
    for dev in usb_hid.devices:
        if dev.usage_page == 0x01 and dev.usage == 0x04:
            return dev
    raise RuntimeError("Joystick not found - is boot.py on the board? Unplug and replug after copying it.")


class Sensors:
    """Each sensor normally has its own two pins ("sda"/"scl" in config.py), so sensors with the same fixed
    address need no multiplexer. An axis with "channel" instead goes through a TCA9548A on the shared bus."""
    def __init__(self):
        self.buses = {}
        self.errors = {}
        self.buf = bytearray(2)
        self.adc = {}                                             # analogue inputs, opened on first use

    def analog(self, axis):
        """0-65535 from a potentiometer-type sensor (the airbrake draw-wire) on an ADC pin; 8 readings averaged."""
        pin = axis["pin"]
        if pin not in self.adc:
            self.adc[pin] = analogio.AnalogIn(getattr(board, pin))
        return sum(self.adc[pin].value for _ in range(8)) // 8

    def _bus(self, key):
        if key not in self.buses:
            scl, sda = getattr(board, key[1]), getattr(board, key[0])
            bus = None
            try:
                bus = busio.I2C(scl, sda, frequency=100000)            # hardware I2C where the pins allow it
            except (ValueError, RuntimeError):
                try:
                    bus = bitbangio.I2C(scl, sda, frequency=100000)    # software I2C on any other pin pair
                except (ValueError, RuntimeError) as e:
                    self.errors[key] = str(e)                          # usually missing pull-up resistors
            if bus is not None:
                while not bus.try_lock():
                    pass
            self.buses[key] = bus
        return self.buses[key]

    def _read(self, axis, address, register, count):
        if "sda" in axis:
            bus = self._bus((axis["sda"], axis["scl"]))
            if bus is None:
                raise OSError("bus unavailable")
        else:
            bus = self._bus((config.I2C_SDA, config.I2C_SCL))
            if bus is None:
                raise OSError("bus unavailable")
            bus.writeto(config.MUX_ADDRESS, bytes((1 << axis["channel"],)))
        bus.writeto_then_readfrom(address, bytes((register,)), self.buf, in_end=count)

    def raw_angle(self, axis):
        """Counts for one full turn (0-4095 for AS5600, 0-16383 for AS5048B), or None if the sensor does not answer."""
        if axis.get("sensor") == "ANALOG":
            return self.analog(axis)
        kind = axis.get("sensor", "AS5600")
        address, register, bits = SENSORS[kind]
        try:
            self._read(axis, address, register, 2)
        except OSError:
            return None
        if kind == "AS5600":
            return ((self.buf[0] & 0x0F) << 8) | self.buf[1]
        if kind == "MT6701":
            return (self.buf[0] << 6) | (self.buf[1] >> 2)
        return (self.buf[0] << 6) | (self.buf[1] & 0x3F)

    def magnet_status(self, axis):
        kind = axis.get("sensor", "AS5600")
        if kind == "ANALOG":
            return "analogue input on " + axis["pin"] + ", reading " + str(self.analog(axis))
        if kind != "AS5600":
            if self.raw_angle(axis) is not None:
                return kind + " answering"
            key = (axis.get("sda"), axis.get("scl"))
            return kind + ": " + (self.errors.get(key) or "no sensor found") + " (check wiring and pull-ups)"
        try:
            self._read(axis, SENSORS[kind][0], AS5600_STATUS, 1)
        except OSError:
            return "no sensor found"
        s = self.buf[0]
        if not s & 0x20:
            return "no magnet detected"
        if s & 0x08:
            return "magnet too strong (move it away)"
        if s & 0x10:
            return "magnet too weak (move it closer)"
        return "ok"


class Feel:
    """Stick force feel. The PC sends lines "F <stiffness 0-1> <trim -1..1>" on the second serial port;
    one servo stretches the feel spring, the other slides the roller under the stick for trim."""
    def __init__(self):
        f = config.FEEL
        self.on = f["enabled"] and usb_cdc.data is not None
        if not f["enabled"]:
            return
        self.tension = pwmio.PWMOut(getattr(board, f["tension_pin"]), frequency=50, duty_cycle=0)
        self.trim = pwmio.PWMOut(getattr(board, f["trim_pin"]), frequency=50, duty_cycle=0) if f.get("trim_pin") else None
        self.q = self.q_target = f["idle"]
        self.t_target = 0.0
        self.last_rx = self.last_step = time.monotonic()
        self.line = b""
        if usb_cdc.data is not None:
            usb_cdc.data.timeout = 0

    @staticmethod
    def _duty(us):
        return int(us * 65535 / 20000)

    def update(self):
        f = config.FEEL
        if not f["enabled"]:
            return
        now = time.monotonic()
        port = usb_cdc.data
        if port is not None and port.in_waiting:
            self.line += port.read(port.in_waiting)
            while b"\n" in self.line:
                text, _, self.line = self.line.partition(b"\n")
                parts = text.split()
                if len(parts) == 3 and parts[0] == b"F":
                    try:
                        self.q_target = max(0.0, min(f["limit"], float(parts[1])))
                        self.t_target = max(-1.0, min(1.0, float(parts[2])))
                        self.last_rx = now
                    except ValueError:
                        pass
            self.line = self.line[-64:]
        if now - self.last_rx > f["timeout"]:
            self.q_target, self.t_target = f["idle"], 0.0
        step = f["rate"] * (now - self.last_step)
        self.last_step = now
        self.q += max(-step, min(step, self.q_target - self.q))
        self.tension.duty_cycle = self._duty(f["tension_slack_us"] + self.q * (f["tension_max_us"] - f["tension_slack_us"]))
        if self.trim is None:
            return
        mid, half = (f["trim_up_us"] + f["trim_down_us"]) / 2, (f["trim_up_us"] - f["trim_down_us"]) / 2
        self.trim.duty_cycle = self._duty(mid + self.t_target * half)


def to_fraction(raw, axis):
    """Raw reading -> -1.0 .. +1.0 across the axis travel."""
    if axis.get("sensor") == "ANALOG":                            # linear sensor: map min..max straight onto -1..+1
        value = 2.0 * (raw - axis["min"]) / ((axis["max"] - axis["min"]) or 1) - 1.0
        return max(-1.0, min(1.0, value))
    turn = 1 << SENSORS[axis.get("sensor", "AS5600")][2]
    delta = ((raw - axis["center"] + turn // 2) % turn) - turn // 2   # signed counts from center, wrap-safe
    value = (delta * 360.0 / turn) / axis["span"]
    value = max(-1.0, min(1.0, value))
    return -value if axis["invert"] else value


def deadzone(value):
    d = config.DEADZONE
    if abs(value) <= d:
        return 0.0
    return (value - d if value > 0 else value + d) / (1.0 - d)


def main():
    joystick = find_joystick()
    sensors = Sensors()
    feel = Feel()

    buttons = []
    for pin_name, number in config.BUTTONS.items():
        pin = digitalio.DigitalInOut(getattr(board, pin_name))
        pin.switch_to_input(pull=digitalio.Pull.UP)
        buttons.append((pin, number))

    for name, axis in config.AXES.items():
        print(name, "-", sensors.magnet_status(axis))

    smooth = {name: 0.0 for name in config.AXES}
    last_print = 0.0
    report = bytearray(14)

    while True:
        feel.update()
        raws = {}
        for name, axis in config.AXES.items():
            raw = sensors.raw_angle(axis)
            raws[name] = raw
            if raw is not None:                                   # on a read error keep the last value
                target = to_fraction(raw, axis)
                smooth[name] += (1.0 - config.SMOOTHING) * (target - smooth[name])

        roll = deadzone(smooth["roll"])
        pitch = deadzone(smooth["pitch"])
        rudder = deadzone(smooth["rudder"])
        travel = (smooth["airbrake"] + 1.0) / 2.0                 # 0 = closed, 1 = fully aft
        brake = max(travel - (1.0 - config.BRAKE_ZONE), 0.0) / config.BRAKE_ZONE   # last part of the travel

        bits = 1 if brake > 0.3 else 0                            # button 1 = wheel brake zone
        for pin, number in buttons:
            if not pin.value:                                     # pressed = pulled to GND
                bits |= 1 << (number - 1)

        struct.pack_into(
            "<6hH", report, 0,
            int(roll * AXIS_MAX), int(pitch * AXIS_MAX), int(rudder * AXIS_MAX),
            int((1 - 2 * travel) * AXIS_MAX),                     # +1 closed .. -1 fully aft, the sense a throttle axis uses
            int((brake * 2 - 1) * AXIS_MAX), 0, bits,
        )
        try:
            joystick.send_report(report, 4)
        except OSError:
            pass                                                  # PC asleep or cable unplugged; keep running

        if config.CALIBRATE and time.monotonic() - last_print > 0.5:
            last_print = time.monotonic()
            print("  ".join("{}={}".format(n, raws[n]) for n in config.AXES), " buttons={:04b}".format(bits))
        time.sleep(0.002)


main()
