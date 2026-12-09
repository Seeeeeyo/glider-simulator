---
name: Cayley Glider
description: Precision Swiss-aviation soaring interface for whole-Earth 3D flight and DIY ASK 21 cockpit hardware.
colors:
  signal-orange: "#ff5b1f"
  signal-orange-bright: "#ff713d"
  vario-lift: "#38d66b"
  tow-amber: "#f2b705"
  canopy-night: "#0b0e13"
  binnacle-slate: "#10151d"
  instrument-ivory: "#f5f3ec"
  horizon-mist: "#b8b6ae"
  bezel-muted: "#85888e"
typography:
  display:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "clamp(3.5rem, 8vw, 5.75rem)"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "clamp(1.65rem, 3.2vw, 2.75rem)"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.03em"
  hud-numeral:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "1.85rem"
    fontWeight: 800
    lineHeight: 1.0
    letterSpacing: "-0.03em"
  cta:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "1.12rem"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.01em"
  title:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "1.08rem"
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  lead:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "clamp(0.88rem, 1.15vw, 1rem)"
    fontWeight: 500
    lineHeight: 1.45
  body:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "0.92rem"
    fontWeight: 500
    lineHeight: 1.45
  caption:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "0.82rem"
    fontWeight: 600
    lineHeight: 1.35
  label:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "0.76rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.05em"
  micro:
    fontFamily: "\"Helvetica Neue\", Helvetica, Arial, sans-serif"
    fontSize: "0.72rem"
    fontWeight: 700
    lineHeight: 1.2
rounded:
  xs: "3px"
  sm: "4px"
  ctl: "6px"
  md: "8px"
  lg: "12px"
  xl: "14px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "16px"
  lg: "24px"
  xl: "44px"
components:
  button-primary:
    backgroundColor: "{colors.signal-orange}"
    textColor: "{colors.canopy-night}"
    rounded: "{rounded.md}"
    padding: "15px 44px"
  button-primary-hover:
    backgroundColor: "{colors.signal-orange-bright}"
  button-ghost:
    backgroundColor: "{colors.binnacle-slate}"
    textColor: "{colors.instrument-ivory}"
    rounded: "{rounded.md}"
    padding: "14px 22px"
  chip-status:
    backgroundColor: "{colors.binnacle-slate}"
    textColor: "{colors.horizon-mist}"
    rounded: "{rounded.pill}"
    padding: "3px 9px"
---

# Design System: Cayley Glider

## Overview

**Creative North Star: "The Winter Dial & Open Canopy"**

Cayley Glider inherits the austere clarity of German sailplane instrumentation—matte black Winter mechanical bezels, high-contrast ivory numerals, and functional DIN/ICAO control color-coding—set directly against a sunlit whole-Earth 3D atmosphere. The interface never competes with the sky: on the launch screen, typography anchors the lower-left periphery while the real Alpine valley and parked ASK 21 fill the viewport; in flight, chrome recedes to tabular corner telemetry or vanishes completely in Canopy-Only mode behind a physical iPad bezel.

It rejects SaaS dashboard grids, decorative neon cyber-glows, and multi-layered modal chrome. Every color corresponds to a physical cockpit cue: high-visibility anti-collision orange on wingtips and primary launch actions, variometer lift green, and tow-release yellow.

**Key Characteristics:**
- **Viewport-first spatial restraint:** The 3D sky, satellite terrain, and canopy yaw string own 100% of the canvas; UI floats on directional dark scrims or compact translucent binnacles.
- **ICAO cockpit color semantics:** Signal orange (`#ff5b1f`) marks active flight selections and Speed-to-Fly bugs; lift green (`#38d66b`) marks positive Total-Energy climb and connected hardware; tow amber (`#f2b705`) marks active aerotow/winch release controls and TPU wheel-brake squeeze.
- **Instrument-grade legibility at arm's length:** Designed to read cleanly from 70 cm inside a wooden home-cockpit frame as well as on an iPad behind a 3D-printed PETG bezel.

## Colors

High-contrast aviation instrument neutrals paired with three functional cockpit signal hues.

### Primary
- **Wingtip Signal Orange** (`#ff5b1f`): Primary launch CTA, active segmented-control underlines, MacCready Speed-to-Fly bugs, and compass North markers. Hover lifts to **Sunlit Signal Orange** (`#ff713d`).

### Secondary
- **Variometer Lift Green** (`#38d66b`): Positive Total-Energy climb readouts, thermal core markers, Netto lift indicators, and active USB HID / WebSerial hardware status pills.

### Tertiary
- **Tow-Release Amber** (`#f2b705`): Active `Release Tow` flight-bar pill, TPU wheel-brake pressure bar, 20-second thermal averager bug, and iPad LAN relay address highlight.

### Neutral
- **Canopy Night** (`#0b0e13`): Base viewport fallback and high-contrast button ink over signal orange.
- **Binnacle Slate** (`#10151d`): Solid instrument housing, select controls, and translucent frosted popovers (`rgba(11, 15, 21, 0.88)`).
- **Instrument Ivory** (`#f5f3ec`): Warm glare-free primary dial markings, numerals, and headings.
- **Horizon Mist** (`#b8b6ae`): Warm-tinted secondary labels, METAR strings, and inactive segmented buttons.
- **Bezel Muted** (`#85888e`): Subtle separators and structural ticks.

### Named Rules
**The Cockpit Color-Code Rule.** Never use signal green, amber, or orange as arbitrary decoration; green means lift or live hardware, yellow/amber means tow release or wheel brake, and orange means primary flight command.
**The Warm Ivory Rule.** Never use pure `#ffffff` with `#808080` gray on UI chrome; warm ivory (`#f5f3ec`) and warm mist (`#b8b6ae`) prevent halation against bright cumulus clouds.

## Typography

**Display Font:** Helvetica Neue (with Helvetica, Arial, sans-serif fallback)
**Body Font:** Helvetica Neue (with Helvetica, Arial, sans-serif fallback)
**Label/Mono Font:** System UI Monospace (`ui-monospace`, SFMono-Regular, Menlo, Consolas) for keycaps, serial commands, and LAN URLs.

**Character:** Tight, authoritative Neo-Grotesque Swiss lettering inspired by Schleicher flight placards and mechanical Winter instrument faces, paired with tabular numerals that never jitter at 30 Hz.

### Hierarchy
- **Display** (800, `clamp(3.5rem, 8vw, 5.75rem)`, line-height `0.92`, tracking `-0.035em`, uppercase): Launch screen title (`GLIDER`).
- **Headline** (700, `clamp(1.65rem, 3.2vw, 2.75rem)`, line-height `1.05`, tracking `-0.03em`): Interactive aircraft and soaring-site selectors on the launch screen.
- **Title** (800, `1.08rem`, line-height `1.2`, tracking `-0.02em`): Hardware & iPad drawer header and primary HUD readouts (`1.85rem` tabular numerals).
- **Body** (500–600, `0.92rem`, line-height `1.45`, max `68ch`): Segmented options, METAR weather summaries, and location search inputs.
- **Label** (700, `0.76rem`, line-height `1.2`, tracking `0.05em`, uppercase): Row headers, flight-bar action buttons, and status pills (never below `0.72rem` / `11.5px`).

### Named Rules
**The Tabular Telemetry Rule.** Every live flight number, axis percentage, METAR figure, and heading readout must set `font-variant-numeric: tabular-nums` so columns never shift during 30 Hz updates.

## Layout

The interface uses an **edge-anchored peripheral layout** with no centered marketing container:
- **Launch Screen (`#menu`):** Full-viewport flex column (`padding: clamp(24px, 4.2vw, 56px)`) backed by an asymmetric horizontal scrim (`95deg` from `0.78` alpha on the left to transparent at `76%`), leaving the right two-thirds open to the orbiting 3D sailplane and Alpine terrain.
- **In-Flight HUD & Action Strip:** Telemetry pins bottom-left (`#hud`); action pills pin bottom-right (`#flightBar`).
- **Hardware & Calibration Drawer (`#hwDrawer`):** Right-docked floating sheet (`width: min(460px, 92vw)`) so pilots can move the stick, pedals, and airbrake while simultaneously watching both the 3D control surfaces and the live calibration bars.
- **Responsive Breakpoint (`720px`):** Collapses two-column airport grids and hardware grids to single-column, shifts `#hud` above `#flightBar`, and hides top-right map credits to protect title legibility.

## Elevation & Depth

Depth comes from **atmospheric scrims and crisp 1px structural borders**, never drop-shadow halos on containers. Floating popovers and the hardware drawer use `rgba(11, 15, 21, 0.88)` with `backdrop-filter: blur(18px)` and a single `1px solid rgba(245, 243, 236, 0.34)` border. Text sitting directly over live 3D sky uses directional legibility shadow (`0 2px 10px rgba(0, 0, 0, 0.65)`).

### Named Rules
**The Single-Boundary Rule.** Declare container elevation once—with a crisp translucent border over backdrop blur, never pairing a `1px` border with a wide outer `box-shadow`.

## Shapes

- **Instrument precision radii:** Small controls and action pills use `6px`–`8px` corners; floating popovers and the hardware calibration drawer use `12px`–`14px` corners; hardware connection badges use full `999px` pills.
- **Segmented underlines:** Launch, thermal, weather, sun, and imagery selectors use clean `2px` bottom underlines rather than boxy segmented tabs, keeping visual weight minimal over the 3D terrain.

## Components

### Buttons
- **Shape:** Tight instrument corners (`8px` on launch CTAs, `6px` on compact flight-bar controls).
- **Primary (`#fly`):** Wingtip Signal Orange (`#ff5b1f`) fill with Canopy Night (`#0b0e13`) 800-weight uppercase text (`15px 44px`). Lifts `-1px` to `#ff713d` on hover with `cubic-bezier(0.16, 1, 0.3, 1)`.
- **Tow Release Action (`#towBtn`):** Tow-Release Amber (`#f2b705`) fill with dark ink, appearing only while hooked to an aerotow tug or winch cable.
- **Ghost (`#menuHwBtn`, `.small-btn`):** Translucent dark fill with `1px solid rgba(245, 243, 236, 0.34)` border; fills with signal orange or subtle ivory wash on hover.

### Chips
- **Style:** Pill status badges (`.status-pill`, `999px` radius) and rectangular hardware switch indicators (`.btn-chip`, `6px` radius).
- **State:** Neutral slate at rest; switches to translucent Variometer Lift Green (`rgba(56, 214, 107, 0.22)`) with a crisp `#38d66b` border when a Pico switch (`GP10`–`GP13`) is closed or an iPad SSE client connects.

### Cards / Containers
- **Corner Style:** `12px` on `.popover`, `14px` on `#hwDrawer`.
- **Background:** `rgba(11, 15, 21, 0.88)` with `18px`–`20px` backdrop blur.
- **Border:** `1px solid rgba(245, 243, 236, 0.34)`, no outer box-shadow.
- **Internal Padding:** `18px 20px` on popovers; `20px 22px` on the hardware drawer.

### Inputs / Fields
- **Style:** Borderless bottom-rule search bar inside `.popover` (`1px solid rgba(245, 243, 236, 0.18)`), warm ivory text, warm mist placeholder.
- **Focus:** Explicit `2px solid #ff5b1f` focus-visible ring with `2px` offset across every button, input, and select.

### Navigation
- **Launch Selectors (`.place`):** Oversized typographic dropdown triggers (`clamp(1.65rem, 3.2vw, 2.75rem)`) paired with an inline CSS geometric chevron and signal-orange specification tag (`34:1 · 17 M`, `VALAIS · SWISS ALPS`).

### Signature Component: Bidirectional Axis & Bezel Telemetry Bars
- Center-zeroed horizontal deflection bars (`.bar-track` + `.bar-fill.center`) render stick roll, stick pitch, and rudder pedal Hall-sensor travel symmetrically from `50%`, while unipolar bars render Schempp-Hirth airbrake travel, progressive TPU wheel-brake squeeze, and dynamic-pressure servo stiffness `q`.

## Do's and Don'ts

### Do:
- **Do** preserve exact millimeter coordinates (`wide` 260×155 mm and `compact` 190×142 mm) in `panel/gauges.js` so rendered dials align behind physical 3D-printed bezels.
- **Do** keep functional UI text at or above `11.5px` (`0.72rem`) and display tracking no tighter than `-0.035em`.
- **Do** keep the canopy yaw string visible in Canopy-Only Home-Cockpit mode while hiding the 3D mushroom pedestal.

### Don't:
- **Don't** place eyebrow or kicker labels above headings; let headings carry their own hierarchy.
- **Don't** use emoji or Unicode symbols as icons; use geometric CSS/SVG primitives or clear aviation labels.
- **Don't** obscure the center horizon with persistent banners, cards, or HUD boxes during flight.
