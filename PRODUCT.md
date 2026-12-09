# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Zero-build browser ES Modules + Three.js r184 (vendored) + Python 3 standard-library HTTP/SSE/serial relay server (`panel/panel_server.py`), evolved from the Cayley 6-DOF lifting-line flight simulator.

## Users

Primary user: a builder-pilot constructing a 1:1 home glider cockpit (`Glider Simulator Build Guide.md`) powered by a PC main display, an iPad mounted behind a 3D-printed instrument bezel (`wide` 6-gauge or `compact` 5-gauge), and a custom Raspberry Pi Pico 2 controller reading four 14-bit MT6701 Hall-effect magnetic encoders (stick roll, stick pitch, linked rudder pedals, drum-wound Schempp-Hirth airbrake with progressive TPU wheel-brake zone), microswitches (stick spring-trim paddle and panel tow-release T-knob), and an airspeed-proportional DS3218 stick force-feel servo. Also usable standalone on any desktop browser with keyboard, mouse, or standard USB joystick/HOTAS.

## Product Purpose

Deliver an authentic, zero-subscription, whole-Earth soaring simulator purpose-built for sailplane flight training, cross-country soaring, and seamless integration with the physical DIY ASK 21 cockpit controls and iPad instrument panel. Success means realistic 240 Hz vortex-lattice glider flight dynamics, crisp free global satellite terrain anywhere on Earth, true soaring weather (convective thermals, ridge lift, mountain wave, live Open-Meteo winds), real aerotow and winch launches, and zero-friction plug-and-play operation with every axis, switch, gauge, and force-feel servo in the physical cockpit.

## Positioning

Unlike generic desktop flight simulators that require gigabytes of installs, paid scenery keys, or third-party middleware to bridge DIY microcontrollers and tablet panels, this simulator runs directly in a browser tab over streamed sub-meter satellite imagery and global 3D elevation/OSM data while speaking natively to the Pico 2 USB HID + CDC force-feel protocol and the millimeter-calibrated iPad bezel relay out of the box.

## Operating Context

- **Dual-screen home cockpit**: Main monitor or projector positioned ahead of the cockpit frame showing either the full 3D ASK 21 canopy interior or a clean **Canopy-Only (Home Cockpit)** forward view with a live plexiglass yaw string, while an iPad on the same Wi-Fi renders millimeter-calibrated gauges behind a 3D-printed PETG bezel (`panel_bezel_wide` or `panel_bezel_compact`).
- **Bench testing and calibration**: Used stage-by-stage during hardware assembly (Stage 1 stick gimbal, Stage 2 pedals/airbrake/trim/tow-release/iPad bezel, Stage 3 force-feel servo) to verify raw axes, deadzones, axis inversions, button bits, total-energy variometer response, and dynamic-pressure stick stiffness before and during cockpit flights.
- **Standalone desktop soaring**: Flown anywhere in the world by searching any soaring site, city, coordinates, or ICAO airfield, selecting aerotow, winch, airborne thermal/ridge, or final-approach launches.

## Capabilities and Constraints

- **Aerodynamics**: 240 Hz 6-DOF rigid-body flight model with a 40-strip lifting-line horseshoe-vortex wing, mirror-vortex ground effect, delayed wing-wake tail strips, and handbook-validated sailplanes (**Schleicher ASK 21** two-seat trainer and **Schempp-Hirth Ventus-2cx** 18 m flapped/ballasted XC sailplane, plus AI **Robin DR400** towplane).
- **World & Weather**: Keyless global 3D terrain (AWS Terrarium DEM + Earth curvature) draped with selectable free satellite/topo imagery (defaulting to high-resolution **Esri World Imagery** up to zoom 17 with automatic fallback to **EOX Sentinel-2 Cloudless**), OpenFreeMap 3D buildings/woodlands/water masks, Open-Meteo live atmospheric soundings, convective thermals with sink rings, and orographic ridge lift.
- **Launches**: Physics-simulated **Aerotow** (AI towplane + elastic 50 m rope + propwash wake + manual release), **Winch Launch** (1,100 m drum cable + constant-power climb + manual or automatic back-release), **Soaring Aloft**, and **Final Approach**.
- **Hardware Contracts (Fixed by Firmware v0.6 & Panel v0.7)**:
  - Pico USB HID Joystick (Report ID 4, 6× 16-bit axes + 16 buttons): `axes[0]` roll, `axes[1]` pitch, `axes[2]` rudder, `axes[3]` airbrake (`+1` closed to `-1` aft), `axes[4]` progressive wheel brake (last 12% of pull), Button 1 wheel-brake zone, Button 2 (`GP10`) stick trim paddle, Button 3 (`GP11`) tow release, Buttons 4–5 (`GP12`–`GP13`) gear/ballast/spares.
  - Pico USB CDC Serial Force-Feel protocol: `F <q> <trim>\n` at up to 20 Hz (`q` in `0.0..1.0` dynamic pressure stiffness, `trim` in `-1.0..1.0`), supported both via `panel/panel_server.py --pico` and direct browser WebSerial.
  - iPad Telemetry Relay: 30 Hz JSON payload (`ias`, `alt`, `vs`, `te`, `hdg`, `slip`, `g`, `q`, `trim`, plus soaring extensions) over `BroadcastChannel('glider-panel')` and HTTP POST `/telemetry` → SSE `/telemetry.stream`.
- **Zero mandatory API keys or build steps**: Runs directly via `python3 panel/panel_server.py`.

## Evidence on Hand

- Hardware build documentation: `Glider Simulator Build Guide.md`
- Microcontroller firmware: `glider_controller_firmware_v0.6.zip` (`boot.py`, `config.py`, `code.py`, `gamepad_test.html`)
- iPad instrument panel & CAD bezels: `glider_instrument_panel_v0.7.zip` (`panel/gauges.js`, `panel/index.html`, `panel/telemetry.js`, `panel/panel_server.py`, `.stl`/`.step` bezels)
- Printable cockpit CAD & OpenSCAD/Python generators: `glider_controls_v0.7.zip`
- Reference simulator base: `cayley-flight-simulator` (MIT license, validated physics & global terrain engine)

## Product Principles

1. **Air-mass honesty over arcade scripting**: Lift, sink, adverse yaw, stall progression, total-energy compensation, tow-rope tension, and stick stiffness emerge from physical aerodynamics and real terrain/weather data.
2. **Hardware-first cockpit ergonomics**: Physical pedals, stick, airbrake bumper, trim paddle, tow release, force-feel servo, and iPad bezel work natively without fighting keyboard assists or hidden menus.
3. **Keyless whole-Earth freedom**: Any mountain ridge, valley, or airfield on Earth can be soared immediately with zero API keys, zero build steps, and graceful offline/fallback behavior.
4. **Glanceable cockpit clarity**: Whether viewed from 70 cm in a wooden cockpit frame or on a laptop desk, typography and flight data stay crisp, high-contrast, and subordinate to the sky and horizon outside the canopy.
