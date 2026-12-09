# Glider Simulator Build Guide

Nov 30, 2026 · @Selim

## Overview

Build in three stages and test after each one: the stick first (about $45 of parts), then pedals, airbrake, trim and tow release, then the optional stick force feel. The whole cockpit costs about $100–130 plus wood, and about $30 more for force feel; most prices are estimates, marked below.

Everything is a first draft. Parts are checked for collisions in CAD and the firmware is tested against simulated sensors, but nothing has been printed or powered yet. Expect to adjust a few dimensions after stage 1.

| Stage | What you build | What it proves |
| --- | --- | --- |
| 1 | Stick gimbal, 2 sensors, Pico | Print tolerances, bearing play, sensor precision, firmware |
| 2 | Rudder pedals, airbrake, trim switch, tow release, instrument panel | The full set of controls in the simulator |
| 3 | Stick force feel (one servo) | Stick that stiffens with airspeed |

Files: `glider_controls_v0.7.zip` (printable parts and build notes), `glider_controller_firmware_v0.6.zip` (Pico firmware), `glider_instrument_panel_v0.7.zip` (iPad gauges and bezels). Interactive 3D model: [Glider Sim Controls 3D](https://claude.ai/artifact/QFuDB1PXHacdSQoCPmcdaW).

Positions and travel (stick length, pedal travel, airbrake travel, seat angle) are estimates for a 1.78 m pilot, not measured from a real ASK 21.

## 1. Order list

Order the electronics and bearings for all stages at once (they are cheap and shipping costs more than the parts); buy the hardware-store items stage by stage. Prices marked *seen* were on the linked listing on 30 Nov 2026; the rest are estimates.

### Online

| Stage | Item | Qty | Price | Where |
| --- | --- | --- | --- | --- |
| 1 | Raspberry Pi Pico 2 (Pico 2 H has headers already soldered) | 1 | about $5 | [Raspberry Pi resellers](https://www.raspberrypi.com/products/raspberry-pi-pico-2/) |
| 1 | MT6701 magnetic encoder board, 14-bit, I2C, with magnet | 5 (4 + 1 spare) | $2.80 each *seen* | [eBay listing](https://www.ebay.com/itm/145296263367) (low stock; any MT6701 board listing works) |
| 1 | 608-2RS bearings, 8 × 22 × 7 mm, 10-pack (9 used) | 1 | about $8 | [Walmart](https://www.walmart.com/ip/Uxcell-608-2RS-Deep-Groove-Ball-Bearings-8x22x7mm-Chrome-Steel-ABEC3-Z3-10-Pack/5051430194) |
| 1 | PETG filament | 3 kg | about $50 | any (Bambu or other 1.75 mm) |
| 2 | TPU 95A filament (brake bumper only) | 50 g | leftovers or small spool | any |
| 2 | Lever microswitches, V size (28 × 16 × 10 mm), pack | 1 pack | about $6 | any electronics seller |
| 3 | Servo, 20 kg·cm standard size (DS3218 class), metal arm | 1 | from $18.99 *seen* | [eBay listing](https://www.ebay.com/itm/185890386732) (pick the 20 kg option) |
| 3 | Power supply, 5–6 V DC, 4 A or more | 1 | about $8 | any |

### Hardware store

| Stage | Item | Qty | Used for |
| --- | --- | --- | --- |
| 1 | 3/4 in EMT steel conduit, 10 ft ($10.59 *seen* at [Friedman's](https://www.friedmanshome.com/3-3-4-in-x-10-ft-emt-metallic-tube-conduit-1021576); also at [Home Depot](https://www.homedepot.com/p/3-4-in-x-10-ft-Electric-Metallic-Tube-EMT-Conduit-853429/100400406)) | 1 | All shafts and rails |
| 1 | M8 × 80 bolt + nyloc nut | 1 | Stick pitch axle |
| 1 | M8 × 40 bolt + plain nut + nyloc nut + washer | 2 | Stick roll axles |
| 1 | M5 × 45 bolt + nyloc nut | 2 | Stick tube into socket |
| 1 | M4 × 40 bolt + nyloc nut | 1 | Stick grip |
| 1 | M3 × 25 self-tapping screw | 6 | Sensor brackets |
| 2 | M8 × 90 bolt + 2 washers + nyloc nut | 1 | Rudder pivot |
| 2 | M5 × 55 bolt + nyloc nut | 2 | Rudder rocker tube into hub |
| 2 | M6 × 40 bolt + nyloc nut + 2 washers | 4 | Pedal link pins |
| 2 | M8 × 55 bolt + plain nut + nyloc nut | 1 | Airbrake drum axle |
| 2 | M8 × 110 bolt + nut + fender washer | 1 | Tow release |
| 2 | M4 × 20 bolt + nut | 9 | Collars (6) and trim switch clamp (1), spares |
| 2 | M4 × 16 self-tapping screw | 1 | Airbrake grip |
| 2 | M3 × 16 bolt + nut | 4 | Microswitches |
| 2 | M3 × 12 self-tapping screw | 2 | Airbrake detent clip |
| 2 | Compression spring, about 10 mm inside diameter × 45 mm | 1 | Tow release return |
| 2 | 2 mm Dyneema or braided fishing line | 2 m | Airbrake drum cord, force-feel cord |
| 2 | Bungee cord | 1 m | Rudder centring |
| 2 | Plywood 18 mm and 2×4 timber | as needed | Floor board, stick deck, left side wall, panel board |
| 3 | M8 × 45 bolt + nyloc nut | 1 | Force-feel roller axle |
| 3 | M3 × 12 self-tapping screw | 4 | Servo ears |
| 3 | Tension spring, about 4 N/mm, 40–60 mm long | 1 | Force-feel spring |

Already owned: P2S printer, Linux PC, iPad, Mega 2560 kit (jumper wires, breadboard, 4.7 kΩ resistors, a 470–1000 µF capacitor), micro-USB data cable, old Ethernet cable for sensor wiring.

## 2. Print list

Every part fits the P2S bed (256 mm); the largest are the pedal carriages at 250 mm, printed lying flat. Print one pillow block first and press a 608 bearing into it: if it falls out, lower `FIT` in `gimbal.py`; if it will not go in, raise it, then regenerate all parts.

Settings, 0.4 mm nozzle, 0.2 mm layers:

- **Standard:** PETG, 4 walls, 40% gyroid infill.
- **Load-bearing** (marked L below): PETG, 6 walls, 60% infill.
- **Pedal links:** PETG, 100% infill, printed flat.
- **Brake bumper:** TPU 95A, 3 walls, 20% infill.

| Stage | File | Qty | Settings | Part of |
| --- | --- | --- | --- | --- |
| 1 | `pillow.stl` | 2 | L | Stick |
| 1 | `cradle.stl` | 1 | L | Stick |
| 1 | `socket.stl` | 1 | L, printed upright | Stick |
| 1 | `spacer.stl` | 2 | Standard | Stick |
| 1 | `magnet_cap.stl` | 2 | Standard | Stick sensors |
| 1 | `sensor_bracket.stl` | 2 | Standard | Stick sensors |
| 1 | `stick_grip.stl` | 1 | Standard | Stick |
| 2 | `rudder_base.stl` | 1 | L | Pedals |
| 2 | `rudder_hub.stl` | 1 | L | Pedals |
| 2 | `pedal_carriage_left.stl` | 1 | L, lying flat | Pedals |
| 2 | `pedal_carriage_right.stl` | 1 | L, lying flat | Pedals |
| 2 | `pedal_link.stl` | 2 | 100% infill | Pedals |
| 2 | `slide_block.stl` | 6 | Standard | Pedals (4), airbrake (2) |
| 2 | `cord_collar.stl` | 6 | Standard | Pedal rail locks (4), airbrake (2) |
| 2 | `magnet_cap.stl` | 2 | Standard | Rudder and airbrake sensors |
| 2 | `sensor_bracket.stl` | 1 | Standard | Rudder sensor |
| 2 | `drum.stl`, `drum_housing.stl`, `drum_spacer.stl`, `sensor_arm.stl` | 1 each | Standard | Airbrake sensing |
| 2 | `detent_clip.stl` | 1 | Standard | Airbrake lock |
| 2 | `brake_bumper.stl` | 1 | TPU | Wheel-brake zone |
| 2 | `airbrake_grip.stl` | 1 | Standard, blue | Airbrake handle |
| 2 | `switch_clamp.stl`, `trim_paddle.stl` | 1 each | Standard, paddle green | Trim switch |
| 2 | `release_housing.stl`, `release_knob.stl` | 1 each | Standard, knob yellow | Tow release |
| 2 | `panel_bezel_compact.stl`, or `panel_bezel_wide_left.stl` + `panel_bezel_wide_right.stl` | 1 set | Standard, black | Instrument panel (compact for iPads up to 11 in, wide for a 12.9 or 13 in iPad Pro) |
| 3 | `feel_track.stl`, `feel_slider.stl`, `feel_servo_mount.stl` | 1 each | Standard | Force feel |

Filament: about 2.5 kg of PETG in total and 50 g of TPU.

## 3. Tools

- Pipe cutter or hacksaw, and a file to deburr the conduit ends
- Drill with 3.3, 4, 5, 5.5 and 6.5 mm bits (holes through the conduit)
- 13 mm spanners or sockets (M8), 10 mm (M6), 8 mm (M5), 7 mm (M4); hex keys; screwdriver
- Soldering iron, for header pins on the Pico and sensor boards (skip for the Pico if you buy the Pico 2 H)
- Wood saw and wood screws for the floor board, deck, side wall and panel
- Multimeter (optional, helps when a sensor does not answer)
- Tape measure, square, marker; double-sided tape or hot glue for the sensor boards

## 4. Wiring schematic

Everything runs on the Pico's 3.3 V except the servo, which gets its own 5–6 V supply with its ground joined to the Pico's. No multiplexer: each sensor has its own pair of pins.

&#91;embedded content: wiring · Pico, 4 sensors, 2 switches, servo\]

| Pico pin | GPIO | Connects to |
| --- | --- | --- |
| 1 | GP0 | Roll sensor SDA |
| 2 | GP1 | Roll sensor SCL |
| 4 | GP2 | Pitch sensor SDA |
| 5 | GP3 | Pitch sensor SCL |
| 6 | GP4 | Rudder sensor SDA |
| 7 | GP5 | Rudder sensor SCL |
| 9 | GP6 | Airbrake sensor SDA |
| 10 | GP7 | Airbrake sensor SCL |
| 14 | GP10 | Trim switch NO (its COM to GND) |
| 15 | GP11 | Tow release switch NO (its COM to GND) |
| 16, 17 | GP12, GP13 | Spare switch inputs (landing gear) |
| 19 | GP14 | Force-feel servo signal (orange or yellow wire) |
| 20 | GP15 | Optional trim servo signal |
| 36 | 3V3(OUT) | VCC of all four sensor boards |
| 38 (or 3, 8, 13, 18, 23, 28) | GND | Sensor GNDs, switch COMs, servo supply minus |

- **Never 5 V into the Pico or the sensors.** The servo's red and brown wires go to its own supply; only its ground also joins the Pico's GND.
- **MT6701 boards:** if a board has a CSN pin, tie it to 3V3 (selects I2C). If start-up says “no pull up found”, add a 4.7 kΩ resistor from that sensor's SDA to 3V3 and another from its SCL to 3V3.
- **Cables:** old Ethernet cable, one per sensor, under 1.5 m. Leave a slack loop on the pitch and rudder sensors: their boards move.
- **Servo supply:** a 470–1000 µF capacitor across the supply near the servo if it twitches.

## 5. Assembly

Where a bolt goes through the conduit, slide the conduit fully into its printed part and drill through the part's own hole: the print is the drilling jig. Snug every nyloc nut so the part turns freely with no play, then stop.

### Stick (stage 1)

- [ ] Cut a 300 mm length of conduit and deburr it.
- [ ] Press one 608 bearing into each side of the cradle (from the outside) and one into the inner face of each pillow block.
- [ ] Put the socket inside the cradle and push the M8 × 80 bolt through cradle bearing, socket and the other bearing. Fit the nyloc nut.
- [ ] Roll axles: drop an M8 × 40 bolt head-first into each hex pocket inside the cradle so the thread points out. Outside the cradle: plain nut tightened against the cradle, then washer, then the pillow block's bearing, then a printed spacer, then the nyloc nut.
- [ ] Push the tube to the bottom of the socket, drill 5.5 mm through both socket cross holes, fit 2× M5 × 45 with nylocs.
- [ ] Grip: slide on, drill 4 mm through its cross hole, fit M4 × 40 with nyloc.
- [ ] Sensors: glue a magnet into each magnet cap and press one cap onto the pitch axle nut, one onto the rear roll axle nut. Screw a sensor bracket over each cap (M3 × 25). Tape an MT6701 board under each bracket, chip centred over the magnet, 1–2 mm gap.
- [ ] Mount: screw the pillow feet to the deck, a board 130 mm above the floor with a 60 mm gap across it under the gimbal for the tail to swing through. For the first bench test any board works.

### Rudder pedals (stage 2)

- [ ] Cut one 260 mm rocker tube and two 330 mm rails.
- [ ] Press two 608s into the rudder hub. Screw the rudder base to the pedal board, M8 × 90 up from under the board through the base and hub, washers, nyloc on top.
- [ ] Slide the rocker tube through the hub, drill through the hub holes, fit 2× M5 × 55. Drill 6.5 mm straight down through the rocker 120 mm each side of the pivot.
- [ ] Rails: 312 mm apart (156 mm each side of the pivot line), each in two slide blocks screwed to the board, one block at each end. Put a pedal carriage on each rail before the second block. Clamp a collar (M4 × 20) against the outer face of each block so the rail cannot slide.
- [ ] Links: M6 × 40 with washers through link and rocker hole, and through link and carriage tab. Nylocs snug, links still free to swing.
- [ ] Centring: bungee from each end of the rocker to the board. The stop wall in the base limits travel to ±18° (±37 mm at the pedals).
- [ ] Sensor: magnet cap on the nyloc on top of the pivot bolt (this stays still); sensor bracket screwed to the top of the hub (this turns).

### Airbrake (stage 2)

- [ ] Cut a 588 mm tube. Screw both slide blocks to the left side wall at thigh height, 120 mm apart (front face of the rear block to rear face of the front block 80 mm).
- [ ] Drum: two 608s in the drum housing, screwed to the wall 80 mm ahead of the rear block and 68 mm below the tube axis. Stack on the M8 × 55, top down: bolt head, drum (plain nut in its hex pocket, tight), housing with the spacer between its bearings, nyloc in the bottom cavity. Screw the sensor arm next to it.
- [ ] Slide the tube through both blocks with the TPU bumper on the tube just ahead of the front block. Fit the blue grip on the rear end (M4 self-tapping screw).
- [ ] Collars: rear collar touching the back of the rear block with the handle fully forward. Front collar 220 mm ahead of the bumper's front end, so the bumper is squeezed only in the last 30 mm of pull.
- [ ] Cord: knot it through the drum's hole, take one turn round the groove, tie one end to each collar's eye, pulled tight.
- [ ] Lock: with the handle fully forward, mark the tube under the rear block's top hole, drill 5 mm, screw the detent clip on top (2× M3 × 12).
- [ ] Sensor: magnet cap on the drum bolt head, MT6701 taped under the tip of the sensor arm.

### Trim switch and tow release (stage 2)

- [ ] Trim: clamp the switch clamp round the stick tube just below the grip (M4 × 20), fit a microswitch (2× M3 × 16), slide the green paddle onto its lever.
- [ ] Tow release: drill 8 mm through the panel board at the lower left. Knob on the front (nut in its hex pocket), M8 × 110 through panel and housing, spring over the bolt behind the housing, fender washer and nut at the end. Fit the microswitch in the slots so the washer trips it after about 25 mm of pull.

### Instrument panel (stage 2)

- [ ] Cut a plywood panel board, screw the bezel to it (the wide bezel is two pieces butted together, each screwed down). The iPad holder is not designed yet: until it is, hold the iPad behind the bezel with Velcro on a plywood backer, cable reaching its charging port.

### Force feel (stage 3)

- [ ] Screw the feel track to the floor directly under the stick pivot. One 608 on the M8 × 45 in the slider is the roller.
- [ ] Screw the servo mount to the floor 260 mm to the pilot's right of the pivot, servo in it (4× M3 × 12).
- [ ] Before fitting the cord: power the servo, check it moves the right way and stays inside its travel, set the pulse lengths in `config.py` (section 6).
- [ ] Cord: tie to the eye in the stick's tail, down under the roller, sideways to the spring, spring to the servo arm hole 12 mm from its centre.

## 6. Software setup and calibration

### Pico firmware (stage 1)

1. Download the CircuitPython `.uf2` for the Pico 2 from [circuitpython.org](https://circuitpython.org/downloads).
2. Hold the Pico's BOOTSEL button while plugging it in; drag the `.uf2` onto the `RP2350` drive. A `CIRCUITPY` drive appears.
3. Copy `boot.py`, `code.py` and `config.py` from the firmware zip onto `CIRCUITPY`. Unplug and replug (`boot.py` only runs at power-up).
4. In `config.py` set `CALIBRATE = True` and save; open the serial console with `sudo apt install tio` then `tio /dev/ttyACM0`.
5. At start-up each sensor prints its status. Fix any that is not “MT6701 answering”: check wiring, then add 4.7 kΩ pull-ups (see section 4).
6. Hold stick and rudder at neutral and the airbrake at mid travel; copy the printed numbers into each axis's `center`. Set `CALIBRATE = False`.
7. Test: `sudo apt install joystick` then `jstest /dev/input/js0`, or open `gamepad_test.html` in the browser and move each control. Flip `invert` in `config.py` for any axis that moves the wrong way.

### Simulator and iPad panel (stage 2)

1. `git clone https://github.com/lauramionel/cayley-flight-simulator` and copy the `panel` folder from the panel zip into it.
2. Add `<script src="panel/telemetry.js"></script>` just before `</body>` in the simulator's `index.html`.
3. From the simulator folder run `python3 panel/panel_server.py`. It prints two addresses.
4. On the PC open the first address (`http://localhost:8000/`) and choose the ASK 21. Stick, rudder and airbrake work with no remapping; trim and tow release still need bindings added in the simulator.
5. On the iPad, same Wi-Fi, open the second address in Safari, then Share > Add to Home Screen and launch it from there.
6. Tap the screen, show the 100 mm ruler and press Larger or Smaller until it measures 100 mm with a real ruler: the gauges then line up with the bezel holes. Set the iPad's Auto-Lock to Never while flying.
7. If the iPad stays on DEMO: both devices on the same network, and allow port 8000 through the PC's firewall.

### Force feel (stage 3)

1. In `config.py`, check `FEEL` has `"enabled": True` and the servo on `GP14`.
2. With the cord off, set `tension_slack_us` and `tension_max_us` so the arm swings through its useful range without straining at either end.
3. Start the server as `python3 panel/panel_server.py --pico /dev/ttyACM1` (the Pico's second serial port). It sends airspeed and trim to the stick 20 times a second; without data the stick falls back to a light idle stiffness after 2 s.

## 7. Test checklist

### After stage 1

- [ ] Stick moves ±20° in pitch and roll, smooth, no rattle you can feel at the grip.
- [ ] Both sensors print “MT6701 answering”.
- [ ] In `jstest`, a 1 mm nudge at the grip changes the reading, and the value at rest does not wander.
- [ ] Stick flies the ASK 21 in the simulator.

### After stage 2

- [ ] Pushing one pedal brings the other back by the same amount; no flex when you press both hard.
- [ ] Airbrake clicks into the lock fully forward, feels firmer over the last 30 mm, and its axis runs smoothly end to end.
- [ ] Trim and tow release show as buttons 2 and 3 in `gamepad_test.html`.
- [ ] iPad gauges move with the simulator, not DEMO; the vario beeps in lift when its sound is on.

### After stage 3

- [ ] Stick is light at low speed and clearly heavier at high speed; it goes limp when the simulator is paused.
- [ ] Servo is not hot after 20 minutes of flying.

## Known risks and open checks

- **Magnet size:** the magnet caps hold a 6 × 2.5 mm magnet. If the MT6701 boards come with a different magnet, change the pocket in `gimbal.py` before printing the caps.
- **MT6701 boards:** unknown until they arrive whether they have pull-up resistors and a CSN pin (tie CSN to 3V3 for I2C), and whether they fit the brackets (they are taped, so size is forgiving).
- **Fits:** print tolerances, bearing play and the slide of galvanised conduit in printed blocks are untested. Stage 1 is meant to find these.
- **Strength:** pedal carriages and links carry your leg force in PETG; test with gentle pressure first.
- **Not designed yet:** seat and frame, the stick deck as a drawing, the iPad holder, a landing gear lever.
- **Simulator:** trim and tow release bindings, and the panel bridge, have not been run against the live simulator.
- **Realism:** all travel and positions are estimates for a 1.78 m pilot until a real ASK 21 is measured.
