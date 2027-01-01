# Guardrails

These hold for all of v1. Changing one is Marcin's decision.

| # | Rule | Enforced by |
|---|---|---|
| 1 | No combat, raids, turrets or health bars. | Review |
| 2 | Goods on their way are only drawn, as Cargo Mites (D64), never simulated or saved. The sim holds no item on a corridor. Marcin ended this on 2027-01-01 for the new economy, where mites are real units (D71). It holds for corridors until those are replaced. | Review |
| 3 | No `Math.random()` or `Date.now()` in `packages/sim`. Seeded PRNG and explicit `dt` only. | `guardrails.test.ts`, `determinism.test.ts` |
| 4 | Gameplay is data-driven. No hardcoded `if/else` chains in tick logic. | Review |
| 5 | Two-List Rule: a feature is either in the current phase or in the Parking Lot in `PLAN.md`. Parked features get no code. | Review |
| 6 | An ambiguous design choice stops the work on it. Present two options, do not invent a mechanic. | `SPEC_V1.md` decisions |

## Technical boundaries

- `packages/sim` has no runtime dependencies and cannot see the DOM or Node (a compile error). Trigonometry and similar `Math` functions are also blocked, because their results may differ between browsers.
- Dependencies point one way: `sim` ← `render` ← `apps/web` → `ui`.
- Low-burn 2D: no 3D, heavy shaders or shadows. The map redraws only when something changed.
- Large bases stay responsive. The limits are in the PC vertical slice in `PLAN.md`.
- PC first: design for mouse, keyboard and a desktop screen. No compromise for phone screens.

## Monetization boundary (documentation only)

- Cosmetics first: skins, themes and bot chassis. They never change a stat or throughput, so the sim never reads them. The renderer's `Theme` is the hook.
- Offline catch-up is opt-in and capped, and it honors bottlenecks: it may only produce what the running factory could have produced.
- An extra bot slot only adds one more job at a time (D19). It is permanent, never rented or timed, and the limit is the same whether it was earned or bought.
- Job timers run on game ticks, never on a clock.
- Only the `FLEET` configuration exists. No store, billing or offline catch-up is implemented.
