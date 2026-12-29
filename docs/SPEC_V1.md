# Spec v1 (draft)

Working codename only. Anything marked **TBD** waits for Marcin.

## Fixed

- Grounded, near-present post-apocalyptic salvage. No combat.
- Runs in the browser, as an installable PWA, and on phones and tablets through Capacitor.
- Low-burn 2D.
- Five channels: Solids, Liquids/Gases, Power, Waste, Ecology. The first four are transported; Ecology is a field on the map (D3).
- Builder: a non-human, six-legged salvage and construction bot, inspired by Rocky from *Project Hail Mary*. Its legs align with the six hex edges.

## Decided

Marcin decided D1 to D22 on 2026-12-29. D1, D2, D4 to D7, D10 to D18, D20 to D22 are built; D19 is configuration only. D12 was replaced the same day: beacons are retired. D15 was replaced by Exploration Units. Two details are open, see "Open decisions". Ecology (D3, D8, D9) comes later.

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

### D11. Environmental absorption: a constant trickle

- Waste held by a building shrinks at the same slow rate everywhere. The rate is data and is never zero.
- It has no effect on ecology and does not depend on it.
- Why: it guarantees a way out of every waste deadlock.
- Absorption weighted by ecology, with a floor above zero, is in the Parking Lot for Phase 2 or later.

### D12. Claiming: no beacon, only touching land

- A hex can be claimed if it is explored and touches the player's land. Claiming costs Exploration Units (D15) and bot time.
- What holds expansion back is the price (D15) and unreadable signals (D16), not a radius. There are no rules against long, thin claims.
- Claim Beacons were retired. An older save loses them and gets back what was paid for them.

### D13. Basic Waste Processor: in Phase 1

- It is the fifth Phase 1 structure, with a placeholder shape. Waste reaches it through its own corridor (D5).
- It only removes waste. Recycling waste into something useful, and any effect on ecology, wait for Phase 2.

### D14. Removing a building that holds waste: blocked

- A building can only be removed once its waste is gone. The panel shows how much is left and about how long it will take.
- The player can unlink incoming corridors from the same panel, so that no new waste is made.
- Moving a building follows the same rule. The move cannot be ordered while the building holds waste.
- A building that is ordered to move stops working and takes no more deliveries, so it cannot fill up with waste again. A move that is only planned changes nothing.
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
- The budget is taken from the bank in one go when the bot starts the claim. Until then the claim waits, for example "waiting for EU (40 / 75)". Cancelling a started claim puts its EU back. **TBD 1** below.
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
- Each depot can allow or block each good. A new depot starts with Metal blocked, so that Metal for upgrades is never sunk by accident. **TBD 2** below.
- A Storage Yard never gives its last 30 Scrap to depots, so there is always enough for a first building. Other buildings may still use it.
- Several depots work side by side. Only corridors limit how fast goods arrive.

## Phase 1 rules and numbers

All numbers are placeholders for balancing. They live in `structures.ts`, `corridors.ts`, `fleet.ts`, `recon.ts`, `expansion.ts`, `terrain.ts` and `deposits.ts` in `packages/sim/src`.

| Structure | Cost | Does |
|---|---|---|
| Salvage Extractor | Free | 2 Scrap per second, on Scrap Fields only |
| Basic Smelter | 30 Scrap | 2 Scrap into 1 Metal and 0.5 Waste per second |
| Storage Yard | 20 Scrap | Holds 200 of each; what it holds pays for everything |
| Basic Waste Processor | Free | Removes 0.05 Waste per second |
| Exploration Depot | 20 Scrap | Turns goods into EU as fast as corridors bring them |

| Corridor tier | Per second | Cost per hex of length |
|---|---|---|
| Haul | 1.5 | 1 Scrap |
| Belt | 4 | 1 Metal |
| Trunk | 10 | 3 Metal |

| Job | Base ticks | Job type |
|---|---|---|
| Link, or upgrade a corridor | 4 per hex of length | 50% |
| Move a building | Its build time | 50% |
| Build | Extractor 20, smelter 40, yard 30, processor 30, depot 40 | 100% |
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

- The trickle (D11) removes 0.1 Waste per second from every building that holds waste. A full smelter therefore runs at 20% speed, or 50% with one processor linked.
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

### TBD 1. What a claim may be paid from (D15, D22)

- **A. The EU bank only** (built, recommended). A depot is needed before the first claim. Goods in storage are never spent on land without the player sending them.
- **B. The bank first, then goods from storage.** The first claims need no depot. A claim can then take Metal that was meant for upgrades, though never the last 30 Scrap. One setting turns this on: `EXPANSION.storagePays`.

### TBD 2. What a new depot takes (D22)

- **A. Metal starts blocked** (built, recommended). Nothing valuable is lost by accident, but a new corridor from a smelter does nothing until the player allows Metal.
- **B. Everything starts allowed.** Works at once, but a corridor from a yard drains all its Metal unless the player blocks it.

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

JSON: `{ format, version, seed, state }`. Loading parses, migrates one version at a time, then validates. Saves from a newer build are refused. Version 2 is the first Phase 1 build. Version 3 adds deposits, technologies and purchase prices; a version 2 save gets deposits only under land it has not seen. Version 4 adds the job queue, bots, tools, expansion counts and corridor purchase prices; tasks that were already paid for are refunded and wait in the queue. Version 5 removes beacons, with a refund, and the beacon count. Version 6 adds the scouting range; scout jobs in older saves are dropped, which costs nothing. Version 7 adds the EU bank, which starts empty, and depot filters. A Phase 0 save keeps its clock and gets a new region from its seed.
