import type { ChannelId } from './channels.ts';
import { sharedResources } from './corridors.ts';
import { entries, resourceDef, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { Corridor, SimState, Structure } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';

/** The one good a structure keeps to, or null if it has not settled on one, or never does. */
export interface Keeps {
  readonly kind: StructureKind;
  readonly stores?: ResourceId | null;
  readonly stock?: Amounts;
}

/** Whether a structure takes a good right now: not blocked by a filter or by what it stores. */
export const takes = ({ refuses, stores }: Structure, resource: ResourceId): boolean =>
  !refuses.includes(resource) && (stores === null || stores === resource);

/** What a structure can hand on. A yard that settled on a good may still hold others to get rid of. */
const canOffer = ({ stores = null, stock }: Keeps, resource: ResourceId): boolean =>
  stores === null || stores === resource || (stock?.[resource] ?? 0) > 0;

/** Goods that could travel between two structures, given what each of them stores. Filters are left out. */
export const linkGoods = (from: Keeps, to: Keeps, channel?: ChannelId): ResourceId[] =>
  sharedResources(from.kind, to.kind, channel).filter(
    (r) => canOffer(from, r) && ((to.stores ?? null) === null || to.stores === r),
  );

/** Goods the source of a corridor could send, but its target does not take. */
export function refusedGoods(state: SimState, { from, to, channel }: Corridor): ResourceId[] {
  const [source, target] = [from, to].map((id) => state.structures.find((s) => s.id === id)!);
  return sharedResources(source!.kind, target!.kind, channel).filter(
    // A Junction gives only what comes in, so what never does is not worth a word (D63).
    (r) => canOffer(source!, r) && !takes(target!, r) && !(structureDef(source!.kind).relay && !source!.stock[r]),
  );
}

/** Why a yard cannot change what it stores, or undefined if it can (D23). */
export function blockedByGoods({ stock }: Structure, resource: ResourceId | null): string | undefined {
  const other = entries(stock).find(([id, amount]) => amount > 0 && id !== resource);
  if (!other) return undefined;
  const [id, amount] = other;
  const left = amount >= UNIT ? Math.floor(amount / UNIT) : 'under 1';
  return `Still holds ${left} ${resourceDef(id).label}`;
}

export const storesOneGood = ({ kind }: { readonly kind: StructureKind }): boolean =>
  structureDef(kind).singleItem === true;
