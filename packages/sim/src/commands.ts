import { clearances } from './clearance.ts';
import { CORRIDOR_TIERS, sharedResources } from './corridors.ts';
import { claimCost, distanceTechs, structureCost } from './expansion.ts';
import { distance, equals, neighbors, type Axial } from './hex.ts';
import {
  entries, resourceDef, scaleAmounts, sumAmounts, UNIT, type Amounts, type ResourceId,
} from './resources.ts';
import type { Corridor, SimState, Structure, Task } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';
import { techLabel } from './techs.ts';
import {
  allowsTerrain, inMap, isClaimed, sharesHex, structureById, structuresAt, survey, terrainAt,
} from './world.ts';

/** Everything a player can do. Commands run between ticks. */
export type Command =
  | { readonly type: 'move'; readonly hex: Axial }
  | { readonly type: 'build'; readonly hex: Axial; readonly kind: StructureKind }
  | { readonly type: 'claim'; readonly hex: Axial }
  | { readonly type: 'cancel'; readonly task: number }
  | { readonly type: 'link'; readonly from: number; readonly to: number }
  | { readonly type: 'upgrade'; readonly corridor: number }
  | { readonly type: 'unlink'; readonly corridor: number }
  | { readonly type: 'remove'; readonly structure: number };

/** On refusal the state is unchanged and `reason` can be shown to the player. */
export type CommandResult =
  | { readonly ok: true; readonly state: SimState }
  | { readonly ok: false; readonly reason: string };

export const CLAIM_MS = 2000;

/** All a player is told about a gated deposit: neither what it is, nor what would read it (D16). */
export const UNREADABLE_SIGNAL = 'Unreadable Signal';

const ok = (state: SimState): CommandResult => ({ ok: true, state });
const refuse = (reason: string): CommandResult => ({ ok: false, reason });

const isBank = (s: Structure): boolean => structureDef(s.kind).bank === true;

/** Micro-units held in all storage, free to spend. */
export const funds = (state: SimState): Amounts =>
  sumAmounts(...state.structures.filter(isBank).map((s) => s.stock));

/** Takes a cost from storage, oldest yard first. Undefined if there is not enough. */
function pay(state: SimState, cost: Amounts): SimState | undefined {
  const owed: Partial<Record<ResourceId, number>> = { ...cost };
  const structures = state.structures.map((s) => {
    if (!isBank(s)) return s;
    const stock = { ...s.stock };
    for (const [id, amount] of entries(owed)) {
      const taken = Math.min(amount, stock[id] ?? 0);
      if (taken === 0) continue;
      stock[id] = stock[id]! - taken;
      owed[id] = amount - taken;
    }
    return { ...s, stock };
  });
  return entries(owed).some(([, amount]) => amount > 0) ? undefined : { ...state, structures };
}

/** Puts goods in the oldest yard. It may go over capacity, so a refund is never lost. */
function credit(state: SimState, amounts: Amounts): SimState {
  const bank = state.structures.find(isBank);
  if (!bank) return state;
  const stock = { ...bank.stock };
  for (const [id, amount] of entries(amounts)) {
    if (stock[id] !== undefined) stock[id] += amount;
  }
  return {
    ...state,
    structures: state.structures.map((s) => (s === bank ? { ...bank, stock } : s)),
  };
}

function shortfall(state: SimState, cost: Amounts): string {
  const held = funds(state);
  const missing = entries(cost)
    .filter(([id, amount]) => (held[id] ?? 0) < amount)
    .map(([id, amount]) => `${Math.ceil((amount - (held[id] ?? 0)) / UNIT)} more ${resourceDef(id).label}`);
  return `Needs ${missing.join(' and ')}`;
}

/** Pays, then puts the job at the end of the bot's queue. */
function order(
  state: SimState,
  job: Pick<Task, 'type' | 'hex' | 'kind' | 'workMs'>,
  units: Amounts,
): CommandResult {
  const paid = scaleAmounts(units, UNIT);
  const after = pay(state, paid);
  if (!after) return refuse(shortfall(state, paid));
  const task: Task = { id: state.nextId, ...job, paid };
  return ok({
    ...after,
    nextId: state.nextId + 1,
    bot: { ...state.bot, tasks: [...state.bot.tasks, task] },
  });
}

/** Whole units to give a corridor between two hexes this tier. */
export const corridorCost = (from: Axial, to: Axial, tier: number): Amounts =>
  scaleAmounts(CORRIDOR_TIERS[tier]!.costPerHex, distance(from, to));

/** Everything paid for a corridor so far, in micro-units. */
function corridorValue(state: SimState, corridor: Corridor): Amounts {
  const from = structureById(state, corridor.from)!.hex;
  const to = structureById(state, corridor.to)!.hex;
  const tiers = CORRIDOR_TIERS.slice(0, corridor.tier + 1);
  return scaleAmounts(sumAmounts(...tiers.map((_, tier) => corridorCost(from, to, tier))), UNIT);
}

/** Whether a structure of this kind still fits, counting the ones in the bot's queue. */
export function hasRoomFor(state: SimState, hex: Axial, kind: StructureKind): boolean {
  const present = structuresAt(state, hex).map((s) => s.kind);
  const planned = state.bot.tasks.flatMap((t) => (t.kind && equals(t.hex, hex) ? [t.kind] : []));
  return ![...present, ...planned].some((k) => sharesHex(k) === sharesHex(kind));
}

type Handlers = {
  readonly [T in Command['type']]: (
    state: SimState,
    command: Extract<Command, { type: T }>,
  ) => CommandResult;
};

const HANDLERS: Handlers = {
  move(state, { hex }) {
    if (!inMap(state.map, hex)) return refuse('Outside the region');
    return order(state, { type: 'move', hex, kind: null, workMs: 0 }, {});
  },

  build(state, { hex, kind }) {
    const terrain = terrainAt(state.map, hex);
    if (!terrain) return refuse('Outside the region');
    if (!isClaimed(state.map, hex)) return refuse('Claim this hex first');
    if (!hasRoomFor(state, hex, kind)) return refuse('This hex is taken');
    if (!allowsTerrain(kind, terrain.id)) return refuse(`Cannot stand on ${terrain.label}`);
    const job = { type: 'build', hex, kind, workMs: structureDef(kind).buildMs } as const;
    return order(state, job, structureCost(state.map, kind, hex));
  },

  claim(state, { hex }) {
    const { kind } = survey(state.map, hex);
    if (kind === 'outside') return refuse('Outside the region');
    if (isClaimed(state.map, hex)) return refuse('Already yours');
    if (kind === 'fog') return refuse('Not explored yet');
    if (kind === 'unreadable') return refuse(UNREADABLE_SIGNAL);
    if (state.bot.tasks.some((t) => t.type === 'claim' && equals(t.hex, hex))) {
      return refuse('Already being claimed');
    }
    if (!neighbors(hex).some((n) => isClaimed(state.map, n))) return refuse('Must touch your land');
    const inRange = state.structures.some(
      (s) => distance(s.hex, hex) <= (structureDef(s.kind).claimRange ?? -1),
    );
    if (!inRange) return refuse('Too far from a Claim Beacon');
    const missing = distanceTechs(hex).find((g) => g.enforced && !state.techs.includes(g.tech));
    if (missing) return refuse(`Needs ${techLabel(missing.tech)}`);
    return order(state, { type: 'claim', hex, kind: null, workMs: CLAIM_MS }, claimCost(state.map, hex));
  },

  cancel(state, { task: id }) {
    const task = state.bot.tasks.find((t) => t.id === id);
    if (!task) return refuse('That job is already done');
    const tasks = state.bot.tasks.filter((t) => t !== task);
    return ok(credit({ ...state, bot: { ...state.bot, tasks } }, task.paid));
  },

  link(state, { from, to }) {
    const source = structureById(state, from);
    const target = structureById(state, to);
    if (!source || !target) return refuse('That structure is gone');
    if (from === to) return refuse('Pick another structure');
    const first = sharedResources(source.kind, target.kind)[0];
    if (!first) return refuse(`${structureDef(target.kind).label} takes nothing from here`);
    const { channel } = resourceDef(first); // one channel per corridor (D5)
    const linked = state.corridors.some(
      (c) =>
        c.channel === channel &&
        ((c.from === from && c.to === to) || (c.from === to && c.to === from)),
    );
    if (linked) return refuse('Already linked');
    const cost = scaleAmounts(corridorCost(source.hex, target.hex, 0), UNIT);
    const after = pay(state, cost);
    if (!after) return refuse(shortfall(state, cost));
    const corridor: Corridor = {
      id: state.nextId, from, to, channel, tier: 0, flow: 0, status: 'idle',
    };
    return ok({
      ...after, nextId: state.nextId + 1, corridors: [...state.corridors, corridor],
    });
  },

  upgrade(state, { corridor: id }) {
    const corridor = state.corridors.find((c) => c.id === id);
    if (!corridor) return refuse('That corridor is gone');
    const tier = corridor.tier + 1;
    if (!CORRIDOR_TIERS[tier]) return refuse('Already the best tier');
    const from = structureById(state, corridor.from)!.hex;
    const to = structureById(state, corridor.to)!.hex;
    const cost = scaleAmounts(corridorCost(from, to, tier), UNIT);
    const after = pay(state, cost);
    if (!after) return refuse(shortfall(state, cost));
    return ok({
      ...after,
      corridors: state.corridors.map((c) => (c === corridor ? { ...corridor, tier } : c)),
    });
  },

  unlink(state, { corridor: id }) {
    const corridor = state.corridors.find((c) => c.id === id);
    if (!corridor) return refuse('That corridor is gone');
    const corridors = state.corridors.filter((c) => c !== corridor);
    return ok(credit({ ...state, corridors }, corridorValue(state, corridor)));
  },

  remove(state, { structure: id }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    const [blocker] = clearances(state, structure);
    if (blocker) return refuse(`Must be empty of ${resourceDef(blocker.resource).label} first`);
    const structures = state.structures.filter((s) => s !== structure);
    if (!structures.some(isBank)) return refuse('Keep at least one Storage Yard');
    const attached = state.corridors.filter((c) => c.from === id || c.to === id);
    const corridors = state.corridors.filter((c) => !attached.includes(c));
    return ok(
      credit(
        { ...state, structures, corridors },
        sumAmounts(
          structure.paid,
          structure.stock,
          ...attached.map((c) => corridorValue(state, c)),
        ),
      ),
    );
  },
};

/** Pure, like tick(). Also usable as a dry run, to ask whether a command would be allowed. */
export function applyCommand(state: SimState, command: Command): CommandResult {
  const handler = HANDLERS[command.type] as (s: SimState, c: Command) => CommandResult;
  return handler(state, command);
}
