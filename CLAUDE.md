# Hex Tycoon (working codename)

Post-apocalyptic hex-grid tycoon and logistics game. Currently **Phase 0: skeleton and guardrails only**.

Read `docs/GUARDRAILS.md` before writing code. `docs/PLAN.md` holds phases and the Parking Lot. `docs/SPEC_V1.md` holds the design and its open decisions (TBD).

## Commands (from the repo root)

- `npm install`: install everything
- `npm run dev`: web app with hot reload
- `npm test`: all tests; `npm run test:sim`: sim only, includes the 10,000-tick test
- `npm run typecheck`: strict TypeScript in every package
- `npm run build`, then `npm run preview`: production PWA
- `npm run check`: type check, tests and build

## Structure

- `packages/sim`: pure deterministic engine. No dependencies, DOM, Node APIs, clock or `Math.random`. The compiler and `test/guardrails.test.ts` enforce this.
- `packages/render`: Canvas 2D map, camera and input. Reads sim state, never changes it.
- `packages/ui`: HUD shell in plain DOM. Knows nothing about sim or render.
- `apps/web`: wires the packages together; owns the clock, storage and PWA.
- `apps/mobile`: Capacitor wrapper around `apps/web/dist`.

Packages are consumed as TypeScript source, so there is no per-package build step. Relative imports include the `.ts` extension.

## Rules for changes

- `tick(state, dt, seed)` is pure. `dt` is whole milliseconds. Randomness comes only from `rngForTick`.
- Sim state is plain JSON. If its shape changes, raise `SAVE_VERSION`, add a migration and test it with an old save.
- If the recorded value in `determinism.test.ts` changes, sim behaviour changed. Update it only on purpose.
- Gameplay content is data (see `CHANNELS`), not `if` chains on ids.
- Do not resolve a TBD yourself. Give Marcin two options worded to paste to Gemini, and wait for the answer.
- Anything outside the current phase goes in the Parking Lot in `docs/PLAN.md`, not into code.
