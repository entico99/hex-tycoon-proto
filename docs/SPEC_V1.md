# Spec v1 (draft)

Working codename only. Anything marked **TBD** waits for Marcin. Where the current prompt needed an answer to be built at all, the TBD says which option is in place until then.

## Fixed

- Grounded, near-present post-apocalyptic salvage. No combat.
- Runs in the browser, as an installable PWA, and on phones and tablets through Capacitor.
- Low-burn 2D.
- Five channels: Solids, Liquids/Gases, Power, Waste, Ecology. The first four are transported; Ecology is a field on the map (D3).
- Builder: a non-human, six-legged salvage and construction bot, inspired by Rocky from *Project Hail Mary*. Its legs align with the six hex edges.

## Decided

Marcin decided D1 to D19 on 2026-12-29. D1, D2, D4 to D7 and D10 to D18 are built; D19 is configuration only. Two details are still open, see "Open decisions". Ecology (D3, D8, D9) comes later.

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

### D12. Claim Beacon: extends reach, takes no room

- A hex can be claimed if it is explored, touches the player's land and is within range of a beacon. Claiming costs Metal and bot time.
- A beacon needs no upkeep or link of its own: the network of claimed land absorbs it.
- A beacon is built on the player's land. When it is finished, the fog clears as far as it reaches.
- A beacon shares its hex with one building, so it never blocks a building site.
- Why: one beacon opens a whole area, instead of one beacon for every hex.

### D13. Basic Waste Processor: in Phase 1

- It is the fifth Phase 1 structure, with a placeholder shape. Waste reaches it through its own corridor (D5).
- It only removes waste. Recycling waste into something useful, and any effect on ecology, wait for Phase 2.

### D14. Removing a building that holds waste: blocked

- A building can only be removed once its waste is gone. The panel shows how much is left and about how long it will take.
- The player can unlink incoming corridors from the same panel, so that no new waste is made.
- Moving a building follows the same rule. The move cannot be ordered while the building holds waste.
- A building that is ordered to move stops working and takes no more deliveries, so it cannot fill up with waste again. A move that is only planned changes nothing.
- A moved building keeps its goods and its corridors. The player pays only what longer corridors or dearer land add.
- Removing and unlinking are instant and need no bot, so a stuck factory can always be freed.
- A misplaced building can be undone for a full refund as long as it has made or received no waste.
- Why: waste stays a real constraint, and rebuilding does not dodge the stall (D2).

### D15. Expansion cost: volume and complexity are separate

The cost of a claim, or of a beacon, is worked out for each hex from three layers. There are no price tiers: every layer changes smoothly.

| Layer | Decides | Effect |
|---|---|---|
| 1. Distance from the start | **Complexity**, and the main ramp | Which materials and technologies are needed, and how fast amounts rise |
| 2. Hexes claimed and beacons built (D17) | **Volume only** | A small multiplier with a cap. It never adds a material or a technology |
| 3. Land and deposit | Volume, and a gate | A multiplier per terrain and deposit. A deposit can also need a technology (D16) |

- Amount of each material = distance curve x volume factor x land factor, rounded once to whole units.
- Each material has its own curve and its own starting distance. A later material starts at zero and phases in.
- Near land needs basic materials and no technology. Outer land will need research, manufactured products and long production or delivery goals. Never a wall-clock timer.
- The volume factor stays small and capped.
- Prices cannot be lowered by dismantling. See D17.
- A removed structure returns what was paid for it, not today's price.
- Everything is data: `EXPANSION` in `expansion.ts`, `claimPercent` in `terrain.ts` and `deposits.ts`.
- **Stub until Phase 3:** the distance technology gate is in the data but not enforced, because nothing can unlock a technology yet. Metal is the only material.

### D16. Deposits and "Unreadable Signal"

- Every deposit is placed when the region is made, from the seed alone, and saved with the map.
- Seen without its technology, a deposit hex shows only "Unreadable Signal". The game never says what it is or what would read it. It has no price and cannot be claimed.
- After the technology is unlocked, the bot can study the signal. This is a job (D18), and the slowest one. When it is done the hex becomes readable. The deposit is the one that was always there.
- Rules that keep a region readable: no deposit within 4 hexes of the start, at most 10% of the hexes at any distance, and never two side by side. Gated land can therefore never wall off other land.
- Uranium, read with Electricity, is the first deposit. No building uses it yet.

### D17. Scouting is free: volume counts claims and beacons

- Exploring never changes a price.
- The volume factor grows with the number of hexes claimed and beacons built since the start. The save stores both counts (`expansion`). They go up when the job is done and never go down, so removing and rebuilding a beacon does not make anything cheaper.
- What is counted is one setting: `EXPANSION.volume.counter`. The other choice, explored hexes, is still there because the decision has a **TBD** below.

### D18. Bot jobs: a queue with timers

- Scouting, studying a signal, claiming, building, moving, linking, upgrading and improving tools are jobs. The bot walks to the place, then works for a number of ticks.
- A job tick is 0.1 seconds of game time. Jobs run only on the game's own ticks, so they are deterministic and never use a clock.
- Ticks = base ticks x job type x tools, rounded up, at least 1.
- Rearranging is cheap and pushing outward is not: see the job table below.
- Better tools speed up all work and walking. Each tier costs materials, and the last one also needs a technology.
- The queue has no limit. Jobs can be ordered at once or staged as a plan, shown as ghosts on the map. A plan does nothing until it is started, and can build on itself: a planned corridor can join two planned buildings.
- "Copy this block" repeats a building, its neighbours and the corridors between them somewhere else, as a plan.
- The bot takes the first job that can start. A job that waits for land or materials is passed over and never holds up the others.
- A job is paid when the bot starts it. **TBD** below. Cancelling a started job refunds it in full.
- A job that can no longer happen is dropped and refunded.

### D19. More bots: one more job at a time, nothing else

- A game has one bot. Rules for more are configuration only (`FLEET` in `fleet.ts`): nothing in the game adds a bot yet.
- An extra bot only works on one more job at the same time. Production, corridors, tools and prices never depend on the number of bots.
- An extra slot is permanent, never rented or timed. The limit is the same whether a slot was earned or bought, and the save does not record which it was.
- Skins and other cosmetics never change the sim. Store and billing are in the Parking Lot.

## Phase 1 rules and numbers

All numbers are placeholders for balancing. They live in `structures.ts`, `corridors.ts`, `fleet.ts`, `expansion.ts`, `terrain.ts` and `deposits.ts` in `packages/sim/src`.

| Structure | Cost | Does |
|---|---|---|
| Salvage Extractor | Free | 2 Scrap per second, on Scrap Fields only |
| Basic Smelter | 30 Scrap | 2 Scrap into 1 Metal and 0.5 Waste per second |
| Storage Yard | 20 Scrap | Holds 200 of each; what it holds pays for everything |
| Basic Waste Processor | Free | Removes 0.05 Waste per second |
| Claim Beacon | From 20 Metal, see D15 | Lets hexes up to 3 away be claimed |

| Corridor tier | Per second | Cost per hex of length |
|---|---|---|
| Haul | 1.5 | 1 Scrap |
| Belt | 4 | 1 Metal |
| Trunk | 10 | 3 Metal |

| Job | Base ticks | Job type |
|---|---|---|
| Link, or upgrade a corridor | 4 per hex of length | 50% |
| Move a building | Its build time | 50% |
| Build | Extractor 20, smelter 40, yard 30, processor 30, beacon 50 | 100% |
| Scout | 5 | 100% |
| Improve tools | 30 | 100% |
| Claim | 20 | 150% |
| Study a signal | 40 | 200% |

| Tools | Ticks | Cost |
|---|---|---|
| Salvaged | 100% | Start with these |
| Reforged | 50% | 40 Metal |
| Powered | 10%, so 10 ticks become 1 | 120 Metal, and Electricity |

- Walking one hex takes 4 ticks on Ash Flat, 6 on Scrap Field and 9 on Basalt Rock. Tools shorten this too.

- The trickle (D11) removes 0.1 Waste per second from every building that holds waste. A full smelter therefore runs at 20% speed, or 50% with one processor linked.
- Terrain sets the walking time and scales the claim price: Ash Flat 100%, Scrap Field 150%, Basalt Rock 80%.
- Distance curve, where x is the distance beyond 2: a claim is 10 + 0.5x + 0.09x² Metal, and a beacon is 20 + x + 0.1x² Metal.
- Volume factor: +1% for each hex claimed and each beacon built, up to +25%.
- A Uranium deposit doubles the price of its hex. It covers up to 4% of the region.
- Every region starts the same way: 7 claimed hexes, a beacon, a yard with 60 Scrap, and at least two Scrap Fields.
- The bot walks a shortest path, and the seeded generator picks between equal ones.
- Removing a structure or corridor, or cancelling a job, refunds everything that was paid (D14 can delay a removal). Extractors are free too. Together these mean that a player cannot run out of moves.

## Open decisions

New ones go here, marked TBD, with two options and a recommendation.

### TBD 1. What drives the volume layer of the expansion cost (D15, D17)

The prompt of 13:14 asks for claimed hexes in one line and for explored tiles in another.

- **A. Hexes claimed and beacons built** (built, recommended). Scouting is completely free. Prices rise only when the player expands.
- **B. Explored hexes, with the same small cap.** Prices follow how much of the region is known, so scouting has a small price.

### TBD 2. When a job is paid (D18)

- **A. When the bot starts it** (built, recommended). A whole base can be planned and queued before the materials exist, and jobs start as materials arrive. Two waiting jobs can want the same Metal.
- **B. When it is ordered.** Materials are reserved at once, so an order always goes through. Orders are limited to what storage holds, and plans have to wait.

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

JSON: `{ format, version, seed, state }`. Loading parses, migrates one version at a time, then validates. Saves from a newer build are refused. Version 2 is the first Phase 1 build. Version 3 adds deposits, technologies and purchase prices; a version 2 save gets deposits only under land it has not seen. Version 4 adds the job queue, bots, tools, expansion counts and corridor purchase prices; tasks that were already paid for are refunded and wait in the queue. A Phase 0 save keeps its clock and gets a new region from its seed.
