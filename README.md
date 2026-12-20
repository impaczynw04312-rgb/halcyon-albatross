[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/impaczynw04312-rgb/halcyon-albatross/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/impaczynw04312-rgb/halcyon-albatross/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

# Halcyon Albatross — The Glacier Rescue Run

A complete, original flight game for the desktop browser. No install, no network — serve `game/` with any static server and open `index.html` (or `node serve.ts`, then http://localhost:8080).

**Fly the rescue run.** You are the pilot of the *Halcyon Albatross* (HA-7), an orange-and-white ski-equipped rescue seaplane serving six arctic research stations — **Port Halcyon, Kittiwake Station, Sastrugi Camp, Beluga Bay, Aurora Observatory and Southlight Station** — scattered across snow islands in a teal sea under a crevassed northern glacier. The six-leg campaign links them all: take off from the groomed sea-ice strip, **thread the glowing gold target rings in sequence**, then line up on the approach lights and grease the landing. Score comes from ring accuracy and unbroken chains, the graded touchdown (sink / centreline / speed / alignment), time under par and fuel to spare — graded **S / A / B / C / D** with up to **3 stars** per leg, unlocking the next leg as you go.

**Bright midday arctic, chase view.** A projected terrain mesh renders snow islands, the glacier cap with crevasse banding, icebergs, pressure ridges and brash ice; red-roof station huts, hangars, antenna masts with blinking beacons, a striped lighthouse, windsocks, sequenced approach flashers and PAPI lights mark every strip. Other rescue planes work their circuits with callsign tags, bird flocks cross the sea, and clouds drift overhead. The Albatross banks and pitches with your inputs — spinning prop blur, nav lights and strobes, exhaust puffs, snow spray on the roll, ground shadow — and **C** drops you into the cockpit over the orange cowling.

**Seven ways to fly.** Beyond the campaign: **🪝 Winch Rescue** sends you to a survivor on a drifting floe (overturned boat, stranded snowmobile party, sledge team) — hold slow (under 105 kt) and low (40–220 m) overhead while the winch meter fills and they rise on the cable, then ring-run home and land them at HQ. **📦 Cargo Drop** loads three parachute crates for a bullseye painted on the sea ice: a predicted-impact **drop sight (✕)** walks across the ice as you line up — release with **X** or a click, watch the canopy drift with the wind, score by distance to the mark. **🏁 Gate Slalom** is a low pylon course of ten red-and-white striped gates with bunting banners and a live **split timer** at every gate, then land back at Port Halcyon to stop the clock.

**Three expedition sorties.** **⚡ Storm-Front Crossing** threads seven gold rings through a black cumulonimbus wall between Port Halcyon and Southlight — driving rain, forked lightning with thunder, and severe turbulence that rocks the wings hardest in the middle of the front (live turbulence meter on the HUD). **🚢 Icebreaker Escort** has you shadow the red-hulled icebreaker *Sisu* as she steams her channel breaking ice — hold station near and low off her bow inside the escort bubble to fill the meter while she moves under you, then land home to her horn salute. **🌌 Aurora Night Leg** is a night ring-run from Aurora Observatory home under dancing green-violet aurora ribbons and a starfield, landing lights on, to the floodlit Port Halcyon strip (live aurora KP meter). Named landmarks (Glacier Gate, Iceberg Cathedral, the Beluga Whale Pod, Sisu Channel) are labelled in the world and on the chart, and beluga pods porpoise and spout in the teal water.

**A working rescue service.** The **Contracts & Hangar** office posts five jobs a day — medical cold-boxes, fragile seismograph glass, urgent generator parts, heavy diesel drums — each with pay in **rescue credits (¤)**, a par time, weather and a delivery condition (fragile loads demand a sub-2 m/s touchdown; urgent ones must beat par). Earnings buy **hangar upgrades** — supercharged radial, long-span wing, auxiliary tank, reinforced skis, fast winch, drift-compensating drop sight, three levels each, all wired into the flight model. Every sortie is written into the **pilot logbook**, twenty-three **medals** track everything from a greased landing to a dead-stick arrival, a storm-front crossing and an aurora night landing, the **season chart** plots the circuit with your stars, and the tower keeps up a **radio ticker** of station chatter.

## Instruments & HUD

- **Lit instrument panel** — airspeed, artificial horizon, altimeter, heading, vertical speed, fuel and airframe gauges, throttle quadrant with flaps indicator, score / par clock / wind readout.
- **Altitude and airspeed tapes** (with radio-altitude callout when low), a **compass tape** with destination bug and digital heading, and a **route minimap** showing the archipelago, your route, every ring/gate and the destination strip.
- **Objective card** with ring/gate pips and chain counter, a **winch card** (distance, LOW/SLOW/OVERHEAD condition chips, winch meter), a **cargo card** (crates left, best crate, live sight distance with a DROP! cue), a **gate split card**, a **storm card** (live turbulence %), an **escort card** (NEAR/LOW/AIRBORNE chips + escort meter), an **aurora card** (KP index), a contract card, a target arrow with distance, and **stall / pull-up / low-fuel / engine-out warnings**. The minimap plots the storm front, the moving *Sisu* and the named landmarks.

## Flying

- **Controls** — mouse steering on by default (move off-centre to bank and climb, **T** toggles), A/D or ←/→ roll (bank to turn), W/S or ↑/↓ pitch (W climbs), **Shift/Ctrl** throttle (also R/V, mouse wheel, 0–9), **F** flaps, **B/Space** ski brakes, **C** camera, **X** drop crate, **P/Esc** pause, **H** help, **M** mute.
- **Real flight feel** — ground roll and rotation, lift and drag, stall with nose-drop, crosswind drift and squall gusts, fuel burn, flaps for slow floaty landings, bounces, damage from hard or off-strip touchdowns, ditching and crash outcomes, and a dead-stick glide if you run the tanks dry.
- **Weather** — clear midday, snow squalls (streaking snow, gusty wings, short visibility), sea fog (trust the compass, the ring light-pillars and the approach flashers), the storm front (rain, lightning, severe turbulence) and aurora night (starfield, moon, floodlit strips), assigned per leg, per contract and per expedition.
- **Sound** — every noise is synthesised with WebAudio: radial-engine growl tracking the throttle, slipstream wind, ring chimes that rise with your chain, radio blips, winch ticks, thunder rumbles, the icebreaker's horn, aurora chimes, touchdown thumps and the rescue jingle. No audio files.

## Layout

- `game/` — the static game (plain ES modules, canvas 2D, zero dependencies, zero network requests):
  - `game/src/world.js` — the archipelago: stations, terrain height, runways, icebergs, buildings
  - `game/src/flight.js` — flight model, stall, landing grader, cargo-impact prediction
  - `game/src/modes.js` — campaign legs, contracts, upgrades, achievements, radio script
  - `game/src/expeditions.js` — storm-front crossing, icebreaker escort, aurora night leg, landmarks, whale pods
  - `game/src/render.js` — perspective renderer: terrain mesh, stations, rings, storm wall, icebreaker, aurora, the aircraft
  - `game/src/hud.js` — instruments, tapes, minimap, objective/mode cards, season chart
  - `game/src/audio.js` — WebAudio synthesis
  - `game/src/main.js` — game state, screens, input, scoring, persistence
- `screenshots/` — four real renders of the game (cover, storm-front crossing, icebreaker escort, aurora night leg)
- `main.ts` + `vendor/makefun-game.ts` — the make.fun hand-in program; `serve.ts` — local static server
