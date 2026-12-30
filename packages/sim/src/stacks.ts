import { entries, resourceDef, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { StructureKind } from './structures.ts';
import { structureDef } from './structures.ts';

/** Micro-units of one full stack. */
const stackOf = (resource: ResourceId): number => resourceDef(resource).stack * UNIT;

/** One storage slot of a hub (D32): a stack of one good, or empty. */
export interface Stack {
  readonly resource: ResourceId | null;
  /** Micro-units. */
  readonly amount: number;
  /** Micro-units that fill it. Zero while it is empty, as that depends on the good. */
  readonly size: number;
}

/** What lies in each storage slot. Goods share no slot, and each keeps all but one of its slots full. */
export function stacksOf(kind: StructureKind, stock: Amounts): Stack[] {
  const stacks = entries(stock).flatMap(([resource, held]) => {
    const size = stackOf(resource);
    return Array.from({ length: Math.ceil(held / size) }, (_, i): Stack => ({
      resource, amount: Math.min(size, held - i * size), size,
    }));
  });
  const free = Math.max(0, (structureDef(kind).storageSlots ?? 0) - stacks.length);
  return [...stacks, ...Array<Stack>(free).fill({ resource: null, amount: 0, size: 0 })];
}

/** Micro-units of a good that still fit. In a hub they depend on the slots that other goods take. */
export function roomFor(kind: StructureKind, stock: Amounts, resource: ResourceId): number {
  const { slots, storageSlots } = structureDef(kind);
  const slot = slots.find((s) => s.resource === resource);
  if (!slot) return 0;
  const held = stock[resource] ?? 0;
  if (storageSlots === undefined) return Math.max(0, slot.capacity * UNIT - held);
  const others = entries(stock).reduce(
    (sum, [id, n]) => (id === resource ? sum : sum + Math.ceil(n / stackOf(id))), 0,
  );
  return Math.max(0, (storageSlots - others) * stackOf(resource) - held);
}
