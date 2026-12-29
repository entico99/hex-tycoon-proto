/** A source of deterministic randomness. The only randomness allowed in the sim. */
export interface Rng {
  /** Next unsigned 32-bit integer. */
  nextUint32(): number;
  /** Next float in [0, 1). */
  nextFloat(): number;
}

/** Scrambles a 32-bit integer (murmur3 finalizer). */
export function mix32(value: number): number {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Mulberry32. Integer-only, so results match on every JS engine. */
export function createRng(seed: number): Rng {
  let a = seed | 0;
  const nextUint32 = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  return { nextUint32, nextFloat: () => nextUint32() / 0x1_0000_0000 };
}

/**
 * Randomness for one tick, derived from (seed, tick number) alone.
 * No generator state has to be saved, and a loaded game continues identically.
 */
export const rngForTick = (seed: number, tick: number): Rng =>
  createRng(mix32(seed) ^ mix32(tick + 0x9e3779b9));
