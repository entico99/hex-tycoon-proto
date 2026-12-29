import type { ChannelId } from './channels.ts';
import { distance, type Axial } from './hex.ts';
import { RESOURCES, resourceDef, scaleAmounts, type Amounts, type ResourceId } from './resources.ts';
import { structureDef, type StructureKind } from './structures.ts';

export interface CorridorTier {
  readonly id: string;
  readonly label: string;
  /** Milli-units per second. */
  readonly capacity: number;
  /** Whole units per hex of length. An upgrade pays the cost of the new tier. */
  readonly costPerHex: Amounts;
}

/** In upgrade order. A corridor stores its index. Numbers are placeholders. */
export const CORRIDOR_TIERS: readonly CorridorTier[] = [
  { id: 'haul', label: 'Haul', capacity: 1500, costPerHex: { scrap: 1 } },
  { id: 'belt', label: 'Belt', capacity: 4000, costPerHex: { metal: 1 } },
  { id: 'trunk', label: 'Trunk', capacity: 10_000, costPerHex: { metal: 3 } },
];

/** Whole units to give a corridor between two hexes this tier. */
export const corridorCost = (from: Axial, to: Axial, tier: number): Amounts =>
  scaleAmounts(CORRIDOR_TIERS[tier]!.costPerHex, distance(from, to));

/** Resources of one channel that `from` offers and `to` accepts. */
export function sharedResources(
  from: StructureKind,
  to: StructureKind,
  channel?: ChannelId,
): ResourceId[] {
  const offered = structureDef(from).slots.filter((s) => s.offers).map((s) => s.resource);
  const accepted = structureDef(to).slots.filter((s) => s.accepts).map((s) => s.resource);
  return RESOURCES.map((r) => r.id).filter(
    (id) =>
      offered.includes(id) &&
      accepted.includes(id) &&
      (channel === undefined || resourceDef(id).channel === channel),
  );
}
