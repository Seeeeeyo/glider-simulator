# Cayley Glider — Whole-Earth Sailplane Simulator

A dedicated 3D sailplane simulator that runs directly in a browser tab with **zero API keys and zero build step**—purpose-built for realistic soaring across the entire planet and native plug-and-play integration with the DIY **ASK 21 Cockpit Controls** (`firmware/`) and **iPad Instrument Bezel** (`panel/`).

## Quick Start

From this folder, start the zero-dependency relay server:

```bash
python3 panel/panel_server.py 8000
```

*(If you also built Stage 3 stick force-feel on the Raspberry Pi Pico 2, pass `--pico auto` or `--pico /dev/ttyACM1`, or connect directly from Chrome/Edge via the **Connect Pico WebSerial** button in the simulator's **Cockpit Controls & iPad** drawer.)*

1. **PC Main Display:** Open `http://localhost:8000/` in Chrome, Edge, Safari, or Firefox.
2. **iPad Instrument Panel (same Wi-Fi):** Open the printed LAN URL (`http://<your-PC-IP>:8000/panel/`) in Safari, tap **Share → Add to Home Screen** for full-screen bezel mode, tap the screen, press **100 mm ruler**, and adjust **Larger / Smaller** until the bar measures exactly `100 mm` behind your 3D-printed bezel.

## What Is Modelled

- **240 Hz Lifting-Line Vortex Flight Model (`js/fdm.js`):**
  - 40-strip horseshoe-vortex wing solving spanwise lift, induced drag, adverse yaw, stall progression, and mirror-vortex ground effect every 4.16 ms, with a 12-strip tail flying in the delayed wing wake.
  - **Schleicher ASK 21** (17 m two-seat trainer, 34:1 best glide, fixed gear, upper-wing Schempp-Hirth airbrakes) and **Schempp-Hirth Ventus-2cx** (18 m high-performance XC sailplane, ~50:1 best glide, `-8°..+14°` camber-changing flaperons, retractable gear, and 160 kg jettisonable water ballast).
- **Whole-Earth 3D Terrain, Google Earth Photogrammetry & Satellite Imagery (`js/google-tiles.js`, `js/terrain.js`, `js/scenery.js`, `js/airports.js`):**
  - **Keyless Out-of-the-Box Mode:** Streams global **AWS Terrarium DEM** elevation (zoom 14) with Earth curvature, **Esri World Imagery** sub-meter satellite photography (up to zoom 17, with instant switching to **EOX Sentinel-2 Cloudless** and **OpenTopoMap Contours**), and **OpenFreeMap / OSM** 3D buildings, woodland trees, and Fresnel sky-reflecting water.
  - **Google Earth 3D Photogrammetry Mode (`Google Earth 3D`):** Optional full-planet **Google Photorealistic 3D Tiles** integration via vendored `3d-tiles-renderer` + Draco WASM decoders (`vendor/tiles-3d.module.js`), complete with single-session 3-hour quota locking, automatic WGS84-to-MSL geoid runway calibration, atmospheric haze & cloud-shadow shading, and instant fallback to keyless Satellite HD if offline or unconfigured.
  - Includes **16 World Soaring Capitals** (Sion, Innsbruck, Sisteron, Fayence, Samedan, Mont Blanc, Wasserkuppe, Minden-Tahoe, Boulder, Mifflin, Omarama, Queenstown, Bitterwasser, Tocumwal, Telluride, Sedona) plus **instant search for any mountain peak, valley, city, ICAO airport, or `lat, lon` coordinate on Earth** via Open-Meteo geocoding, with seamless coordinate-frame recentering on long cross-country flights.
- **True Soaring Weather & Launches (`js/soaring.js`, `js/weather.js`):**
  - **Convective Thermals:** Drifting buoyant thermal columns each marked by a 3D cumulus at the lifting condensation level (on a blue day the thermals are there, the clouds are not), surrounded by compensating sink rings and spanwise wing-lifting roll shear when a wingtip brushes a core.
  - **Orographic Ridge & Mountain Wave Lift:** Computed directly off the live 3D terrain slope and upper-level pressure winds from Open-Meteo. Winds above ~12 m/s near ridge height set up standing lee-wave bars, alternating lift and sink downwind of the high ground.
  - **Aerotow Launch:** AI **Robin DR400-180** towplane pulls you off the runway on an elastic 48 m 3D tow rope attached to the nose hook, complete with propwash wake, weak-link protection, and wing-rocking release signal at altitude.
  - **Winch Launch:** 1,050 m winch drum with constant-power cable tension regulation on the belly CG hook, steep 45° wire climb to ~430 m AGL, and automatic 69° mechanical back-release.
- **Sailplane 3D Cockpit & Home-Cockpit Mode (`js/cockpit.js`, `js/audio.js`):**
  - Contoured ASK 21 mushroom instrument pedestal with Winter ASI + MacCready Speed-to-Fly bug, Dual Total-Energy / 20s Averager / Netto Variometer, Altimeter, Magnetic Compass, Slip/Turn indicator, Peak-Memory G-Meter, and sunlight-readable XC Moving Map & Final-Glide Computer.
  - **One-Key Canopy-Only Mode (`2` or `View` button):** Hides the 3D cockpit interior for unobstructed wide-angle sky projection above your physical iPad bezel while keeping the live fluttering red wool **Canopy Yaw String** taped to the plexiglass.
  - **Synthesized Audio (`js/engine-worklet.js`):** Sample-by-sample canopy airflow, Schempp-Hirth airbrake roar, mechanical tow-release latch clunk, and pulsed electronic **Total-Energy Audio Variometer**.

## Physical Cockpit Hardware Mapping (`firmware/`)

Matches `glider_controller_firmware_v0.6` (`boot.py`, `code.py`, `config.py`) out of the box:

| Hardware Control | Pico 2 Pin | USB HID Channel | Simulator Action |
|---|---|---|---|
| Stick Roll | `GP0 / GP1` | Axis 0 (`X`) | Ailerons (`±20°` gimbal) |
| Stick Pitch | `GP2 / GP3` | Axis 1 (`Y`) | Elevator (`±20°` gimbal) |
| Rudder Pedals | `GP4 / GP5` | Axis 2 (`Z`) | Rudder (automatically disables keyboard auto-rudder) |
| Airbrake Handle | `GP6 / GP7` | Axis 3 (`Rx`) | Continuous Schempp-Hirth upper-wing airbrakes (`0–100%`) |
| TPU Bumper Zone | `GP6 / GP7` | Axis 4 (`Ry`) + Btn 1 | Progressive main-wheel brake in last 12% of aft pull |
| Green Stick Paddle | `GP10` | Button 2 | **Spring-Trim Release:** hold paddle & relax stick to trim hands-off |
| Yellow Panel Knob | `GP11` | Button 3 | **Tow Release** (aerotow / winch cable release, or re-hook on runway) |
| Spare Switch 1 | `GP12` | Button 4 | Retractable Landing Gear (Ventus-2cx) / Cockpit-Canopy View toggle |
| Spare Switch 2 | `GP13` | Button 5 | Water Ballast Jettison (Ventus-2cx) / Audio Variometer mute |
| Force-Feel Servo | `GP14` (+ `GP15`) | USB CDC `F <q> <trim>` | Airspeed-squared stick stiffness + stall buffet (limp when paused) |

## Automated Physics & Soaring Tests

Requires Node.js 20+ (no external npm packages):

```bash
npm test
```

Runs fleet performance, aircraft systems, radio navigation, soaring and controller, autoland, and multiplayer checks. The fleet validator reports every result outside tolerance. A newly failing aircraft/check pair or a nonfinite measurement fails the command. Known misses are listed in [the fleet baseline](test/fleet-baseline.json). Remove an entry when its discrepancy is resolved so the test catches a recurrence.

Run `npm run validation` to regenerate [the aircraft-by-aircraft report](validation.html).

## License

MIT — see [LICENSE](LICENSE). Based on [Cayley](https://github.com/lauramionel/cayley-flight-simulator) by Laura Mionel. Map, terrain, weather, and airport data retain their respective open/provider terms displayed in the simulator footer.
