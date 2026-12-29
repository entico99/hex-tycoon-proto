import { runBots } from './bot.ts';
import { convertDeliveries } from './depot.ts';
import { runCorridors } from './flow.ts';
import { rngForTick } from './prng.ts';
import { packedStructures } from './jobs.ts';
import { runStructure } from './production.ts';
import type { SimState } from './state.ts';

/** Fixed step used by the app loop. 10 Hz is a placeholder, see docs/SPEC_V1.md. */
export const FIXED_STEP_MS = 100;

/**
 * Advances the simulation by one step. Pure: the same (state, dt, seed) always gives
 * the same result, and the input is never changed.
 *
 * Order: bots, then production, then corridors, then depots.
 *
 * @param dt Step length in whole milliseconds.
 * @param seed World seed, an unsigned 32-bit integer. It stays the same for the whole game.
 */
export function tick(state: SimState, dt: number, seed: number): SimState {
  if (!Number.isSafeInteger(dt) || dt <= 0) {
    throw new RangeError(`dt must be a positive whole number of milliseconds, got ${dt}`);
  }
  const afterBots = runBots(state, dt, rngForTick(seed, state.tick));
  const packed = packedStructures(afterBots);
  const produced = afterBots.structures.map((s) => runStructure(s, dt, packed.has(s.id)));
  const moved = runCorridors(produced, afterBots.corridors, dt, packed);
  const { structures, eu } = convertDeliveries(moved.structures);
  const { expansion } = afterBots;
  return {
    ...afterBots,
    tick: state.tick + 1,
    elapsedMs: state.elapsedMs + dt,
    structures,
    corridors: moved.corridors,
    expansion: eu > 0 ? { ...expansion, bankedEu: expansion.bankedEu + eu } : expansion,
  };
}
