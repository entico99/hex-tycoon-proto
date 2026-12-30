import { isThrottled } from './power.ts';
import { entries, RESOURCES, type ResourceId } from './resources.ts';
import type { SimState, Structure } from './state.ts';
import { structureDef, workDef } from './structures.ts';

/** What can hold a building up (D49). It can be more than one at once, such as a jam in a shortage. */
export const BLOCKERS = ['unpowered', 'deficit', 'input', 'output', 'waste'] as const;
export type Blocker = (typeof BLOCKERS)[number];

export function blockersOf(structure: Structure): Blocker[] {
  const { status, venting } = structure;
  const holds: Readonly<Record<Blocker, boolean>> = {
    unpowered: status === 'off-grid',
    deficit: status !== 'off-grid' && status !== 'packed' && isThrottled(structure),
    input: status === 'short-input',
    output: status === 'output-full',
    waste: status === 'waste-full' || venting,
  };
  return BLOCKERS.filter((b) => holds[b]);
}

export interface GoodsTotal {
  readonly resource: ResourceId;
  /** Milli-units per second in the last tick, over all buildings. */
  readonly made: number;
  readonly used: number;
}

/** What all buildings make and use of each good. Goods that nothing works with are left out. */
export function goodsTotals({ structures, techs }: SimState): GoodsTotal[] {
  const made = new Map<ResourceId, number>();
  const used = new Map<ResourceId, number>();
  for (const { kind, speed } of structures) {
    const { recipe } = workDef(kind, techs);
    if (!recipe) continue;
    const add = (sums: Map<ResourceId, number>, id: ResourceId, rate: number) =>
      sums.set(id, (sums.get(id) ?? 0) + Math.floor((rate * speed) / 1000));
    for (const [id, rate] of entries(recipe.produces)) add(made, id, rate);
    for (const [id, rate] of entries(recipe.consumes)) add(used, id, rate);
  }
  return RESOURCES.filter(({ id }) => made.has(id) || used.has(id))
    .map(({ id }) => ({ resource: id, made: made.get(id) ?? 0, used: used.get(id) ?? 0 }));
}

/** Milli-units per second that corridors bring to depots, where they turn into EU (D22). */
export const deliveredFlow = ({ structures, corridors }: SimState): number => {
  const depots = new Set(structures.filter((s) => structureDef(s.kind).convertsToEu).map((s) => s.id));
  return corridors.reduce((sum, c) => (depots.has(c.to) ? sum + c.flow : sum), 0);
};
