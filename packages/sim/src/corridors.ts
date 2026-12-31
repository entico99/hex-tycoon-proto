import type { ChannelId } from './channels.ts';
import { RESOURCES, resourceDef, type ResourceId } from './resources.ts';
import { structureDef, type StructureKind } from './structures.ts';
import type { TechId } from './techs.ts';

export interface CorridorTier {
  readonly id: string;
  readonly label: string;
  /** Milli-units per second. */
  readonly capacity: number;
  /** The technology it takes to upgrade a corridor to it (D53). */
  readonly tech?: TechId;
}

/** In upgrade order, all free (D41). A corridor stores its index. Numbers are placeholders. */
export const CORRIDOR_TIERS: readonly CorridorTier[] = [
  { id: 'haul', label: 'Haul', capacity: 1500 },
  { id: 'belt', label: 'Belt', capacity: 4000, tech: 'logistic-channel' },
  { id: 'trunk', label: 'Trunk', capacity: 10_000, tech: 'logistic-channel' },
];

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
