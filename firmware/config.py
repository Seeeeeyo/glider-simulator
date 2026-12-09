# config.py - everything you tune lives here. Edit, save, and the board restarts by itself.

# Set True to print raw sensor angles on the serial console instead of only flying.
# Use it once to fill in the "center" values below, then set it back to False.
CALIBRATE = False

# One entry per Hall sensor. "channel" is the TCA9548A port the sensor is plugged into.
#   sensor  "MT6701" or "AS5048B" (14-bit, 0-16383 per turn), "AS5600" (12-bit, 0-4095), or "ANALOG" (potentiometer)
#   center  raw reading with the control at neutral
#   span    degrees from center to the stop (stick 20, rudder 18, airbrake drum 159)
#   invert  flip the direction if the axis moves the wrong way in the sim
AXES = {
    # Every sensor has its own SDA/SCL pin pair, so no multiplexer is needed.
    "roll":     {"sensor": "MT6701", "sda": "GP0", "scl": "GP1", "center": 8192, "span": 20.0,  "invert": False},
    "pitch":    {"sensor": "MT6701", "sda": "GP2", "scl": "GP3", "center": 8192, "span": 20.0,  "invert": False},
    "rudder":   {"sensor": "MT6701", "sda": "GP4", "scl": "GP5", "center": 8192, "span": 18.0,  "invert": False},
    # Airbrake: sensor over the printed cord drum. "center" = reading at MID travel; 159 deg = half the drum's 318.
    "airbrake": {"sensor": "MT6701", "sda": "GP6", "scl": "GP7", "center": 8192, "span": 159.0, "invert": False},
}

DEADZONE = 0.02      # fraction of travel around neutral treated as zero (stick and rudder only)
SMOOTHING = 0.5      # 0 = none, 0.9 = heavy; filters sensor noise
BRAKE_ZONE = 0.12    # last part of airbrake travel that becomes the wheel-brake axis (30 of 250 mm, where the TPU bumper is squeezed)

# Button 1 is sent automatically while the airbrake is in its wheel-brake zone.
# Switches: Pico pin name -> joystick button number (2-16). Each switch connects its pin to GND.
BUTTONS = {
    "GP10": 2,   # trim switch on the stick
    "GP11": 3,   # tow release
    "GP12": 4,   # spare (landing gear, ...)
    "GP13": 5,   # spare
}

# Stick force feel: two servos, powered from their own 6 V supply (signal wire and a shared ground to the Pico).
#   pulse lengths are in microseconds; set them so the servo arm does not strain against anything at either end
FEEL = {
    "enabled": True,
    "tension_pin": "GP14", "tension_slack_us": 1000, "tension_max_us": 2000,   # spring slack .. fully stretched
    "trim_pin": None,   # optional second servo that slides the roller for trim: set to "GP15" if you fit it.
                        # Without it, trim still works in the simulator; only the stick's neutral stays put.
    "trim_down_us": 1300, "trim_up_us": 1700,                                  # roller full nose-down .. full nose-up
    "idle": 0.10,       # stiffness (0-1) when the simulator is not sending, so the stick is not completely limp
    "limit": 1.0,       # cap on stiffness; lower it if the stick feels too heavy or the servo runs hot
    "rate": 1.5,        # fastest change of stiffness per second, so the servo never snaps
    "timeout": 2.0,     # seconds without data before falling back to idle
}

# Only used if an axis has "channel" instead of its own pins (older wiring through a TCA9548A multiplexer).
I2C_SDA = "GP8"
I2C_SCL = "GP9"
MUX_ADDRESS = 0x70   # TCA9548A
