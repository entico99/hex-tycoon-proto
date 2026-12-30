import { entries, resourceDef, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { StructureKind } from './structures.ts';
import { structureDef, YARD_SLOTS } from './structures.ts';

/** Micro-units of one full stack. */
const stackOf = (resource: ResourceId): number => resourceDef(resource).stack * UNIT;

/** How many slots these goods take. Goods share no slot. */
export const slotsTaken = (goods: Amounts): number =>
  entries(goods).reduce((sum, [id, n]) => sum + Math.ceil(n / stackOf(id)), 0);

/** Micro-units of a good that still fit into some slots beside what they hold. */
export function roomInSlots(slots: number, held: Amounts, resource: ResourceId): number {
  const { [resource]: own = 0, ...others } = held;
  return Math.max(0, (slots - slotsTaken(others)) * stackOf(resource) - own);
}

/** One slot of storage or of a backpack: a stack of one good, or empty. */
export interface Stack {
  readonly resource: ResourceId | null;
  /** Micro-units. */
  readonly amount: number;
  /** Micro-units that fill it. Zero while it is empty, as that depends on the good. */
  readonly size: number;
}

/** How many slots a storage building has: a hub for any goods, a yard for one good (D32, D48). */
const slotsOf = (kind: StructureKind): number => {
  const { storageSlots, singleItem } = structureDef(kind);
  return storageSlots ?? (singleItem ? YARD_SLOTS : 0);
};

/** What lies in each of some slots. Goods share no slot, and each keeps all but one of its slots full. */
export function stacksIn(slots: number, stock: Amounts): Stack[] {
  const stacks = entries(stock).flatMap(([resource, held]) => {
    const size = stackOf(resource);
    return Array.from({ length: Math.ceil(held / size) }, (_, i): Stack => ({
      resource, amount: Math.min(size, held - i * size), size,
    }));
  });
  const free = Math.max(0, slots - stacks.length);
  return [...stacks, ...Array<Stack>(free).fill({ resource: null, amount: 0, size: 0 })];
}

/** The same for the slots of a storage building. */
export const stacksOf = (kind: StructureKind, stock: Amounts): Stack[] => stacksIn(slotsOf(kind), stock);

/** Micro-units of a good that still fit. In a hub they depend on the slots that other goods take. */
export function roomFor(kind: StructureKind, stock: Amounts, resource: ResourceId): number {
  const { slots, storageSlots } = structureDef(kind);
  const slot = slots.find((s) => s.resource === resource);
  if (!slot) return 0;
  const held = stock[resource] ?? 0;
  if (storageSlots === undefined) return Math.max(0, slot.capacity * UNIT - held);
  return roomInSlots(storageSlots, stock, resource);
}
