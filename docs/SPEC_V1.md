# Spec v1 (draft)

Working codename only. Anything marked **TBD** must not be implemented.

## Fixed

- Grounded, near-present post-apocalyptic salvage. No combat.
- Runs in the browser, as an installable PWA, and on phones and tablets through Capacitor.
- Low-burn 2D.
- Five channels: Solids, Liquids/Gases, Power, Waste, Ecology.
- Builder: a non-human, six-legged salvage and construction bot, inspired by Rocky from *Project Hail Mary*. Its legs align with the six hex edges.

## Open decisions

### D1. Routing: how do channels travel between buildings? TBD

- **A. Edge-to-edge conduits.** The player lays conduits hex by hex, and each piece connects chosen edges of its hex. Layout is the puzzle. More taps on mobile, and more state per hex.
- **B. Nodes and corridors.** The player places hubs and links them with a corridor that has a capacity. Fewer taps and a cheaper simulation. Less spatial puzzle.

Recommendation: B, because it suits touch and never needs per-item sprites.

### D2. Waste: what happens when waste has nowhere to go? TBD

- **A. Stall.** The producing building stops until waste is cleared. Easy to read, and safe for offline catch-up.
- **B. Leak.** The building keeps running and waste spreads to nearby hexes, where it does harm. More drama and a link to Ecology, but it needs damage and cleanup rules.

Recommendation: A, because it is a plain bottleneck and cannot ruin a base while the player is away.

### D3. Ecology: is it carried or is it a place? TBD

- **A. Hex field.** Ecology is a value on each hex or chunk that buildings raise or lower. It is never routed.
- **B. Transported channel.** Ecology is a resource, such as biomass or clean soil, that moves like the other four.

Recommendation: A, because it gives location a meaning that the other channels do not.

### D4. Map extent: TBD

- **A. Finite map.** A fixed region chosen at the start. Bounded saves and predictable speed on phones.
- **B. Expanding map.** New chunks open as the player explores. Longer play, but saves and simulation cost grow.

Recommendation: A for v1. The chunk code supports both.

## Technical defaults (easy to change, no decision needed now)

| Choice | Value | Where |
|---|---|---|
| Hex orientation | Pointy-top, so bot legs point left, right and along the diagonals | `render/src/layout.ts` |
| Chunk size | 8 x 8 hexes, placeholder | `sim/src/state.ts` |
| Tick rate | 10 per second, placeholder | `sim/src/tick.ts` |
| Renderer | Canvas 2D, no PixiJS yet; enough for placeholder shapes and adds no dependency | `render/src/renderer.ts` |

## Save format

JSON: `{ format, version, seed, state }`. Loading parses, migrates one version at a time, then validates. Saves from a newer build are refused.
