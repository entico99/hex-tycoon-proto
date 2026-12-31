import { takes } from './accepts.ts';
import { credit, isBank, isMoving } from './economy.ts';
import { distance, type Axial } from './hex.ts';
import { EU_VALUES } from './eu.ts';
import { haulReach, isHaulGround } from './paths.ts';
import { entries, lessAmounts, resourceDef, sumAmounts, type Amounts, type ResourceId } from './resources.ts';
import { roomFor } from './stacks.ts';
import type { Bot, Job, SimState, Source, Structure } from './state.ts';
import { PICKUP_ROLES, structureDef, type PickupMode, type StructureKind } from './structures.ts';
import { structureById } from './world.ts';

/** Why a job waits when goods set aside for it were lost with their source, or no path leads there now (D45). */
export const SOURCE_UNAVAILABLE = 'Source unavailable';

/** Goods that construction could use, if it were not for a switch or for a missing path. */
export interface LeftOut {
  readonly kind: StructureKind;
  /** `switch`: the player blocks pickup from this type. `path`: no claimed land joins it to the site. */
  readonly why: 'switch' | 'path';
  /** Micro-units. */
  readonly goods: Amounts;
}

export interface Sourcing {
  readonly sources: readonly Source[];
  /** Micro-units that nothing covers. */
  readonly short: Amounts;
  readonly leftOut: readonly LeftOut[];
}

export const pickupMode = ({ pickup }: SimState, kind: StructureKind): PickupMode => pickup[kind] ?? 'allow';

/** Whether bots may ever fetch a good from a type of building: anything in storage, or what a machine has made. */
export const gives = (kind: StructureKind, resource: ResourceId): boolean => {
  const { pickup, slots } = structureDef(kind);
  return pickup === 'storage' || (pickup === 'buffer' && slots.some((s) => s.offers && s.resource === resource));
};

/**
 * Where the goods for a site would come from (D45): from backpacks, then from storage, then from
 * machines, the nearest first. Only allowed buildings count that claimed land joins to the site.
 * A bot that a trip left outside that land comes back with its goods.
 */
export function planSources(
  state: SimState, site: Axial, goods: Amounts, others: readonly Job[] = [], withPack = true,
): Sourcing {
  const reach = haulReach(state, site, others);
  const rank = ({ kind }: Structure) => PICKUP_ROLES.indexOf(structureDef(kind).pickup!);
  const givers = state.structures.filter((s) => structureDef(s.kind).pickup)
    .sort((a, b) => rank(a) - rank(b) || distance(a.hex, site) - distance(b.hex, site) || a.id - b.id);
  const packs = withPack ? sumAmounts(...state.bots.filter((b) => reach(b.hex) || !isHaulGround(state.map, b.hex)).map((b) => b.cargo)) : {};

  const sources: Source[] = [];
  const short: Partial<Record<ResourceId, number>> = {};
  const leftOut: LeftOut[] = [];
  const leave = (kind: StructureKind, why: LeftOut['why'], more: Amounts) => {
    const at = leftOut.findIndex((l) => l.kind === kind && l.why === why);
    if (at < 0) leftOut.push({ kind, why, goods: more });
    else leftOut[at] = { kind, why, goods: sumAmounts(leftOut[at]!.goods, more) };
  };
  for (const [resource, need] of entries(goods)) {
    let left = need;
    const take = (from: number | null, held: number) => {
      const amount = Math.min(left, held);
      if (amount > 0) sources.push({ from, resource, amount });
      left -= amount;
    };
    take(null, packs[resource] ?? 0);
    for (const { id, kind, hex, stock } of givers) {
      const held = stock[resource] ?? 0;
      if (held === 0 || !gives(kind, resource)) continue;
      if (pickupMode(state, kind) === 'block') leave(kind, 'switch', { [resource]: held });
      else if (!reach(hex)) leave(kind, 'path', { [resource]: held });
      else take(id, held);
    }
    if (left > 0) short[resource] = left;
  }
  return { sources, short, leftOut };
}

/** Takes goods out of where they are and sets them aside. */
export function takeOut(state: SimState, sources: readonly Source[]): SimState {
  if (sources.length === 0) return state;
  const at = (id: number) => sumAmounts(...sources.filter((s) => s.from === id).map((s) => ({ [s.resource]: s.amount })));
  let packed = sumAmounts(...sources.filter((s) => s.from === null).map((s) => ({ [s.resource]: s.amount })));
  return {
    ...state,
    structures: state.structures.map((s) => {
      const taken = entries(at(s.id));
      return taken.length === 0 ? s
        : { ...s, stock: { ...s.stock, ...Object.fromEntries(taken.map(([r, n]) => [r, s.stock[r]! - n])) } };
    }),
    bots: state.bots.map((b) => {
      if (entries(packed).length === 0) return b;
      const [cargo, left] = [lessAmounts(b.cargo, packed), lessAmounts(packed, b.cargo)];
      packed = left;
      return { ...b, cargo };
    }),
  };
}

/** Why a bot cannot put a good down in a building, or undefined if it can (D50, D55). */
export function unloadProblem(state: SimState, s: Structure, resource: ResourceId): string | undefined {
  const { label } = resourceDef(resource);
  const def = structureDef(s.kind);
  if (!def.slots.some((slot) => slot.accepts && slot.resource === resource)) return `${def.label} takes no ${label}`;
  if (!takes(s, resource)) return s.stores ? `This yard stores only ${resourceDef(s.stores).label}` : `It blocks ${label}. Allow it there first`;
  if (def.storageSlots !== undefined && isMoving(state, s.id)) return 'It has to stay empty until it is moved';
  if (!isBank(s) && isMoving(state, s.id)) return 'It takes nothing until it is moved';
  return roomFor(s.kind, s.stock, resource) > 0 ? undefined : `No room for ${label}`;
}

/** Whether storage would keep a good that a bot puts down there. Only the player sends goods anywhere else. */
const isHomeFor = (state: SimState, s: Structure, resource: ResourceId): boolean =>
  isBank(s) && unloadProblem(state, s, resource) === undefined;

/** Puts as much of a good into a building as fits. A free yard settles on it (D23), and a depot turns all of it into EU (D22). */
function putInto(state: SimState, to: Structure, resource: ResourceId, amount: number): { state: SimState; put: number } {
  if (structureDef(to.kind).convertsToEu) {
    const eu = amount * EU_VALUES.find((v) => v.resource === resource)!.eu;
    const { expansion } = state;
    return { state: { ...state, expansion: { ...expansion, bankedEu: expansion.bankedEu + eu } }, put: amount };
  }
  const put = Math.min(amount, roomFor(to.kind, to.stock, resource));
  const stores = structureDef(to.kind).singleItem ? (to.stores ?? resource) : to.stores;
  const filled = { ...to, stores, stock: { ...to.stock, [resource]: to.stock[resource]! + put } };
  return { state: { ...state, structures: state.structures.map((s) => (s === to ? filled : s)) }, put };
}

/** Gives goods that were set aside back to their sources. What does not fit there any more goes to other storage. */
export function putBack(state: SimState, sources: readonly Source[]): SimState {
  for (const { from, resource, amount } of sources) {
    let left = amount;
    if (from === null) {
      state = { ...state, bots: state.bots.map((b, i) => (i === 0 ? { ...b, cargo: sumAmounts(b.cargo, { [resource]: amount }) } : b)) };
      continue;
    }
    const to = structureById(state, from);
    if (to && (isBank(to) ? isHomeFor(state, to, resource) : gives(to.kind, resource))) {
      const result = putInto(state, to, resource, left);
      state = result.state;
      left -= result.put;
    }
    state = credit(state, { [resource]: left });
  }
  return state;
}

/** Micro-units of a job that were lost with their source. */
export const missingGoods = ({ paid, sources, carried, delivered }: Job): Amounts =>
  lessAmounts(paid, carried, delivered, ...sources.map((s) => ({ [s.resource]: s.amount })));

/** Micro-units that are set aside in a building for jobs and still lie there. */
export const reservedAt = (jobs: readonly Job[], id: number): Amounts =>
  sumAmounts(...jobs.flatMap((j) => j.sources).filter((s) => s.from === id).map((s) => ({ [s.resource]: s.amount })));

/** Whether a bot can carry goods there. One that a scouting trip left elsewhere goes back to its land first, whatever part of it. */
const packReach = (state: SimState, { hex }: Bot): ((to: Axial) => boolean) =>
  isHaulGround(state.map, hex) ? haulReach(state, hex) : () => true;

/** Whether claimed land joins some bot to a hex. */
export const canCome = (state: SimState, to: Axial): boolean => state.bots.some((b) => packReach(state, b)(to));

/**
 * The storage where a bot can put down one good of its own: the nearest that keeps it, else the
 * nearest that would take it. Undefined if there is no room.
 */
export const homeFor = (state: SimState, bot: Bot, resource: ResourceId): Structure | undefined =>
  homesFor(state, bot, resource)[0];

/** All of them, the best first. */
function homesFor(state: SimState, bot: Bot, resource: ResourceId): Structure[] {
  const reach = packReach(state, bot);
  return state.structures.filter((s) => isHomeFor(state, s, resource) && reach(s.hex))
    .sort((a, b) => Number(b.stores === resource) - Number(a.stores === resource) ||
      distance(a.hex, bot.hex) - distance(b.hex, bot.hex) || a.id - b.id);
}

/** Where a bot can bring goods back to, as far as storage in reach has room (D55). Slots of a hub count once per good. */
export const returnsFor = (state: SimState, bot: Bot, goods: Amounts): { structure: number; resource: ResourceId; amount: number }[] =>
  entries(goods).flatMap(([resource, held]) => {
    let left = held;
    return homesFor(state, bot, resource).flatMap((s) => {
      const amount = Math.min(left, roomFor(s.kind, s.stock, resource));
      left -= amount;
      return amount > 0 ? [{ structure: s.id, resource, amount }] : [];
    });
  });

/** What a bot would put down first to make room, and where (D50). Undefined if nothing helps. */
export function reliefFor(state: SimState, bot: Bot): { home: Structure; resource: ResourceId } | undefined {
  for (const [resource, amount] of entries(bot.cargo)) {
    const home = amount > 0 ? homeFor(state, bot, resource) : undefined;
    if (home) return { home, resource };
  }
  return undefined;
}

/** Whether some bot has free goods of this kind, and claimed land joins it to a hex. */
export const canUnload = (state: SimState, resource: ResourceId, to: Axial): 'yes' | 'none' | 'no-path' => {
  const holders = state.bots.filter((b) => (b.cargo[resource] ?? 0) > 0);
  return holders.length === 0 ? 'none' : holders.some((b) => packReach(state, b)(to)) ? 'yes' : 'no-path';
};

/** Puts as much of one good as fits, and `most` micro-units, from the backpack of a bot into a building. */
export function unload(state: SimState, bot: Bot, id: number, resource: ResourceId, most = Infinity): SimState {
  const to = structureById(state, id);
  if (!to || unloadProblem(state, to, resource)) return state;
  const { state: next, put } = putInto(state, to, resource, Math.min(most, bot.cargo[resource] ?? 0));
  return { ...next, bots: next.bots.map((b) => (b === bot ? { ...b, cargo: lessAmounts(b.cargo, { [resource]: put }) } : b)) };
}
