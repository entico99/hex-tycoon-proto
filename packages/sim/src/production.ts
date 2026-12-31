import { absorptionAt } from './ecology.ts';
import { makesOf, sharePower } from './power.ts';
import { entries, resourceDef, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { Structure, StructureStatus } from './state.ts';
import { workDef, type StructureDef } from './structures.ts';
import type { TechId } from './techs.ts';

type Stock = Partial<Record<ResourceId, number>>;

/** What a structure could do this tick if it gets all the power it wants. */
interface Plan {
  /** After absorption, before any work. */
  readonly stock: Stock;
  /** Whole milliseconds of work, so rate * ms is always a whole number. */
  readonly ms: number;
  readonly status: StructureStatus;
  readonly venting: boolean;
}

/** Works out how far inputs and free room allow it to run. Packed structures only lose waste. */
function planWork({ stock: held }: Structure, { slots, recipe }: StructureDef, dt: number, packed: boolean, ecology: number, most: number): Plan {
  const stock: Stock = { ...held };

  // Absorption comes first and is never zero, so waste always clears in the end (D11).
  for (const { resource, absorption = 0 } of slots) {
    if (absorption > 0) {
      stock[resource] = Math.max(0, stock[resource]! - absorptionAt(absorption, ecology) * dt);
    }
  }
  if (packed) return { stock, ms: 0, status: 'packed', venting: false };
  if (!recipe || most === 0) return { stock, ms: 0, status: 'idle', venting: false };

  let ms = most;
  let status: StructureStatus = 'running';
  const limit = (most: number, reason: StructureStatus) => {
    if (most < ms) [ms, status] = [most, reason];
  };
  let venting = false;
  for (const [id, rate] of entries(recipe.consumes)) {
    const possible = Math.floor(stock[id]! / rate);
    // Less waste than it could clear is spare room, not something that holds it up (D60).
    const isSpare = entries(recipe.produces).length === 0 && resourceDef(id).channel === 'waste';
    limit(possible, !isSpare ? 'short-input' : possible > 0 ? 'running' : 'idle');
  }
  for (const [id, rate] of entries(recipe.produces)) {
    const slot = slots.find((s) => s.resource === id)!;
    const room = Math.floor(Math.max(0, slot.capacity * UNIT - stock[id]!) / rate);
    limit(room, slot.warnsWhenFull ? 'waste-full' : 'output-full');
    if (slot.warnsWhenFull && room < most) venting = true;
  }
  return { stock, ms, status, venting };
}

function applyWork(structure: Structure, { recipe }: StructureDef, plan: Plan, ms: number, status: StructureStatus, dt: number): Structure {
  const stock = { ...plan.stock };
  const apply = (amounts: Amounts, sign: 1 | -1) => {
    for (const [id, rate] of entries(amounts)) stock[id] = stock[id]! + sign * rate * ms;
  };
  if (recipe) {
    apply(recipe.consumes, -1);
    apply(recipe.produces, 1);
  }
  const share = (part: number) => Math.floor((part * 1000) / dt);
  return { ...structure, stock, status, speed: share(ms), wants: share(plan.ms), venting: plan.venting };
}

/** Runs every structure for dt. Power is shared out in between, so all of them see the same tick. */
export function runProduction(
  structures: readonly Structure[],
  dt: number,
  packed: ReadonlySet<number>,
  /** Ecology of the hex a structure stands on. */
  ecologyOf: (structure: Structure) => number,
  techs: readonly TechId[] = [],
  /** The longest a Research Studio may work, in milliseconds (D54). */
  studioMs = 0,
): readonly Structure[] {
  const defs = structures.map((s) => workDef(s.kind, techs));
  const plans = structures.map((s, i) => planWork(s, defs[i]!, dt, packed.has(s.id), ecologyOf(s), defs[i]!.opensResearch ? studioMs : dt));
  const work = new Map(structures.map((s, i) => [s.id, plans[i]!.ms]));
  const shared = sharePower(structures.filter((s) => !packed.has(s.id)), work);

  return structures.map((s, i) => {
    const plan = plans[i]!;
    const { power } = defs[i]!;
    let { ms, status } = plan;
    const makes = makesOf(s);
    if ((makes || power?.uses) && status !== 'packed') {
      ms = shared.get(s.id) ?? 0;
      if (!shared.has(s.id)) status = 'off-grid';
      else if (ms < plan.ms && makes) status = 'spare-power';
      // The tighter limit names the state, so a jam stays a jam in a shortage (D40).
      else if (ms < plan.ms && ms * dt <= plan.ms * plan.ms) status = 'short-power';
    }
    return applyWork(s, defs[i]!, plan, ms, status, dt);
  });
}
