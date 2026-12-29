import { rngForTick } from './prng.ts';
import type { SimState } from './state.ts';

/** Fixed step used by the app loop. 10 Hz is a placeholder, see docs/SPEC_V1.md. */
export const FIXED_STEP_MS = 100;

/**
 * Advances the simulation by one step. Pure: the same (state, dt, seed) always gives
 * the same result, and the input is never changed.
 *
 * Phase 0 stub: it moves the clock and the determinism probe. No gameplay.
 *
 * @param dt Step length in whole milliseconds.
 * @param seed World seed, an unsigned 32-bit integer. It stays the same for the whole game.
 */
export function tick(state: SimState, dt: number, seed: number): SimState {
  if (!Number.isSafeInteger(dt) || dt <= 0) {
    throw new RangeError(`dt must be a positive whole number of milliseconds, got ${dt}`);
  }
  const rng = rngForTick(seed, state.tick);
  return {
    ...state,
    tick: state.tick + 1,
    elapsedMs: state.elapsedMs + dt,
    probe: (Math.imul(state.probe, 31) + rng.nextUint32() + dt) >>> 0,
  };
}
