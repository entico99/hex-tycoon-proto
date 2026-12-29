import { distance, type Axial } from './hex.ts';
import { entries, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { SimState } from './state.ts';
import { depositAt, ORIGIN, terrainAt } from './world.ts';

/**
 * What a claim costs (D15): a budget in Exploration Units (EU), which any mix of goods can fill.
 * Three layers multiply:
 *
 * 1. Distance from the start is the main ramp.
 * 2. Volume rises with every hex ever claimed. It keeps rising, but ever more slowly. Scouting
 *    does not count, so looking around is free.
 * 3. The land itself, terrain and deposit. A deposit can also be gated (D16).
 *
 * Nothing here demands a certain good or technology. Goods that took more work are worth more EU,
 * so far land is easier to pay for with better goods.
 */
export interface EuValue {
  readonly resource: ResourceId;
  /** EU of one whole unit. */
  readonly eu: number;
  /**
   * Whole units a claim always leaves in storage. Scrap needs this: without any, not even a
   * corridor could be built, and the game could get stuck for good.
   */
  readonly keep?: number;
  /** A claim that takes at least this share of the stock, in percent, is marked as heavy. */
  readonly heavyPercent?: number;
}

export interface ExpansionConfig {
  readonly values: readonly EuValue[];
  /** Hundredths of an EU: base + linear * x + quadratic * x * x, x being the distance past `from`. */
  readonly distance: {
    readonly from: number;
    readonly base: number;
    readonly linear: number;
    readonly quadratic: number;
  };
  /** Adds max * claims / (claims + half), in thousandths: half of `max` after `half` claims. */
  readonly volume: { readonly max: number; readonly half: number };
}

/** Placeholders for the balance pass. Later goods only need a line in `values`. */
export const EXPANSION: ExpansionConfig = {
  values: [
    { resource: 'scrap', eu: 1, keep: 30 }, // enough for any first building
    { resource: 'metal', eu: 5, heavyPercent: 50 },
  ],
  distance: { from: 2, base: 5000, linear: 250, quadratic: 45 },
  volume: { max: 3000, half: 200 },
};

/** Layer 1, in hundredths of an EU. */
export function distanceBudget(steps: number, { distance: curve } = EXPANSION): number {
  const x = Math.max(0, steps - curve.from);
  return curve.base + curve.linear * x + curve.quadratic * x * x;
}

/** Layer 2, in thousandths. */
export const volumeFactor = ({ expansion }: SimState, { volume } = EXPANSION): number =>
  1000 + Math.floor((volume.max * expansion.claims) / (expansion.claims + volume.half));

/** Layer 3, in percent. */
export const landFactor = ({ map }: SimState, hex: Axial): number =>
  ((terrainAt(map, hex)?.claimPercent ?? 100) * (depositAt(map, hex)?.claimPercent ?? 100)) / 100;

/** The budget of a claim in whole EU, rounded once at the end. */
export const claimEu = (state: SimState, hex: Axial, config = EXPANSION): number =>
  Math.round(
    (distanceBudget(distance(ORIGIN, hex), config) *
      volumeFactor(state, config) * landFactor(state, hex)) / 10_000_000,
  );

/** How goods fill a budget. */
export interface Settlement {
  /** Whole units of each good. If `short` is above zero, this is all that can be spared. */
  readonly pays: Amounts;
  /** EU still missing. */
  readonly short: number;
}

const spare = (micro: number, { keep = 0 }: EuValue): number =>
  Math.max(0, Math.floor(micro / UNIT) - keep);

/**
 * Fills a budget from micro-units held. The most valuable goods go first and cheaper ones fill the
 * rest. If the last bit does not fit exactly, one more unit is taken, of the least value possible.
 */
export function settle(eu: number, held: Amounts, { values } = EXPANSION): Settlement {
  const goods = [...values]
    .sort((a, b) => b.eu - a.eu)
    .map((v) => ({ ...v, units: spare(held[v.resource] ?? 0, v) }));
  const pays: Partial<Record<ResourceId, number>> = {};
  let left = eu;
  for (const { resource, eu: each, units } of goods) {
    const count = Math.min(units, Math.floor(left / each));
    if (count > 0) pays[resource] = count;
    left -= count * each;
  }
  if (left > 0) {
    const last = [...goods].reverse().find(({ resource, units }) => units > (pays[resource] ?? 0));
    if (last) {
      pays[last.resource] = (pays[last.resource] ?? 0) + 1;
      left = 0;
    }
  }
  return { pays, short: left };
}

/** EU that whole units of goods are worth. */
export const euOf = (units: Amounts, { values } = EXPANSION): number =>
  values.reduce((sum, { resource, eu }) => sum + (units[resource] ?? 0) * eu, 0);

/** How a claim sits with the stock: easy, a heavy drain on one good, or not affordable. */
export type Strain = 'easy' | 'heavy' | 'short';

export function strainOf({ pays, short }: Settlement, held: Amounts, { values } = EXPANSION): Strain {
  if (short > 0) return 'short';
  const heavy = entries(pays).some(([id, units]) => {
    const limit = values.find((v) => v.resource === id)?.heavyPercent;
    return limit !== undefined && units * UNIT * 100 >= (held[id] ?? 0) * limit;
  });
  return heavy ? 'heavy' : 'easy';
}
