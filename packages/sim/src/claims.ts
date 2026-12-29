import type { Axial } from './hex.ts';
import { entries, type Amounts, type ResourceId } from './resources.ts';
import type { GameMap } from './state.ts';
import { countHexes, START_SEEN, terrainAt } from './world.ts';

export interface ClaimPricing {
  /** Whole units, before terrain and growth. */
  readonly base: Amounts;
  /** Which hexes push the price up. */
  readonly counts: 'seen' | 'claimed';
  /** This many are free: the opening of every region. */
  readonly free: number;
  /** Added to the price for each further hex, in percent of the base. */
  readonly growthPercent: number;
  /** The growth stops here. 400 means four times the opening price. */
  readonly maxPercent: number;
}

/** D15. Placeholders: the curve is tuned in the balance pass. */
export const CLAIM_PRICING: ClaimPricing = {
  base: { metal: 10 },
  counts: 'seen',
  free: START_SEEN,
  growthPercent: 2,
  maxPercent: 400,
};

/** Growth of the claim price so far, in percent of the opening price. */
export function claimGrowth(map: GameMap, pricing: ClaimPricing = CLAIM_PRICING): number {
  const extra = Math.max(0, countHexes(map, pricing.counts) - pricing.free);
  return Math.min(pricing.maxPercent, 100 + extra * pricing.growthPercent);
}

/** Whole units to claim a hex now: base x terrain x growth, rounded up. */
export function claimCost(
  map: GameMap,
  hex: Axial,
  pricing: ClaimPricing = CLAIM_PRICING,
): Amounts {
  const percent = (terrainAt(map, hex)?.claimPercent ?? 100) * claimGrowth(map, pricing);
  const cost: Partial<Record<ResourceId, number>> = {};
  for (const [id, amount] of entries(pricing.base)) cost[id] = Math.ceil((amount * percent) / 10_000);
  return cost;
}
