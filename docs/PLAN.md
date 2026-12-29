# Plan

## List 1: Phase 0, skeleton and guardrails (complete)

Exit criteria:

- [x] CLAUDE.md, PLAN, GUARDRAILS and SPEC_V1 exist, with open questions marked TBD
- [x] npm workspaces with strict TypeScript; type check passes
- [x] `packages/sim`: axial hex math, chunking, five channel types, stub `tick`, versioned save/load and migration runner
- [x] 10,000 ticks run headless in Node with identical output
- [x] The PWA builds, works offline, and shows hex chunks, coordinates and the bot polygon with pan and zoom
- [x] Capacitor config for iOS and Android

## List 1: Phase 1, single-channel core (complete)

Exit criteria:

- [x] Finite map with three terrain types and fog of war
- [x] Extractor, smelter, yard and waste processor, defined as data
- [x] Corridors with one channel and three tiers; even split, overflow and even merge at structures
- [x] Bottleneck, stall and venting telemetry; constant waste absorption
- [x] Expansion cost in Exploration Units, from distance, claimed hexes and land type (D15, D17)
- [x] Exploration Depot and one shared EU bank (D22)
- [x] Storage Yards for one good each (D23)
- [x] A building on a corridor joins it or is refused, never an unclear line (D24)
- [x] Scouting range counted from claimed land (D20)
- [x] Prices on land that can be claimed, by zoom level (D21)
- [x] Deposits from the seed, shown as "Unreadable Signal" until their technology is known (D16)
- [x] A building with waste cannot be removed; the panel shows what is left and for how long (D14)
- [x] The loop plays: extract, smelt, convert, spend to claim an adjacent hex
- [x] Bot walks and works through a job queue, deterministically, with job and tool multipliers (D18)
- [x] Staged plans with ghosts, moving buildings, and copying a block (D18)
- [x] Rules for more bots, as configuration only (D19)
- [x] Headless tests, including 10,000 ticks and a save round trip
- [x] Map shows terrain, fog, corridors, structures and bot, with less detail when zoomed out
- [x] Touch and click controls to inspect, build, link, upgrade and claim
- [x] Marcin has played it and approved it

## List 1: Phase 2, five-channel vertical slice (current)

Exit criteria:

- [x] Power through local pylons with a ring, joined by overhead wire (D25)
- [x] Water through the existing corridors, kept minimal (D27)
- [x] Recycler: waste, water and power into Scrap (D27)
- [x] Ecology per hex: spreading, a fixed drift per region, slow recovery, Wetland (D3, D8, D9, D26)
- [x] Waste absorption weighted by ecology, with a floor above zero (D26)
- [x] A lens for each channel, and an inspector that names what is missing
- [x] Phase 1 rules unchanged: 30 Scrap reserve, EU only from solid goods, no waste in depots, no beacons
- [x] Headless tests: all channels in one base for 10,000 ticks, save round trip, version 8 save
- [ ] Marcin has played it and approved it

Phase 2 stops here. The section "Parked for v2 and Phase 3" in SPEC_V1.md describes the direction.

## List 2: Parking Lot (no code)

- Research, including the unlock for ranked splits (D6)
- Valves and counters on nodes or corridors
- Balance pass: the exact expansion curves, factors and caps (D15), deposit shares and limits (D16), job ticks and tool tiers (D18), and all other placeholder numbers
- Phase 3: unlocking technologies, the late-game technology and item tables, and manufactured products with their EU values (D15)
- Long-horizon production and delivery goals for outer land (D15). Never wall-clock timers.
- Mining deposits, and more deposit types (D16)
- More recipes and more uses for water
- Power: distributed grids and underground lines, as later unlocks (D25); batteries
- Water: a pipe network with its own routing, bypasses and overpasses, freezing, mechanical transport, tanks (D27)
- v2 logistics: belts on hexes, ports on six sides, mergers, splitters, sorters and logic gates, rotation, copy and paste
- Smelters with several inputs (ore plus fuel)
- Connector tiers with their own silhouette and colour, logistics bot shuttles, separate research for machines and for logistics
- A storage building for several goods, as a higher tier (D23)
- Buildings on several hexes, in the distant future
- Plain junction nodes: today only structures merge and split
- More effects of ecology, beyond waste absorption
- Seasonal drift shifts, safe for offline catch-up
- "Regional Charter" prestige and new-seed runs (after v1)
- Builder bot salvage and legged animation
- Getting a second bot in play, through a Regional Charter or a purchase (D19)
- A library of saved, named or shared blueprints; copying a larger block; undoing a released plan
- Sub-grid bunker factories
- Choosing a region or seed, saves in several slots, autosave, cloud saves
- Offline catch-up
- Cosmetics: skins, themes, bot chassis, rigs and dock badges
- Store, billing and entitlement code and screens
- Sound, tutorial, localization
- Final name, app id and icon. The app id must be chosen before the first store upload.
- Generated native projects in git. They stay out until the app id is final, because the id is written into many of their files.
