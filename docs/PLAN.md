# Plan

## List 1: Phase 0, skeleton and guardrails (complete)

Exit criteria:

- [x] CLAUDE.md, PLAN, GUARDRAILS and SPEC_V1 exist, with open questions marked TBD
- [x] npm workspaces with strict TypeScript; type check passes
- [x] `packages/sim`: axial hex math, chunking, five channel types, stub `tick`, versioned save/load and migration runner
- [x] 10,000 ticks run headless in Node with identical output
- [x] The PWA builds, works offline, and shows hex chunks, coordinates and the bot polygon with pan and zoom
- [x] Capacitor config for iOS and Android

Phase 0 stops here. Phase 1 has not started: its scope is Marcin's to set. D1 to D4 in `SPEC_V1.md` are decided; D5 to D10 are open, and each blocks only the work it names.

## List 2: Parking Lot (no code)

- Buildings, recipes, production, inventories
- Nodes, corridors, corridor tiers and merge/split (D1 decided; needs D5, D6 and D7)
- Waste stalls and the overflow/venting warning flag (D2 decided; needs D10)
- Ecology field, diffusion and drift (D3 decided; needs D8 and D9)
- "Regional Charter" prestige and new-seed runs (after v1)
- Builder bot movement, construction, salvage and legged animation
- Sub-grid bunker factories
- World generation, terrain types, saves in several slots, cloud saves
- Offline catch-up
- Cosmetics: skins, themes, bot chassis; any store or payment code
- Sound, tutorial, localization
- Final name, app id and icon. The app id must be chosen before the first store upload.
- Generated native projects in git. They stay out until the app id is final, because the id is written into many of their files.
