# Plan

## List 1: Phase 0, skeleton and guardrails (current)

Exit criteria:

- [x] CLAUDE.md, PLAN, GUARDRAILS and SPEC_V1 exist, with open questions marked TBD
- [x] npm workspaces with strict TypeScript; type check passes
- [x] `packages/sim`: axial hex math, chunking, five channel types, stub `tick`, versioned save/load and migration runner
- [x] 10,000 ticks run headless in Node with identical output
- [x] The PWA builds, works offline, and shows hex chunks, coordinates and the bot polygon with pan and zoom
- [x] Capacitor config for iOS and Android

Phase 0 stops here. The scope of Phase 1 is Marcin's to set, and it needs D1 and D2 from `SPEC_V1.md` first.

## List 2: Parking Lot (no code)

- Buildings, recipes, production, inventories
- Routes and conduits for any channel (needs D1)
- Waste behaviour (needs D2) and ecology behaviour (needs D3)
- Builder bot movement, construction, salvage and legged animation
- Sub-grid bunker factories
- World generation, terrain types, saves in several slots, cloud saves
- Offline catch-up
- Cosmetics: skins, themes, bot chassis; any store or payment code
- Sound, tutorial, localization
- Final name, app id and icon. The app id must be chosen before the first store upload.
- Generated native projects in git. They stay out until the app id is final, because the id is written into many of their files.
