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

Start with [docs/PLAN.md](docs/PLAN.md), [docs/GUARDRAILS.md](docs/GUARDRAILS.md) and [docs/SPEC_V1.md](docs/SPEC_V1.md).
