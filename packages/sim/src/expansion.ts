import { EU_VALUES, type EuValue } from './eu.ts';
import { distance, type Axial } from './hex.ts';
import { funds } from './economy.ts';
import { entries, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { SimState } from './state.ts';
import { depositAt, ORIGIN, START, terrainAt } from './world.ts';

/**
 * What a claim costs (D15): a budget in Exploration Units (EU), paid from the bank that depots fill (D22).
 * Three layers multiply:
 *
 * 1. Distance from the first land is the main ramp. It is steep, so that a small base settles about 4
 *    hexes beyond it, and better goods and research carry it further (D51).
 * 2. Volume rises with every hex ever claimed. It keeps rising, but ever more slowly. Scouting
 *    does not count, so looking around is free.
 * 3. The land itself, terrain and deposit. A deposit can also be gated (D16).
 *
 * Nothing here demands a certain good or technology. Goods that took more work are worth more EU,
 * so far land is easier to pay for with better goods.
 */
export interface ExpansionConfig {
  readonly values: readonly EuValue[];
  /**
   * Whether goods in storage cover what the bank cannot. Off: claims only draw on the bank.
   * Open decision, see TBD 1 in docs/SPEC_V1.md.
   */
  readonly storagePays: boolean;
  /** A claim that takes at least this share of the bank, in percent, is marked as heavy. */
  readonly heavyPercent: number;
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

/** Placeholders for the balance pass. */
export const EXPANSION: ExpansionConfig = {
  values: EU_VALUES,
  storagePays: false,
  heavyPercent: 50,
  // The first ring around the first land costs the base price, however large that land is (D69).
  distance: { from: START.side, base: 5000, linear: 0, quadratic: 8600 },
  volume: { max: 3000, half: 200 },
};

/** Layer 1, in hundredths of an EU. */
export function distanceBudget(steps: number, { distance: curve } = EXPANSION): number {
  const x = Math.max(0, steps - curve.from);
  return curve.base + curve.linear * x + curve.quadratic * x * x;
}

/** Layer 2, in thousandths. */
export const volumeFactor = ({ expansion }: Pick<SimState, 'expansion'>, { volume } = EXPANSION): number =>
  1000 + Math.floor((volume.max * expansion.claims) / (expansion.claims + volume.half));

/** Layer 3, in percent. */
export const landFactor = ({ map }: SimState, hex: Axial): number =>
  ((terrainAt(map, hex)?.claimPercent ?? 100) * (depositAt(map, hex)?.claimPercent ?? 100)) / 100;

/**
 * The budget of a claim in whole EU, rounded once at the end. Claims that are `ordered` and paid,
 * but not done, count towards the volume, so ordering many at once is no cheaper than one by one.
 */
export function claimEu(state: SimState, hex: Axial, ordered = 0, config = EXPANSION): number {
  const expansion = { ...state.expansion, claims: state.expansion.claims + ordered };
  return Math.round(
    (distanceBudget(distance(ORIGIN, hex), config) *
      volumeFactor({ expansion }, config) * landFactor(state, hex)) / 10_000_000,
  );
}

/** How a budget is filled: from the bank first, then with goods if they may be used. */
export interface Settlement {
  /** Whole EU from the bank. */
  readonly fromBank: number;
  /** Whole units of each good. If `short` is above zero, bank and goods give all they can. */
  readonly pays: Amounts;
  /** EU still missing. */
  readonly short: number;
}

/** What a claim may be paid from. */
export interface Purse {
  /** Micro-EU. */
  readonly bank: number;
  /** Micro-units of goods. */
  readonly held: Amounts;
}

export const purseOf = (state: SimState, { storagePays } = EXPANSION): Purse => ({
  bank: state.expansion.bankedEu, held: storagePays ? funds(state) : {},
});

const spare = (micro: number, { keep = 0 }: EuValue): number =>
  Math.max(0, Math.floor(micro / UNIT) - keep);

/**
 * Fills a budget from the bank, in micro-EU, and then from micro-units held. The most valuable
 * goods go first and cheaper ones fill the rest. If the last bit does not fit exactly, one more unit is taken, of the least value possible.
 */
export function settle(
  eu: number,
  { bank, held }: Purse,
  { values } = EXPANSION,
): Settlement {
  const fromBank = Math.min(eu, Math.floor(bank / UNIT));
  const goods = [...values]
    .sort((a, b) => b.eu - a.eu)
    .map((v) => ({ ...v, units: spare(held[v.resource] ?? 0, v) }));
  const pays: Partial<Record<ResourceId, number>> = {};
  let left = eu - fromBank;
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
  return { fromBank, pays, short: left };
}

/** EU that whole units of goods are worth. */
export const euOf = (units: Amounts, { values } = EXPANSION): number =>
  values.reduce((sum, { resource, eu }) => sum + (units[resource] ?? 0) * eu, 0);

/** How a claim sits with the bank and stock: easy, a heavy drain, or not affordable. */
export type Strain = 'easy' | 'heavy' | 'short';

export function strainOf(
  { fromBank, pays, short }: Settlement,
  { bank, held }: Purse,
  { values, heavyPercent } = EXPANSION,
): Strain {
  if (short > 0) return 'short';
  if (fromBank * UNIT * 100 >= bank * heavyPercent && fromBank > 0) return 'heavy';
  const heavy = entries(pays).some(([id, units]) => {
    const limit = values.find((v) => v.resource === id)?.heavyPercent;
    return limit !== undefined && units * UNIT * 100 >= (held[id] ?? 0) * limit;
  });
  return heavy ? 'heavy' : 'easy';
}
