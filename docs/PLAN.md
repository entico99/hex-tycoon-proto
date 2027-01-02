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
- [x] No building on a corridor, never an unclear line (D24)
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

## List 1: Phase 2, five-channel vertical slice (complete)

Exit criteria:

- [x] Power through local pylons with a ring, joined by overhead wire (D25)
- [x] Water through the existing corridors, kept minimal (D27)
- [x] Recycler: waste, water and power into Scrap (D27)
- [x] Ecology per hex: spreading, a fixed drift per region, slow recovery, Wetland (D3, D8, D9, D26)
- [x] Waste absorption weighted by ecology, with a floor above zero (D26)
- [x] A lens for each channel, and an inspector that names what is missing
- [x] Phase 1 rules unchanged: 30 Scrap reserve, EU only from solid goods, no waste in depots, no beacons
- [x] Headless tests: all channels in one base for 10,000 ticks, save round trip, version 8 save
- [x] Marcin has played it and approved it

The section "Parked for v2 and Phase 3" in SPEC_V1.md describes the direction after the follow-ups below.

## List 1: Phase 2 follow-ups (complete)

One pull request each, in this order.

- [x] PR 1: orders are paid on the click, plans stay free, an empty base can restart, Scrap ends at the Grinder (D18, D24, D28, D29)
- [x] PR 2: the game saves itself on the device from time to time and goes on from there; plans never block orders
- [x] PR 3: robot backpack with several trips (D31)
- [x] PR 4: Crystal Focus, power from the base core, and the Power Network as a discovery (D30). The power chain is back in the build list.
- [x] PR 5: visible water tiles for pumps, open along the shoreline (D34)

After the follow-ups:

- [x] Supply Depot: slots, stacks, waste as a stored good, sides that set themselves (D32)
- [x] Sides of yards, forced sides, rotation of Grinders and Recyclers, and corridors that come with a new building (D33, D35, D36)
- [x] One corridor out of a Salvage Extractor (D37)
- [x] Power shortages: users slow by supply / demand, shown in the stock bar, on the map and in the panel (D38)
- [x] Hauling and building only over claimed land, with "No claimed path" where there is none (D39)
- [x] Power for Extractors, Grinder and Waste Processor, and a starting area of 9 hexes that fits the first loop (D40)
- [x] Free links, and bays of buildings side by side that join without the robot (D41)
- [x] Longer corridors as pieces on the hex grid, one IN and one OUT each (D42)
- [x] Building without power is always allowed, and a Crystal Focus has a ring of its own (D43)
- [x] Construction takes goods from allowed, reachable buildings, gathering by hand, and a start without a yard (D45)
- [x] No free buildings: the Salvage Extractor and the Basic Waste Processor have a price (D46)
- [x] Opening and capacity: 4 slots for robot and Storage Yard, grinding by hand, first power from a Crystal Focus, and no move that breaks a corridor (D48)
- [x] Goods stay on the robot until they are used or unloaded, and a panel shows its cargo and what is reserved (D50)

Next, once Marcin says so: the research tree.

## List 1: PC vertical slice (comes before the research tree)

Marcin decided on 2026-12-30: the game is PC first, for desktop and Steam. The next goal is a session of 30 to 60 minutes that plays well with mouse and keyboard. The slice adds no resource, and only the building that Marcin asked for on 2026-12-31: the Research Studio. The Basalt Extractor came with it and went again (D67).

One pull request each, in this order. Step 1 starts after the corridor pieces are merged.

- [x] Step 1, PC controls: hover tooltips, a build bar, keys (rotate, cancel, pick a building, claim, pan, zoom), and faster drawing of large bases (D44)
- [x] Step 2, drag to route: draw corridor pieces by dragging from a building or an open end. It gives the same order as clicking (D47)
- [x] Step 3, lenses (D49): Power, Throughput and Blockers, with totals. Unpowered, power deficit, missing input, output full and waste full each have a mark of their own
- [x] Step 4, pace (D51): steeper claims, Components worth 10 EU, and three waste unlocks paid from the EU bank
- [x] Research Studio (D53, D54): a building with power that uses up Components for one of three technologies: Logistic Channel, Waste Relief, Basalt Extractor
- [x] First concept art (D56): pictures of the Salvage Extractor and the Grinder on the map and on buttons, and a manifest with a place for all others
- [x] Load and Unload at any building that has or takes the good (D55)
- [ ] Trial (D58): power from heat vents and crystal seams that are tapped, and a first land with a vent on it (D59, larger since D69). Merged, waits for Marcin to play it and to tune the numbers
- [x] One Basic Waste Processor for 3 Grinders, and one side for each neighbour (D60)
- [x] Turning a building drops the corridors that do not fit and joins those that do, shown first (D61)
- [x] Port-free hulls, port collars on the walls, one OUT for the Extractor, and a shared set of status marks (D62)
- [x] Junctions join and split corridors, from the Logistic Channel research (D63)
- [x] Cargo Mites walk on tracks and show what corridors move, and a corridor turns by 60 degrees at most on one hex (D64)
- [x] A right click sends the robot to a hex (D65)
- [x] Vector pictures of the first four buildings (D56), and plain rails instead of icons on the gates (D66)
- [x] Vector pictures of everything else: buildings, Junction, tracks, Cargo Mites, goods and the robot (D56)
- [x] Fewer ports: one way into a Waste Processor, one out of a Water Pump, two opposite ways into a Recycler. A Junction joins 2 or splits into 2. No Basalt Extractor: the Salvage Extractor digs basalt (D67)
- [x] A hexagonal region with 60 hexes a side (D68), a first land of 91 hexes, thermal rifts for 3 or 4 Vent Clamps (D69), and water in lakes only (D70)
- [ ] Step 5, goal: one goal with visible progress, hints for the first loop, an end summary and "play on"
- [ ] Marcin has played it for 30 to 60 minutes and approved it

Steps 1 to 3 change no game rule, so the recorded value in `determinism.test.ts` stays the same. Step 4 changes it on purpose.

Proposed limits on a base of 400 buildings at 1920 x 1080. Every step keeps them:

- A game step with its panel takes at most 5 ms, and a redraw at most 8 ms.
- Nothing is redrawn while nothing visible changes. Hover and drag previews never redraw the map.
- Panning and hovering hold 60 frames per second (D52). The timing readout shows it.

A working assumption that Marcin has not confirmed:

- Claiming a hex at distance 13 ends the slice (step 5, not built yet). That was 9 before the first land grew (D69), and costs the same. The other option is 600 EU per minute for 5 minutes.

Still open, waiting for Marcin: how the game is packaged for Steam (after the slice).

## List 1: Wasteland, the first hour

Marcin locked the design on 2027-01-01. It replaces the economy of the slice above. The design is in [Wasteland: the first hour](https://claude.ai/artifact/PzLf4H8LzA9MMrzXjQFdVH).

- [x] Real mites on a track between two hoppers, alone on a test page (D71). Marcin has tried it: 10,000 mites at a stable 4.4 ms per frame on a 240 Hz PC
- [x] Gathering, hand-crafting, the Research Lab, Stockpiles, Kiln and Grinder, on the page `wasteland.html` (D72), and Marcin has played it
- [x] Discovery 2: Thumper-Chisel Rig, Bio-Harvester, Harness Loom and directed tracks from wall to wall, with the mites of D71 (D73, D74), and Marcin has played it
- [x] Discovery 3: brine, paste and breeding (D75), and Marcin has played it
- [x] Trial: Kiln and Loom on two tiles, worked by mites or Rocky, and a larger start (D76), and Marcin has played it
- [x] Underpasses for tracks and aqueducts (D77), and Marcin has played it
- [x] Stockpiles that trade with machines they touch, machines that wait for a recipe, and copied settings (D79), and Marcin has played it
- [x] The price of each part of a track, and routes by hand (D80), and Marcin has played it
- [x] Discovery 4: the second Rocky (D81), and Marcin has played it
- [x] New places for the panels, machines in two parts, and a popup for the chosen tile (D82, D83), and production that starts by itself (D84), and Marcin has played it
- [ ] Research for the whole base, in a tree with two branches (D85, D86), and Marcin has played it
- [ ] Discoveries 5 and 6: steam and glass, playable without paste, tamed mites or the second Rocky (D86, D87), and Marcin has played it
- [ ] The two optional discoveries: Deep Stockpile and Ceramic Pannier (D86, D88), and Marcin has played it
- [ ] More space at the start: 10 tiles a side and room between finds (D89), and Marcin has played it
- [ ] Land without an edge, a signal from the base instead of a border, and soft fog (D90), and Marcin has played it
- [ ] Making by hand by the recipe (D91), and tracks that fork (D92), and Marcin has played it
- [ ] Open-ended lines (D93), nothing comes back and heaps on the ground (D94), and Marcin has played it
- [ ] The plan: ghosts that Rocky builds (D95), and Marcin has played it
- [ ] Discovery 7, with the Chime Splitter and Spire Stage 1
- [ ] The wasteland replaces the old game

## List 2: Parking Lot (no code)

- Phones and tablets: touch layout, phone checks and Capacitor builds. `apps/mobile` stays as it is, and nothing new is built for it
- Steam build, after the PC vertical slice
- Pause and game speed
- An info window for each building, opened by a click, that shows how well it performs. It replaces the wall of text in the panel (Marcin, 2026-12-31)
- Power Pylons on corners between hexes, after the PC vertical slice

- High-flow Recycling: Recyclers work twice as fast on the same Power (D51, taken out by D53)
- Tiers of buildings, and robots that cover 2 or 3 hexes. The art manifest has places for them (D56)
- Transmission Tunnel: an entrance and an exit piece, up to 3 hexes apart, that pass under buildings and corridors
- Basalt as a good of its own
- Saves that leave out what follows from the seed, before regions grow much beyond D68. A region with 180 hexes a side takes 1.1 MB now
- Terrain that differs from place to place, such as a scrap belt or a basalt ridge. A large region looks much the same everywhere (D68)
- Larger Junctions: 3 into 1 or 1 into 3, perhaps from research (D67)
- More research, including the unlock for ranked splits (D6)
- Valves and counters on nodes or corridors
- Balance pass: the exact expansion curves, factors and caps (D15), deposit shares and limits (D16), job ticks and tool tiers (D18), and all other placeholder numbers
- Phase 3: unlocking technologies, the late-game technology and item tables, and manufactured products with their EU values (D15)
- Long-horizon production and delivery goals for outer land (D15). Never wall-clock timers.
- Mining deposits, and more deposit types (D16)
- More recipes and more uses for water
- Power Pylon as an overlay or layer of its own. It stays a building for now; taps such as the Vent Clamp stay buildings for good.
- Resonance: a seam gives more once crystal machines cover it as a whole (D58)
- Power: distributed grids and underground lines, as later unlocks (D25); batteries
- Water: a pipe network with its own routing, bypasses and overpasses, freezing, mechanical transport, tanks (D27)
- v2 logistics: mergers, splitters, sorters and logic gates
- Grinders with several inputs (ore plus fuel)
- Connector tiers with their own silhouette and colour, logistics bot shuttles, separate research for machines and for logistics
- Storage tiers above the Supply Depot (D32), limits on how many slots one good may take, and Water in a hub
- Auto-connect for buildings that are moved, and for storage next to storage (D36)
- What research does with stored waste (D32), and hauling and backpack research (D31)
- Haul and dispatch queues for the robot (D31)
- Phase B of build pickup: buildings with a vendor role, and logistics networks (D45)
- Drilling for water
- Exploring and claiming water off the shore, as a researched unlock (D34)
- Bridged or floating corridors across water, as a researched unlock (D34). Bridges also let the robot haul across water (D39)
- Buildings on several hexes, in the distant future
- Plain junction nodes: today only structures merge and split
- More effects of ecology, beyond waste absorption
- Seasonal drift shifts, safe for offline catch-up
- "Regional Charter" prestige and new-seed runs (after v1)
- Builder bot salvage and legged animation
- Getting a second bot in play, through a Regional Charter or a purchase (D19)
- A library of saved, named or shared blueprints; copying a larger block; undoing a released plan
- Sub-grid bunker factories
- Choosing a region or seed, saves in several slots, cloud backup in the background
- Offline catch-up
- Cosmetics: skins, themes, bot chassis, rigs and dock badges
- Store, billing and entitlement code and screens
- Sound, tutorial, localization
- Final name, app id and icon. The app id must be chosen before the first store upload.
- Generated native projects in git. They stay out until the app id is final, because the id is written into many of their files.
