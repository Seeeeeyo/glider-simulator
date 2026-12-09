Glider sim controller - electronics and firmware v0.6
The firmware logic was tested against simulated sensors only. It has not run on real hardware yet.

WHAT IT IS
One Raspberry Pi Pico reads 4 Hall angle sensors and the switches, and shows up on the PC as a plain USB
joystick (6 axes, 16 buttons). No driver is needed on Linux; the browser sees it through the Gamepad API.

BUY
  1x Raspberry Pi Pico 2 (or Pico) + micro-USB data cable
  4x MT6701 magnetic encoder board, 14-bit, I2C (roll, pitch, rudder, airbrake), each with its diametric magnet
  Switches: any lever microswitches of the common 28 x 16 x 10 mm "V" size (trim, tow release)
  Cable: old Ethernet cable is ideal (4 cores per sensor)
  From the Mega kit: jumper wires, breadboard, 4.7k resistors (pull-ups, only if a sensor board has none)

WIRING (everything on 3.3 V from the Pico; never 5 V)
  Each sensor board: VCC -> 3V3(OUT) pin 36, GND -> any GND, and its own SDA/SCL pair:
    roll      SDA GP0 (pin 1)   SCL GP1 (pin 2)    rear pillow block of the stick
    pitch     SDA GP2 (pin 4)   SCL GP3 (pin 5)    side of the stick cradle - leave a slack loop, it moves
    rudder    SDA GP4 (pin 6)   SCL GP5 (pin 7)    top of the rudder rocker hub - slack loop, it moves
    airbrake  SDA GP6 (pin 9)   SCL GP7 (pin 10)   sensor arm over the cord drum
  If the MT6701 board breaks out a CSN pin, tie it to 3V3: that selects I2C output.
  If start-up prints "no pull up found" for a sensor, add 4.7k from its SDA to 3V3 and from its SCL to 3V3.
  Pico GP10 pin 14 -> trim switch (other side to GND; use the switch's COM and NO terminals)
  Pico GP11 pin 15 -> tow release switch (other side to GND)
  Pico GP12, GP13  -> spare switch inputs
  Keep each sensor cable under about 1.5 m.

INSTALL
  1. Download the CircuitPython .uf2 for your board from circuitpython.org (Pico or Pico 2).
  2. Hold BOOTSEL while plugging the Pico in, drag the .uf2 onto the RPI-RP2 drive. A CIRCUITPY drive appears.
  3. Copy boot.py, code.py and config.py onto CIRCUITPY. Unplug and replug (boot.py only runs at power-up).

CALIBRATE (once, after the magnets are glued in)
  1. In config.py set CALIBRATE = True and save.
  2. Open the serial console:  sudo apt install tio ; tio /dev/ttyACM0
     At start-up it prints each sensor's magnet status; fix any that are not "ok" by adjusting the gap.
  3. Hold stick and rudder at neutral and the airbrake at mid travel; copy the printed numbers into "center".
  4. Move each control to both stops. A reading that wraps through 0/16383 on the way is fine.
  5. Set CALIBRATE = False. Flip "invert" for any axis that works backwards.

STICK FORCE FEEL (optional; set FEEL "enabled" to False in config.py if you have not built it)
  One standard-size servo (two with the optional trim servo) on its own 5-6 V supply of at least 4 A. Never power them from the Pico.
    Supply + -> both servos' red wires.  Supply - -> both servos' brown/black wires AND a Pico GND pin (shared ground).
    Tension servo signal (orange/yellow) -> GP14 (pin 19).   Optional trim servo signal -> GP15 (pin 20),
    and set "trim_pin": "GP15" in config.py.
    Put a 470-1000 uF capacitor across the supply near the servos if they twitch.
  The PC sends stiffness and trim on the Pico's second serial port (usually /dev/ttyACM1). panel_server.py does this
  when started with  --pico /dev/ttyACM1 . With no data for 2 s the stick falls back to a light "idle" stiffness.
  First power-up: leave the cord off the servo arm, check both servos move the right way and stay inside their
  travel, then set the pulse lengths in config.py and only then hook up the spring.

TEST ON THE PC
  Terminal:  sudo apt install joystick ; jstest /dev/input/js0
  Browser:   open gamepad_test.html and move a control. This uses the same Gamepad API the simulator will use.
  If no js device appears, run  dmesg | tail  right after plugging in.

AXES AND BUTTONS SENT
  Axis 0 (X) roll, axis 1 (Y) pitch, axis 2 (Z) rudder, axis 3 (Rx) airbrake (+1 closed .. -1 fully open),
  axis 4 (Ry) wheel brake (last 14% of the airbrake travel), axis 5 (Rz) spare.
  Button 1 wheel-brake zone (automatic), button 2 trim, button 3 tow release, buttons 4-5 spare.
  This order matches what the Cayley simulator reads by default: axes 0-2 as roll, pitch, yaw, axis 3 as
  throttle (which it uses as the airbrake lever in a glider) and button 1 as brake. Trim and tow release
  still need bindings added in the simulator.
