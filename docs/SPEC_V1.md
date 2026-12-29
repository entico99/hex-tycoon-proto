# Spec v1 (draft)

Working codename only. Anything marked **TBD** must not be implemented.

## Fixed

- Grounded, near-present post-apocalyptic salvage. No combat.
- Runs in the browser, as an installable PWA, and on phones and tablets through Capacitor.
- Low-burn 2D.
- Five channels: Solids, Liquids/Gases, Power, Waste, Ecology. The first four are transported; Ecology is a field on the map (D3).
- Builder: a non-human, six-legged salvage and construction bot, inspired by Rocky from *Project Hail Mary*. Its legs align with the six hex edges.

## Decided

Marcin decided D1 to D10 on 2026-12-29. None of it is built yet; the scope of Phase 1 comes separately.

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
- The environment also absorbs a trickle of waste. What the trickle depends on is open (D11).
- Both must stay too slow to replace real recycling. The rates are data.

## Open decisions

### D11. What environmental absorption depends on: TBD

This blocks only the absorption trickle.

- **A. Constant trickle.** Waste held by a building shrinks at the same slow rate everywhere, with no effect on ecology. It always works, so no base can lock up.
- **B. Tied to ecology.** Healthy hexes absorb faster, and absorbing lowers their ecology value. Ecology gains a use, but absorption can fall to zero on damaged land.

Recommendation: A for v1, because a fallback should work everywhere. B can be added once ecology exists.

## Technical defaults (easy to change, no decision needed now)

| Choice | Value | Where |
|---|---|---|
| Hex orientation | Pointy-top, so bot legs point left, right and along the diagonals | `render/src/layout.ts` |
| Chunk size | 8 x 8 hexes, placeholder | `sim/src/state.ts` |
| Tick rate | 10 per second, placeholder | `sim/src/tick.ts` |
| Renderer | Canvas 2D, no PixiJS yet; enough for placeholder shapes and adds no dependency | `render/src/renderer.ts` |

## Save format

JSON: `{ format, version, seed, state }`. Loading parses, migrates one version at a time, then validates. Saves from a newer build are refused.
