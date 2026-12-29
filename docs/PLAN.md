# Plan

## List 1: Phase 0, skeleton and guardrails (complete)

Exit criteria:

- [x] CLAUDE.md, PLAN, GUARDRAILS and SPEC_V1 exist, with open questions marked TBD
- [x] npm workspaces with strict TypeScript; type check passes
- [x] `packages/sim`: axial hex math, chunking, five channel types, stub `tick`, versioned save/load and migration runner
- [x] 10,000 ticks run headless in Node with identical output
- [x] The PWA builds, works offline, and shows hex chunks, coordinates and the bot polygon with pan and zoom
- [x] Capacitor config for iOS and Android

## List 1: Phase 1, single-channel core (current)

Exit criteria:

- [x] Finite map with three terrain types and fog of war
- [x] Extractor, smelter, yard, waste processor and beacon, defined as data
- [x] Corridors with one channel and three tiers; even split, overflow and even merge at structures
- [x] Bottleneck, stall and venting telemetry; constant waste absorption
- [x] Claim price grows with terrain and revealed hexes, up to a cap (D15)
- [x] A building with waste cannot be removed; the panel shows what is left and for how long (D14)
- [x] The loop plays: extract, smelt, store, spend to claim an adjacent hex
- [x] Bot walks, builds and claims, deterministically
- [x] Headless tests, including 10,000 ticks and a save round trip
- [x] Map shows terrain, fog, corridors, structures and bot, with less detail when zoomed out
- [x] Touch and click controls to inspect, build, link, upgrade and claim
- [ ] Marcin has played it and approved it

Phase 1 stops here. Phase 2 has not started.

## List 2: Parking Lot (no code)

- Research, including the unlock for ranked splits (D6)
- Valves and counters on nodes or corridors
- Balance pass: the claim price curve (base, growth, cap, and whether revealed or claimed hexes count, D15) and all other placeholder numbers
- Recycling waste into something useful, and other recipes
- Fluids and power
- Plain junction nodes: today only structures merge and split
- Phase 2 or later: absorption weighted by ecology, with a floor above zero (D11)
- Ecology field, diffusion and drift (D3, D8, D9)
- Seasonal drift shifts, safe for offline catch-up
- "Regional Charter" prestige and new-seed runs (after v1)
- Builder bot salvage and legged animation; more than one bot
- Sub-grid bunker factories
- Choosing a region or seed, saves in several slots, autosave, cloud saves
- Offline catch-up
- Cosmetics: skins, themes, bot chassis; any store or payment code
- Sound, tutorial, localization
- Final name, app id and icon. The app id must be chosen before the first store upload.
- Generated native projects in git. They stay out until the app id is final, because the id is written into many of their files.
