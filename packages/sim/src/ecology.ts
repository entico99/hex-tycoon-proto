import { chunkOf, localIndex, placeOf } from './chunk.ts';
import { DIRECTIONS, type Axial } from './hex.ts';
import { mix32 } from './prng.ts';
import type { GameMap, SimState, Structure } from './state.ts';
import { structureDef } from './structures.ts';
import { VOID } from './terrain.ts';

/**
 * Ecology is a field, not cargo (D3, D8): one whole number per hex, in milli-points. The numbers
 * are placeholders for the balance pass.
 */
export const ECOLOGY = {
  /** 100 points. The lowest is 0. */
  max: 100_000,
  /** Where every hex starts, and where it slowly returns to. */
  neutral: 50_000,
  stepMs: 1000,
  /** Per step, a hex and its neighbour even out by one part in this many of their difference. */
  spreadPart: 100,
  /** Per step, one part in this many of the way back to neutral. */
  recoveryPart: 500,
  /** Per step, the share that the drift carries one hex on, in parts per thousand (D9). */
  driftPerMille: { min: 5, max: 15 },
  /** Waste absorption at 0 and at 100 points, as a percentage of its rate in neutral land (D26). */
  absorptionPercent: { worst: 50, best: 150 },
} as const;

/** Levels per chunk of the map, each list in localIndex order. */
export type EcologyField = readonly (readonly number[])[];

export const neutralEcology = ({ chunks, chunkSize }: GameMap): EcologyField =>
  chunks.map(() => Array<number>(chunkSize * chunkSize).fill(ECOLOGY.neutral));

/** Ecology of a hex in milli-points. Neutral outside the region. */
export function ecologyAt({ map, ecology }: Pick<SimState, 'map' | 'ecology'>, hex: Axial): number {
  const { cq, cr } = chunkOf(hex, map.chunkSize);
  const chunk = placeOf(map.chunks, cq, cr);
  return ecology[chunk ?? -1]?.[localIndex(hex, map.chunkSize)] ?? ECOLOGY.neutral;
}

/** A rate of absorption in land of this ecology. Never zero for a rate of 2 or more. */
export function absorptionAt(rate: number, level: number): number {
  const { max, absorptionPercent: { worst, best } } = ECOLOGY;
  return Math.floor((rate * (worst * max + (best - worst) * level)) / (100 * max));
}

export interface Drift {
  /** Index in DIRECTIONS. */
  readonly direction: number;
  readonly perMille: number;
}

/** The prevailing drift of a region. It follows from the seed and never changes (D9). */
export function driftOf(seed: number): Drift {
  const { min, max } = ECOLOGY.driftPerMille;
  const random = mix32(seed ^ 0x0d21f7ed);
  return { direction: random % 6, perMille: min + ((random >>> 8) % (max - min + 1)) };
}

const neutralLists = new WeakMap<readonly number[], boolean>();

/** Whether every level of a chunk is neutral. Lists never change, so each is looked through once. */
function isNeutral(levels: readonly number[]): boolean {
  let known = neutralLists.get(levels);
  if (known === undefined) neutralLists.set(levels, (known = levels.every((n) => n === ECOLOGY.neutral)));
  return known;
}

/**
 * One second of ecology. All hexes see the field from before, so their order gives no advantage.
 * Nothing happens where all is neutral, so only chunks that something disturbed are worked on, and
 * those around them. The time this takes follows from the base, not from the size of the region (D68).
 */
export function stepEcology(
  map: GameMap,
  field: EcologyField,
  structures: readonly Structure[],
  drift: Drift,
): EcologyField {
  const { max, neutral, spreadPart, recoveryPart } = ECOLOGY;
  const { chunkSize: size, chunks } = map;
  const effects = structures.flatMap(({ kind, hex, speed }) => {
    const effect = Math.trunc(((structureDef(kind).ecology ?? 0) * speed) / 1000);
    const { cq, cr } = chunkOf(hex, size);
    return effect === 0 ? [] : [{ effect, c: placeOf(chunks, cq, cr)!, i: localIndex(hex, size) }];
  });
  const disturbed = [...field.flatMap((levels, c) => (isNeutral(levels) ? [] : [c])), ...effects.map(({ c }) => c)];
  if (disturbed.length === 0) return field;
  // What leaves a chunk in one step gets no further than the chunks beside it.
  const active = new Set(disturbed.flatMap((c) => {
    const { cq, cr } = chunks[c]!;
    return [c, ...DIRECTIONS.flatMap((d) => placeOf(chunks, cq + d.q, cr + d.r) ?? [])];
  }));
  const next = field.map((levels, c) => (active.has(c) ? [...levels] : levels)) as number[][];

  for (const c of active) {
    const chunk = chunks[c]!;
    /** The chunk and index of the neighbour in a direction, or undefined off the map. */
    const toward = (i: number, direction: number): readonly [number, number] | undefined => {
      const d = DIRECTIONS[direction]!;
      const [q, r] = [(i % size) + d.q, Math.floor(i / size) + d.r];
      let to: readonly [number, number];
      if (q >= 0 && q < size && r >= 0 && r < size) to = [c, r * size + q];
      else {
        const hex = { q: chunk.cq * size + q, r: chunk.cr * size + r };
        const { cq, cr } = chunkOf(hex, size);
        const other = placeOf(chunks, cq, cr);
        // A chunk that is not active is neutral, and so is this one then: nothing passes between them.
        if (other === undefined || !active.has(other)) return undefined;
        to = [other, localIndex(hex, size)];
      }
      return chunks[to[0]]!.terrain[to[1]] === VOID ? undefined : to;
    };
    field[c]!.forEach((level, i) => {
      if (chunk.terrain[i] === VOID) return;
      // Three of the six directions reach every pair of neighbours once.
      for (const direction of [0, 1, 2]) {
        const to = toward(i, direction);
        if (!to) continue;
        const flow = Math.trunc((level - field[to[0]]![to[1]]!) / spreadPart);
        next[c]![i]! -= flow;
        next[to[0]]![to[1]]! += flow;
      }
      const away = level - neutral;
      if (away === 0) return;
      const carried = Math.trunc((away * drift.perMille) / 1000);
      const downwind = toward(i, drift.direction);
      next[c]![i]! -= carried;
      // At the edge of the region the drift carries it away.
      if (downwind) next[downwind[0]]![downwind[1]]! += carried;
      // Rounded away from zero, so land does not stop just short of neutral.
      next[c]![i]! -= Math.sign(away) * Math.ceil(Math.abs(away) / recoveryPart);
    });
  }

  for (const { effect, c, i } of effects) next[c]![i]! += effect;
  for (const c of active) {
    const levels = next[c]!.map((n) => Math.max(0, Math.min(max, n)));
    next[c] = isNeutral(levels) && isNeutral(field[c]!) ? field[c] as number[] : levels;
  }
  return next;
}

/** Runs the steps that fall between two points in game time, however the ticks are cut. */
export function runEcology(state: SimState, structures: readonly Structure[], dt: number, seed: number): EcologyField {
  const steps =
    Math.floor((state.elapsedMs + dt) / ECOLOGY.stepMs) - Math.floor(state.elapsedMs / ECOLOGY.stepMs);
  let { ecology } = state;
  for (let i = 0; i < steps; i++) ecology = stepEcology(state.map, ecology, structures, driftOf(seed));
  return ecology;
}
