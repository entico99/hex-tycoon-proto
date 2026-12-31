# Hex Tycoon (working codename)

Requires Node 22.12 or later.

```sh
npm install
npm run dev        # web app at http://localhost:5173
npm test           # all tests, including 10,000 headless ticks
npm run build      # production PWA in apps/web/dist
npm run preview    # serve that build at http://localhost:4173
```

The game is PC first. The mobile wrapper is parked and not part of the roadmap. To build it anyway (needs Android Studio, or Xcode on a Mac), from `apps/mobile`:

```sh
npm run add:android   # or add:ios; run once, after a build
npm run sync          # rebuild the web app and copy it in
npm run open:android  # or open:ios
```

| Control | Does |
|---|---|
| Mouse over a hex | Tells what is there |
| 1 to 9, 0, - | Pick a building, then click the map |
| R, Shift+R | Rotate the ghost, or what is under the mouse |
| Right click | Send the robot there, or leave what is being placed or drawn |
| Esc | Back |
| C | Claim land |
| Z, X, V | Lenses: Power, Throughput, Blockers |
| Drag from a building or an open corridor | Draw a corridor, let go at a building to order it |
| WASD, arrows, left or middle drag | Move the map |
| Q, E, wheel | Zoom |

Start with [docs/PLAN.md](docs/PLAN.md), [docs/GUARDRAILS.md](docs/GUARDRAILS.md) and [docs/SPEC_V1.md](docs/SPEC_V1.md).
