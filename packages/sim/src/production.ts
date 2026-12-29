import { entries, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { Structure, StructureStatus } from './state.ts';
import { structureDef } from './structures.ts';

/** Runs one structure for dt, as far as its inputs and free room allow. Packed ones only lose waste. */
export function runStructure(structure: Structure, dt: number, packed = false): Structure {
  const { slots, recipe } = structureDef(structure.kind);
  if (slots.length === 0) return structure;
  const stock: Partial<Record<ResourceId, number>> = { ...structure.stock };

  // Absorption comes first and never depends on anything else, so waste always clears in the end.
  for (const { resource, absorption = 0 } of slots) {
    if (absorption > 0) stock[resource] = Math.max(0, stock[resource]! - absorption * dt);
  }
  if (packed) return { ...structure, stock, status: 'packed', speed: 0, venting: false };
  if (!recipe) return { ...structure, stock, status: 'idle' };

  // Work is counted in whole milliseconds, so rate * work is always a whole number.
  let work = dt;
  let status: StructureStatus = 'running';
  const limit = (ms: number, reason: StructureStatus) => {
    if (ms < work) [work, status] = [ms, reason];
  };
  let venting = false;
  for (const [id, rate] of entries(recipe.consumes)) {
    limit(Math.floor(stock[id]! / rate), 'short-input');
  }
  for (const [id, rate] of entries(recipe.produces)) {
    const slot = slots.find((s) => s.resource === id)!;
    const ms = Math.floor(Math.max(0, slot.capacity * UNIT - stock[id]!) / rate);
    limit(ms, slot.warnsWhenFull ? 'waste-full' : 'output-full');
    if (slot.warnsWhenFull && ms < dt) venting = true;
  }

  const apply = (amounts: Amounts, sign: 1 | -1) => {
    for (const [id, rate] of entries(amounts)) stock[id] = stock[id]! + sign * rate * work;
  };
  apply(recipe.consumes, -1);
  apply(recipe.produces, 1);
  return { ...structure, stock, status, speed: Math.floor((work * 1000) / dt), venting };
}
