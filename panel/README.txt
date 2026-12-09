Glider instrument panel v0.5 - a screen behind a bezel, showing gauges driven by the simulator.
Not yet run against the live simulator: the gauges were checked in demo mode, the bridge was written from the simulator's source.

Instruments (true size): airspeed, variometer, altimeter (80 mm) and compass, slip ball, G meter (57 mm).
Units are metric by default: airspeed in km/h, altitude in metres, climb rate in m/s (U or the Units button switches to knots and feet).
Speed markings are ASK 21 figures (the glider the simulator models): green 80-180 km/h, yellow to 280 km/h, red line 280 km/h.

HARDWARE
  A 13.3 inch portable HDMI/USB-C monitor (about 294 x 165 mm picture) as a second screen on the Linux PC,
  mounted behind the printed bezel (or plywood with 3-1/8 in and 2-1/4 in holes at the same positions).
SETUP
  1. Copy this "panel" folder into the simulator folder (next to its index.html).
  2. Add  <script src="panel/telemetry.js"></script>  just before </body> in the simulator's index.html.
  3. Serve the simulator folder as before, open the simulator in one browser window and
     http://localhost:PORT/panel/ in another window on the small monitor; press F11 for full screen.
     Both pages must come from the same address and the same browser, or the data will not arrive.
  4. Press R and use + / - until the on-screen bar measures 100 mm with a real ruler. The holes then line up.
  Until telemetry arrives the page shows DEMO in the corner and plays a sample flight.

USING AN IPAD (OR ANY TABLET) INSTEAD OF A MONITOR
  The iPad is a separate device, so the readings travel over your Wi-Fi through a small relay on the PC.
  1. From the simulator folder run:   python3 panel/panel_server.py
     It replaces your usual web server and prints two addresses.
  2. Open the first address (localhost) on the PC for the simulator.
  3. Open the second address on the iPad in Safari, same Wi-Fi. Use Share > Add to Home Screen and launch it
     from there to get rid of the browser bars.
  4. Tap the screen for the size, ruler and units buttons. Size it with the 100 mm ruler as above.
  The first tap also asks the iPad to keep its screen awake; if it still dims, set Auto-Lock to Never while flying.
  If the panel stays on DEMO: check both devices are on the same network and that the PC's firewall allows the port.
  Nothing here is encrypted or password-protected: use it on your home network only.
VARIOMETER
  The needle shows total-energy compensated climb rate: the simulator's climb rate plus the change in speed
  converted to height, so pulling up no longer reads as lift. The compensation is computed in telemetry.js
  from true airspeed, smoothed over about 1.2 s. It is untested in flight; expect to tune the smoothing.
  Vario sound (A, or the button after a tap): beeps in lift, steady low tone below -2.5 m/s, silent otherwise.

LAYOUTS AND BEZELS
  wide     six gauges, needs a picture of 260 x 155 mm: 12.9 or 13 inch iPad Pro. Print panel_bezel_wide_left.stl and
           panel_bezel_wide_right.stl (together 300 x 180 mm; split to fit a 256 mm bed) and screw both to the panel board
  compact  five gauges (no G meter, 57 mm altimeter), needs 190 x 142 mm: 9.7 to 11 inch iPads.       Print panel_bezel_compact.stl (240 x 175 mm)
  The page picks the layout from the screen size once the 100 mm ruler is set; the Layout button (or L) overrides it.
  Hold the iPad in landscape. The bezels are flat plates with holes; a holder for the iPad behind them is not designed yet.
