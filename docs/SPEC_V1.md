# Spec v1 (draft)

Working codename only. Anything marked **TBD** must not be implemented.

## Fixed

- Grounded, near-present post-apocalyptic salvage. No combat.
- Runs in the browser, as an installable PWA, and on phones and tablets through Capacitor.
- Low-burn 2D.
- Five channels: Solids, Liquids/Gases, Power, Waste, Ecology. The first four are transported; Ecology is a field on the map (D3).
- Builder: a non-human, six-legged salvage and construction bot, inspired by Rocky from *Project Hail Mary*. Its legs align with the six hex edges.

## Decided

Marcin decided D1 to D4 on 2026-12-29. None of it is built yet; the scope of Phase 1 comes separately.

### D1. Routing: nodes linked by corridors

- The player places nodes and links them with corridors. Each corridor has a capacity. There is no hex-by-hex conduit laying.
- Corridors have upgrade tiers, for example haul, then belt, then trunk. Tiers are data.
- Flows can merge and split. A corridor joins exactly two nodes, so merging and splitting happen at nodes. How a split is shared out is open (D6).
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
- Whether the value is stored per hex or per chunk is open (D8), and so is how drift behaves (D9).
- Why: it is a condition of a place, and it keeps the other four channels clean.

### D4. Map: a finite region

- v1 plays on one fixed region, chosen at the start. No new chunks open during play.
- The size is data. The current 3 x 3 chunks is a placeholder.
- Why: bounded saves, and predictable memory and frame rate on phones. It also leaves a clean hook for "Regional Charter" runs on a new seed, which are in the Parking Lot.

## Open decisions

These follow from D1 to D4. Routing work needs D5 to D7, waste work needs D10, and ecology work needs D8 and D9.

### D5. Corridor cargo: TBD

- **A. One channel per corridor.** Each corridor carries Solids, Liquids/Gases, Power or Waste, and each channel has its own tiers. Easy to read; more corridors on the map.
- **B. Mixed corridors.** One corridor carries several channels that share its capacity. Fewer corridors; channels can crowd each other out, and the cause is harder to see.

Recommendation: A, because a bottleneck then has one visible cause, and "belt" makes no sense for power.

### D6. Splitting flow at a node: TBD

- **A. Even split.** Outgoing corridors share the flow equally, and a share that one cannot take goes to the others. Nothing to configure.
- **B. Player priority.** The player ranks outgoing corridors. Higher ranks fill first, and equal ranks split evenly. One more control on each node.

Recommendation: B, because it adds the optimization depth D1 asks for, and it acts like A until the player changes a rank.

### D7. Distance: TBD

- **A. Flow rate only.** A corridor moves up to its capacity per second, with no travel delay. Length affects only the build cost.
- **B. Travel time.** Cargo also takes time to arrive, depending on length and tier. More realistic; cargo in transit must be simulated and saved.

Recommendation: A, because it is cheaper on phones and simpler for offline catch-up.

### D8. Ecology resolution: TBD

- **A. Per hex.** Every hex has its own value. Placement matters precisely; more values to update and save.
- **B. Per chunk.** Each chunk has one value. Very cheap; effects are coarse and jump at chunk borders.

Recommendation: A, because the finite map (D4) bounds the cost, and the field can update less often than every tick.

### D9. Prevailing drift: TBD

- **A. Fixed.** Each region has one drift direction and strength, set by its seed. The player can plan around it.
- **B. Changing.** Drift shifts over time on a seeded schedule. More variety; a good layout can turn bad while the player is away.

Recommendation: A, because it is predictable and safe for offline catch-up.

### D10. Avoiding a waste deadlock: TBD

A stall (D2) can lock itself: the power plant stalls on waste, and the waste processor has no power to clear it. D2 is only recoverable if something always works.

- **A. Basic waste processor.** One slow processor is free to build and needs no power or other input.
- **B. Bot clears by hand.** The player can always send the builder bot to remove waste slowly. No special building; bot jobs must exist first.

Recommendation: A, because it needs no bot jobs and keeps working while the player is away.

## Technical defaults (easy to change, no decision needed now)

| Choice | Value | Where |
|---|---|---|
| Hex orientation | Pointy-top, so bot legs point left, right and along the diagonals | `render/src/layout.ts` |
| Chunk size | 8 x 8 hexes, placeholder | `sim/src/state.ts` |
| Tick rate | 10 per second, placeholder | `sim/src/tick.ts` |
| Renderer | Canvas 2D, no PixiJS yet; enough for placeholder shapes and adds no dependency | `render/src/renderer.ts` |

## Save format

JSON: `{ format, version, seed, state }`. Loading parses, migrates one version at a time, then validates. Saves from a newer build are refused.
