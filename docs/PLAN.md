# Plan

## List 1: Phase 0, skeleton and guardrails (complete)

Exit criteria:

- [x] CLAUDE.md, PLAN, GUARDRAILS and SPEC_V1 exist, with open questions marked TBD
- [x] npm workspaces with strict TypeScript; type check passes
- [x] `packages/sim`: axial hex math, chunking, five channel types, stub `tick`, versioned save/load and migration runner
- [x] 10,000 ticks run headless in Node with identical output
- [x] The PWA builds, works offline, and shows hex chunks, coordinates and the bot polygon with pan and zoom
- [x] Capacitor config for iOS and Android

Phase 0 stops here. Marcin approved starting Phase 1 on 2026-12-29. Its design decisions, D1 to D11, are in `SPEC_V1.md`.

## List 2: Parking Lot (no code)

- Buildings, recipes, production, inventories
- Nodes, corridors, corridor tiers and merge/split (D1, D5, D6, D7)
- Research, including the unlock for ranked splits (D6)
- Valves and counters on nodes or corridors
- Waste stalls, the overflow/venting warning flag and the basic waste processor (D2, D10)
- Environmental waste absorption, constant trickle (D10, D11)
- Phase 2 or later: absorption weighted by ecology, with a floor above zero (D11)
- Ecology field, diffusion and drift (D3, D8, D9)
- Seasonal drift shifts, safe for offline catch-up
- "Regional Charter" prestige and new-seed runs (after v1)
- Builder bot movement, construction, salvage and legged animation
- Sub-grid bunker factories
- World generation, terrain types, saves in several slots, cloud saves
- Offline catch-up
- Cosmetics: skins, themes, bot chassis; any store or payment code
- Sound, tutorial, localization
- Final name, app id and icon. The app id must be chosen before the first store upload.
- Generated native projects in git. They stay out until the app id is final, because the id is written into many of their files.
