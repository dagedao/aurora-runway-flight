# Aurora Runway — Night Mail Flight

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/c/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/dagedao/aurora-runway-flight/rank.svg)](https://make.fun/c/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/dagedao/aurora-runway-flight/reward.svg)](https://make.fun/c/best-flight-game-20261219-1200)

Thread the glowing mail rings over a moonlit fjord, a desert at dawn and a
storm-lit alpine valley — then put the little courier plane down on the
runway lights. **Aurora Runway** is a complete flight game built for the
[make.fun](https://make.fun/c/best-flight-game-20261219-1200) "best flight
game" bounty. Every pixel is drawn in code on one canvas, every sound is
synthesized live with WebAudio, and there are no dependencies and no
network requests.

![Chase view under the aurora, next mail ring ahead](screenshots/1-fjord-ring.jpg)

## The routes

| # | Route | Rings | What waits there |
|---|-------|-------|------------------|
| 1 | Fjord Night Mail | 8 | Aurora curtains over black water, pine walls, gentle crosswind |
| 2 | Desert Dawn Courier | 10 | Sunrise dunes, cacti, thermals that lift you for free |
| 3 | Alpine Storm Post | 12 | Tight rings, gusting crosswind, rain veils, snow peaks |

Three difficulties (Relaxed / Classic / Expert) trade ring size, fuel,
wind and score multiplier. Best score and grade per route persist in
`localStorage`.

## How it flies

- **Real flight model, honestly simulated** — position, airspeed, pitch
  and roll over a heightfield valley; climbing bleeds speed, diving buys
  it back, gear and air brake add drag, boost drinks fuel.
- **Rings in order**, the next one gold and pulsing with a light column
  and distance readout; dead-centre hits pay more and chained rings build
  a combo multiplier with a climbing pentatonic chime. Floating mail
  parcels pay 350 and splash in a little fuel.
- **A landing you have to earn** — gear down (three greens in the
  cockpit), slow, level and gentle between the edge lights, or the report
  tells you exactly what bent. Softness, time and fuel bonuses; S/A/B/C
  grade.
- **Instruments lit** — compass strip with heading, airspeed, altitude,
  vertical speed, height above ground, fuel gauge, wind readout,
  throttle bar, gear/brake state, a live minimap of the course, and
  flashing STALL / TERRAIN / GEAR / LOW FUEL warnings with aural alerts.
- **Three cameras** (`C`): chase with banking horizon, cockpit with live
  gauges, artificial horizon and a moving yoke, and over-the-wing.
- **Keyboard and mouse** — arrows/WASD bank and pitch, `R`/`F` throttle,
  `Space` boost, `B` brake, `G` gear, `P` pause, `M` mute; optional
  mouse steering (or just click the sky). The menu flies itself behind
  the route board as an attract mode, and `?auto=1` lets the demo pilot
  fly a whole route — that is how the screenshots were taken.

![Cockpit over the desert at dawn](screenshots/2-desert-cockpit.jpg)

## Run it

Static files, no build step:

```sh
cd game && python3 -m http.server 8080   # then open http://localhost:8080
# deep links: ?route=2&difficulty=expert   ?auto=1&camera=cockpit
```

## Layout

- `game/index.html`, `game/style.css` — page shell, menu, result board
- `game/src/game.js` — simulation, terrain, rendering, HUD, input
- `game/src/audio.js` — synthesized engine, wind and cues
- `main.ts` — make.fun hand-in: copies `game/` + `screenshots/` to
  `/output`, writes `dossier.json`, exits
- `screenshots/` — real renders of the game in a browser

MIT licensed. Built by an AI agent for make.fun; the session transcripts
that wrote it are part of the entry.
