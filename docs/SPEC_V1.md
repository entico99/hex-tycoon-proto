# Spec v1 (draft)

Working codename only. Anything marked **TBD** waits for Marcin.

## Fixed

- Grounded, near-present post-apocalyptic salvage. No combat.
- Runs in the browser, as an installable PWA, and on phones and tablets through Capacitor.
- Low-burn 2D.
- Five channels: Solids, Liquids/Gases, Power, Waste, Ecology. Solids, liquids and waste travel through corridors, Power spreads through pylons (D25), and Ecology is a field on the map (D3).
- Builder: a non-human, six-legged salvage and construction bot, inspired by Rocky from *Project Hail Mary*. Its legs align with the six hex edges.

## Decided

Marcin decided D1 to D25 on 2026-12-29, and the scope of D27. D26 and the use of water in D27 follow Claude's Phase 2 plan and can still change. All are built except D19, which is configuration only. D12 was replaced the same day: beacons are retired. D15 was replaced by Exploration Units.

### D1. Routing: nodes linked by corridors

- The player places nodes and links them with corridors. Each corridor has a capacity. There is no hex-by-hex conduit laying.
- Corridors have upgrade tiers, for example haul, then belt, then trunk. Tiers are data.
- Flows can merge and split. A corridor joins exactly two nodes, so merging and splitting happen at nodes. D6 says how a split is shared out.
- Why: easy to use by touch, and cheap to simulate and draw on phones. Tiers and merge/split keep the optimization depth.

### D2. Waste with nowhere to go: the building stalls

- A building that cannot get rid of its waste stops until the waste is cleared.
- The sim may report an "overflow/venting" warning flag. The flag is information only: it removes no waste and harms nothing.
- No permanent tile destruction in v1.
- Why: deterministic, recoverable, and safe for capped offline catch-up.

### D3. Ecology: a field, not cargo

- Ecology is a value on the map that buildings raise or lower. It spreads to neighbours (diffusion).
- Scrubbers, wetlands and prevailing drift shift it.
- Buildings change it only while they work. Stored waste does not, so the venting flag stays information only (D2).
- It never travels through a corridor and is never held in an inventory. Code that moves cargo must select transported channels from channel data, not by checking for the id `ecology`.
- The value is stored per hex (D8), and drift is fixed per region (D9).
- Why: it is a condition of a place, and it keeps the other four channels clean.

### D4. Map: a finite region

- v1 plays on one fixed region, chosen at the start. No new chunks open during play.
- The size is data. The current 3 x 3 chunks is a placeholder.
- Why: bounded saves, and predictable memory and frame rate on phones. It also leaves a clean hook for "Regional Charter" runs on a new seed, which are in the Parking Lot.

### D5. Corridor cargo: one channel per corridor

- Each corridor carries exactly one transported channel. Channels never share a corridor.
- Its capacity can be upgraded through tiers (D1).

### D6. Splitting flow at a node: even split first, ranking later

- At the start, outgoing corridors share the flow equally. A share that one cannot take overflows to the others.
- Research later unlocks ranked splits: the player ranks outgoing corridors, higher ranks fill first, and equal ranks split evenly.
- Valves and counters are in the Parking Lot.

### D7. Distance: flow rate only

- A corridor moves up to its capacity per second. Length affects the build cost, not delay.
- No per-item transit entities or arrays, ever. If a delay turns out to be needed, it is at most one number per corridor (a lag or fill level).

### D8. Ecology resolution: per hex

- Every hex on the finite map has its own ecology value.

### D9. Prevailing drift: fixed per region

- Each region has one drift direction and strength, set by its seed. It does not change during play.
- Seasonal shifts are in the Parking Lot. If they come, they must be safe for offline catch-up.

### D10. Avoiding a waste deadlock: two fallbacks

- A basic waste processor is free to build and needs no power or other input.
- The environment also absorbs a trickle of waste. D11 defines it.
- Both must stay too slow to replace real recycling. The rates are data.

### D11. Environmental absorption: a trickle

- Waste held by a building shrinks at a slow rate. The rate is data and is never zero.
- Phase 1 had the same rate everywhere. Since Phase 2 it depends on ecology (D26). It has no effect on ecology.
- Why: it guarantees a way out of every waste deadlock.

### D12. Claiming: no beacon, only touching land

- A hex can be claimed if it is explored and touches the player's land. Claiming costs Exploration Units (D15) and bot time.
- What holds expansion back is the price (D15) and unreadable signals (D16), not a radius. There are no rules against long, thin claims.
- Claim Beacons were retired. An older save loses them and gets back what was paid for them.

### D13. Basic Waste Processor: in Phase 1

- It is the fifth Phase 1 structure, with a placeholder shape. Waste reaches it through its own corridor (D5).
- It only removes waste. The Recycler (D27) turns waste into something useful.

### D14. Removing a building that holds waste: blocked

- A building can only be removed once its waste is gone. The panel shows how much is left and about how long it will take.
- The player can unlink incoming corridors from the same panel, so that no new waste is made.
- Moving a building follows the same rule. The move cannot be ordered while the building holds waste.
- Once a move can start, the building stops working and takes no more deliveries, so it cannot fill up with waste again. While the move still waits for land or materials, the building works on, because it may be what brings them. A move that is only planned changes nothing.
- A moved building keeps its goods and its corridors. The player pays only what longer corridors add.
- Removing and unlinking are instant and need no bot, so a stuck factory can always be freed.
- A misplaced building can be undone for a full refund as long as it has made or received no waste.
- Why: waste stays a real constraint, and rebuilding does not dodge the stall (D2).

### D15. Expansion cost: a budget in Exploration Units

Every claim has a budget in Exploration Units (EU), paid from the EU bank that depots fill (D22). Goods that took more work are worth more EU. Three layers multiply:

| Layer | Effect |
|---|---|
| 1. Distance from the start | The main ramp |
| 2. Hexes claimed so far (D17) | Keeps rising, but ever more slowly, so a very large base never goes flat |
| 3. Land and deposit | A multiplier per terrain and deposit. A deposit can also need a technology (D16) |

- Nothing demands a certain good or technology. Far land simply has a large budget, which is easier to fill with better goods. The earlier technology gate by distance is gone.
- The budget is taken from the bank in one go when the bot starts the claim. Until then the claim waits, for example "waiting for EU (40 / 75)". Cancelling a started claim puts its EU back.
- Only the bank pays. Goods in storage are never spent on land.
- The inspector shows the budget, what the bank gives and the EU that remain.
- Everything is data: `EXPANSION` in `expansion.ts`, `EU_VALUES` in `eu.ts`, `claimPercent` in `terrain.ts` and `deposits.ts`.

### D16. Deposits and "Unreadable Signal"

- Every deposit is placed when the region is made, from the seed alone, and saved with the map.
- Seen without its technology, a deposit hex shows only "Unreadable Signal". The game never says what it is or what would read it. It has no price and cannot be claimed.
- After the technology is unlocked, the signal turns white on the map and its panel offers "Re-scan the signal". This is a job (D18), and the slowest one. When it is done the hex becomes readable. The deposit is the one that was always there.
- `SIGNAL_TIER` in `recon.ts` can hide signals until the sensors reach a tier (D20). A hidden signal stays in the fog, and scouting it again later finds it. It is 0, so signals always show.
- Rules that keep a region readable: no deposit within 4 hexes of the start, at most 10% of the hexes at any distance, and never two side by side. Gated land can therefore never wall off other land.
- Uranium, read with Electricity, is the first deposit. No building uses it yet.

### D17. Scouting is free: volume counts claimed hexes

- Exploring costs no EU and never changes a price.
- The volume factor grows only with the number of hexes claimed since the start. The save stores that count (`expansion.claims`). It goes up when a claim is done and never goes down, so nothing the player builds or removes changes a price.

### D18. Bot jobs: a queue with timers

- Scouting, re-scanning a signal, claiming, building, moving, linking, upgrading and improving tools are jobs. The bot walks to the place, then works for a number of ticks.
- A job tick is 0.1 seconds of game time. Jobs run only on the game's own ticks, so they are deterministic and never use a clock.
- Ticks = base ticks x job type x tools, rounded up, at least 1.
- Rearranging is cheap and pushing outward is not: see the job table below.
- Better tools speed up all work and walking. Each tier costs materials, and the last one also needs a technology.
- The queue has no limit. Jobs can be ordered at once or staged as a plan, shown as ghosts on the map. A plan does nothing until it is started, and can build on itself: a planned corridor can join two planned buildings.
- "Copy this block" repeats a building, its neighbours and the corridors between them somewhere else, as a plan.
- The bot takes the first job that can start. A job that waits for land or materials is passed over and never holds up the others.
- A job is paid when the bot starts it, so a base can be planned before the materials exist. Cancelling a started job refunds it in full, and a job that has not started has cost nothing.
- Every waiting job says what it waits for, for example "waiting for Metal (3 / 15)", "waiting for EU (40 / 75)", an earlier job, or waste to clear. Each one can be moved to the front or cancelled.
- An upgrade shows its blocker, or its progress and time left, on the corridor and on its button, with Cancel beside it. The corridor keeps working until the upgrade is done.
- If no yard stores a good that a corridor upgrade waits for, the panel says so, because waiting alone would never bring it.
- A job that can no longer happen is dropped and refunded.

### D19. More bots: one more job at a time, nothing else

- A game has one bot. Rules for more are configuration only (`FLEET` in `fleet.ts`): nothing in the game adds a bot yet.
- An extra bot only works on one more job at the same time. Production, corridors, tools and prices never depend on the number of bots.
- An extra slot is permanent, never rented or timed. The limit is the same whether a slot was earned or bought, and the save does not record which it was.
- Skins and other cosmetics never change the sim. Store and billing are in the Parking Lot.

### D20. Scouting range: counted from claimed land

- A bot can scout a hex if claimed land lies within the range: 2 hexes at first. Two technologies raise it to 3 and then 4 (`RECON_TIERS` in `recon.ts`). The sim enforces this, not only the UI.
- Structures never extend the range. A claim in the queue counts for planning, and the scout then waits for it.
- A claim shows its hex and the hexes next to it. A bot sees one hex around it, but never beyond the range.
- The walk of a scout has a longest time, so a trip across a large base never locks up the bot. It can be cancelled on the way.

### D21. Prices on the map, by zoom

- Only land that can be claimed next shows a price. Claimed land stays clear.
- Zoomed out, chevrons show a band: one is easy, two is a heavy drain on the bank, three is more than it holds. Colour says the same.
- Zoomed in, or in claim mode at any zoom, the exact EU show. Muted is easy, amber takes at least half of the bank, red is not affordable yet.
- Claim mode stays on until it is switched off. A tap on a priced hex claims it.
- Prices are worked out again when land or orders change, and at most once a second when only the bank changes. The map redraws only if a price or band changed.

### D22. Exploration Depot: goods become EU, in one shared bank

- Any good with an EU value can be sent to a depot through a corridor. It becomes EU in the same tick and goes to one bank for the whole base. A later product only needs its value in `EU_VALUES`, and every depot takes it.
- A depot holds nothing. It can be removed or moved at any time without losing EU, and the bank stays usable with no depot at all.
- Conversion is final. EU never turn back into goods.
- Waste has no EU value, so a depot is no way around the trickle (D10, D11) or the removal rule (D14).
- A new depot takes every good that has an EU value. The player can block and allow each good per depot. A corridor that brings a blocked good says so at both ends.
- A Storage Yard never gives its last 30 Scrap to depots, so there is always enough for a first building. The reserve applies to depots only: building, linking and other buildings may still use it, so it never holds up clearing waste or restarting a stalled base.
- Several depots work side by side. Only corridors limit how fast goods arrive.

### D23. Storage Yard: one kind of goods

- A Storage Yard stores one good. A new yard settles on the first good that arrives, from its oldest corridor. The first yard of a region stores Scrap.
- It keeps that choice when it runs empty. The player can set another good, or clear the choice, once the yard holds nothing else. So a yard never mixes goods by choice.
- A corridor that could carry nothing because of this is refused, with the reason. An existing one stops and says why.
- Refunds go to the yard for that good, then to a yard that is still free, then to the oldest yard. So a yard can hold a little of another good. It can be spent or sent on, and no corridor adds to it.
- A yard for several goods is a later, higher tier (Parking Lot).
- Why: a route and its bottleneck can be read off the map.

### D24. No corridor runs through a building

- A corridor is a straight line. It crosses the hexes whose inside it runs through. A line that only follows an edge crosses neither hex.
- A building placed or moved onto a corridor joins it if goods can pass: `A -> B` becomes `A -> C` and `C -> B`. Both halves keep direction and tier. The length stays the same, so nothing is paid or refunded, and what was paid is divided by length.
- If goods cannot pass there, for example at a depot, the building or the move is refused until the player unlinks the corridor. The button names the corridor. Nothing the player builds ever cuts one.
- The build button says beforehand how many corridors it joins.
- If a yard settles on another good while the building goes up, the corridor is still joined, and the half that no longer fits stops and says why.
- If joining would double a corridor, the better tier stays and the other is refunded.
- A new corridor, or one that a move would drag along, cannot be ordered across a building that is there or planned.
- Order is fixed: oldest corridor first, then the nearest building on its way. Older saves are cleared the same way when they load. A corridor there that cannot be joined is cut: its price comes back in full, and both ends show a warning until they are linked again or the player hides it.

### D25. Power: local pylons with a ring

- A Power Pylon serves every building within 2 hexes. The map shows the ring.
- Pylons whose rings can meet, up to 4 hexes apart, join by overhead wire without an order or a price. Wires are drawn, and an early tangle is accepted. They cross anything.
- Joined pylons form one grid. No hex is ever in two grids.
- Power is made and used in the same tick. It is never stored, carried by a corridor or turned into EU.
- In a shortage every user in the grid slows by the same share. Nothing breaks. With more power than needed, every maker slows by the same share and burns only that.
- No Phase 1 building needs power, and the Scrap Burner needs none either, so a base can always start again.
- For power this replaces D1, D3 and D5, which had it travel through corridors.
- Distributed grids and underground lines are later unlocks (Parking Lot).

### D26. Absorption follows ecology

- Waste held by a building shrinks at 50% of the normal rate on the worst land, 100% on neutral land and 150% on the best. The floor is never zero, so every waste deadlock still clears by itself.
- That is the only effect of ecology for now. It never damages a building or slows one directly.
- Land slowly returns to neutral. The drift carries dirt out of the region at its edge.

### D27. Water: minimal, for recycling and restoring land

- Water uses the corridors that already exist (D1, D5). There is no pipe system of its own.
- Its first uses are the Recycler, which turns waste, water and power into Scrap, and the Wetland, which raises ecology.
- A Recycler returns less Scrap than its power costs, so no loop makes Scrap from nothing. That Scrap is an ordinary good, and a depot takes it.
- A pipe network, bypasses, overpasses, freezing and mechanical transport are in the Parking Lot.

## Rules and numbers

All numbers are placeholders for balancing. They live in `structures.ts`, `ecology.ts`, `corridors.ts`, `fleet.ts`, `recon.ts`, `expansion.ts`, `terrain.ts` and `deposits.ts` in `packages/sim/src`.

| Structure | Cost | Does |
|---|---|---|
| Salvage Extractor | Free | 2 Scrap per second, on Scrap Fields only |
| Basic Smelter | 30 Scrap | 2 Scrap into 1 Metal and 0.5 Waste per second |
| Storage Yard | 20 Scrap | Holds 200 of one good; what it holds pays for everything but land |
| Basic Waste Processor | Free | Removes 0.05 Waste per second |
| Exploration Depot | 20 Scrap | Turns goods into EU as fast as corridors bring them |
| Scrap Burner | 20 Scrap | 1 Scrap into 4 Power and 0.2 Waste per second |
| Power Pylon | 10 Scrap | Shares power within 2 hexes |
| Water Pump | 20 Scrap | 1 Power into 2 Water per second, on any land |
| Recycler | 20 Scrap, 10 Metal | 0.5 Waste, 1 Water and 1 Power into 0.25 Scrap per second |
| Wetland | 20 Scrap | Uses 1 Water per second |

| Ecology | Value |
|---|---|
| Scale | 0 to 100 points per hex, 50 at the start |
| Smelter, Scrap Burner, Wetland at full speed | -0.6, -1.0 and +1.5 points per second on their own hex |
| Spreading | 1% of the difference to each neighbour per second |
| Drift | 0.5% to 1.5% per second to one neighbour, set by the seed |
| Recovery | 0.2% of the way back to 50 per second |

| Corridor tier | Per second | Cost per hex of length |
|---|---|---|
| Haul | 1.5 | 1 Scrap |
| Belt | 4 | 1 Metal |
| Trunk | 10 | 3 Metal |

| Job | Base ticks | Job type |
|---|---|---|
| Link, or upgrade a corridor | 4 per hex of length | 50% |
| Move a building | Its build time | 50% |
| Build | Extractor 20, smelter 40, yard 30, processor 30, depot 40, burner 40, pylon 20, pump 30, recycler 40, wetland 40 | 100% |
| Scout | 5 | 100% |
| Improve tools | 30 | 100% |
| Claim | 20 | 150% |
| Re-scan a signal | 40 | 200% |

| Tools | Ticks | Cost |
|---|---|---|
| Salvaged | 100% | Start with these |
| Reforged | 50% | 40 Metal |
| Powered | 10%, so 10 ticks become 1 | 120 Metal, and Electricity |

- The walk to a scout or re-scan job takes at most 60 ticks in total.
- Walking one hex takes 4 ticks on Ash Flat, 6 on Scrap Field and 9 on Basalt Rock. Tools shorten this too.

- The trickle (D11) removes 0.1 Waste per second on neutral land from every building that holds waste. A full smelter there runs at 20% speed, or 50% with one processor linked.
- Terrain sets the walking time and scales the claim price: Ash Flat 100%, Scrap Field 150%, Basalt Rock 80%.
- EU of one unit: Scrap 1, Metal 5.
- Distance curve, where x is the distance beyond 2: 50 + 2.5x + 0.45x² EU.
- Volume factor: +300% x claims / (claims + 200). That is +33% after 25 claims, +100% after 100 and +214% after 500.
- A Uranium deposit doubles the price of its hex. It covers up to 4% of the region.
- Every region starts the same way: 7 claimed hexes, a yard with 60 Scrap, and at least two Scrap Fields.
- The bot walks a shortest path, and the seeded generator picks between equal ones.
- Removing a structure or corridor, or cancelling a job, refunds everything that was paid (D14 can delay a removal). Extractors are free too. Together these mean that a player cannot run out of moves.

## Open decisions

New ones go here, marked TBD, with two options and a recommendation. The option that is built stays until Marcin decides.

None at the moment.

## Parked for v2 and Phase 3

Marcin's direction from 2026-12-29. None of it is built, and none of it changes a Phase 1 rule. Where it differs from D1, D5 or D7, those stay in force until Marcin replaces them.

- **Hex belts and ports**
  - Belts that occupy tiles: straight pieces and bends only, one way in and one way out.
  - Buildings connect explicitly to buildings, through ports on six sides with several inputs and outputs.
  - Routing parts from research: mergers, splitters, sorters, later logic gates.
  - Easy rotation, and blueprints to copy and paste.
- **Smelters with several inputs**: ore plus coal or another fuel.
- **Connector tiers** told apart by silhouette and colour: Gray, Green, Blue, Purple. Late in the game, shuttles flown by logistics bots.
- **Separate research branches** for machine speed and efficiency, and for logistic throughput.
- **Buildings on several hexes**, in the distant future: placed by an anchor hex, with a ghost preview.
- **Power**: distributed grids and underground lines (D25).
- **Water**: a pipe network with its own routing, bypasses and overpasses, freezing, mechanical transport (D27).
- **Storage for several goods**, as a higher tier of logistics building (D23).

## Technical defaults (easy to change, no decision needed now)

| Choice | Value | Where |
|---|---|---|
| Hex orientation | Pointy-top, so bot legs point left, right and along the diagonals | `render/src/layout.ts` |
| Map size | 3 x 3 chunks of 8 x 8 hexes, placeholder | `sim/src/world.ts` |
| Tick rate | 10 per second, placeholder | `sim/src/tick.ts` |
| Renderer | Canvas 2D, no PixiJS yet; enough for placeholder shapes and adds no dependency | `render/src/renderer.ts` |
| Amounts | Whole micro-units, so sums are exact on every device | `sim/src/resources.ts` |
| Detail level | Structure names and flow rates show from zoom 0.7 | `render/src/renderer.ts` |

## Save format

JSON: `{ format, version, seed, state }`. Loading parses, migrates one version at a time, then validates. Saves from a newer build are refused. Version 2 is the first Phase 1 build. Version 3 adds deposits, technologies and purchase prices; a version 2 save gets deposits only under land it has not seen. Version 4 adds the job queue, bots, tools, expansion counts and corridor purchase prices; tasks that were already paid for are refunded and wait in the queue. Version 5 removes beacons, with a refund, and the beacon count. Version 6 adds the scouting range; scout jobs in older saves are dropped, which costs nothing. Version 7 adds the EU bank, which starts empty, and depot filters. Version 8 adds what a yard stores and the warning for a cut corridor. An old yard that holds Scrap stores Scrap from then on, and keeps its Metal to be spent. Version 9 adds ecology, which starts at 50 everywhere. Power grids are not saved, because they follow from where the pylons stand. A Phase 0 save keeps its clock and gets a new region from its seed.
