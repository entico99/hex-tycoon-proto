import { blockedByGoods, storesOneGood } from './accepts.ts';
import type { Blueprint } from './blueprint.ts';
import { sharedResources } from './corridors.ts';
import { credit, isBank, refund } from './economy.ts';
import { add, type Axial } from './hex.ts';
import { blockedByWaste, checkJob, checkOrder, openJobs, pruneJobs, siteById } from './jobs.ts';
import { resourceDef, sumAmounts, type ResourceId } from './resources.ts';
import type { Job, SimState, Structure } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';
import { structureById } from './world.ts';

/** Jobs for the bots. With `staged`, a job is only planned until `release`. */
export type JobOrder = (
  | { readonly type: 'scout' | 'signal' | 'claim'; readonly hex: Axial }
  | { readonly type: 'build'; readonly hex: Axial; readonly kind: StructureKind }
  | { readonly type: 'relocate'; readonly structure: number; readonly hex: Axial }
  | { readonly type: 'link'; readonly from: number; readonly to: number }
  | { readonly type: 'upgrade'; readonly corridor: number }
  | { readonly type: 'retool' }
) & { readonly staged?: boolean };

/** Everything a player can do. Commands run between ticks. */
export type Command =
  | JobOrder
  /** Orders a whole layout around a hex, or nothing if any part does not fit. */
  | {
      readonly type: 'stamp';
      readonly blueprint: Blueprint;
      readonly hex: Axial;
      readonly staged?: boolean;
    }
  /** Starts, or drops, everything that is staged. */
  | { readonly type: 'release' | 'discard' }
  | { readonly type: 'cancel' | 'prioritize'; readonly job: number }
  | { readonly type: 'unlink'; readonly corridor: number }
  | { readonly type: 'remove'; readonly structure: number }
  /** Lets a depot take a good, or not. At once, without a bot. */
  | {
      readonly type: 'filter';
      readonly structure: number;
      readonly resource: ResourceId;
      readonly allow: boolean;
    }
  /** Sets the one good a yard stores, or null for the first that arrives. It must hold no other. */
  | { readonly type: 'assign'; readonly structure: number; readonly resource: ResourceId | null }
  /** The player has seen that a corridor was cut here. */
  | { readonly type: 'dismiss'; readonly structure: number };

/** On refusal the state is unchanged and `reason` can be shown to the player. */
export type CommandResult =
  | { readonly ok: true; readonly state: SimState }
  | { readonly ok: false; readonly reason: string };

const ok = (state: SimState): CommandResult => ({ ok: true, state });
const refuse = (reason: string): CommandResult => ({ ok: false, reason });

const change = (state: SimState, structure: Structure, by: Partial<Structure>): SimState => ({
  ...state, structures: state.structures.map((s) => (s === structure ? { ...s, ...by } : s)),
});

/** Adds a job to the queue. It is checked against the plan, and paid for when it starts. */
function order(state: SimState, { staged = false, ...request }: JobOrder): CommandResult {
  const others = openJobs(state);
  const base = { id: state.nextId, staged, paid: {}, paidEu: 0, remainingTicks: 0 };
  let job: Job;
  if (request.type === 'link') {
    const [from, to] = [siteById(state, request.from, others), siteById(state, request.to, others)];
    const shared = from && to ? sharedResources(from.kind, to.kind)[0] : undefined;
    // One channel per corridor (D5). If nothing is shared, any channel gives the right refusal.
    job = { ...base, ...request, channel: shared ? resourceDef(shared).channel : 'solids' };
  } else {
    job = { ...base, ...request };
  }
  const reason = checkJob(state, job, others) ?? checkOrder(state, job, others);
  if (reason !== undefined) return refuse(reason);
  return ok({ ...state, nextId: state.nextId + 1, jobs: [...state.jobs, job] });
}

type Handlers = {
  readonly [T in Command['type']]: (
    state: SimState,
    command: Extract<Command, { type: T }>,
  ) => CommandResult;
};

const HANDLERS: Handlers = {
  scout: order,
  signal: order,
  claim: order,
  build: order,
  relocate: order,
  link: order,
  upgrade: order,
  retool: order,

  stamp(state, { blueprint, hex, staged = false }) {
    if (blueprint.structures.length === 0) return refuse('The blueprint is empty');
    const ids: number[] = [];
    const orders = [
      ...blueprint.structures.map((s) => (): JobOrder => {
        ids.push(state.nextId);
        return { type: 'build', kind: s.kind, hex: add(hex, s.hex), staged };
      }),
      ...blueprint.links.map((l) => (): JobOrder => ({
        type: 'link', from: ids[l.from]!, to: ids[l.to]!, staged,
      })),
    ];
    for (const next of orders) {
      const result = order(state, next());
      if (!result.ok) return result;
      state = result.state;
    }
    return ok(state);
  },

  release(state) {
    if (!state.jobs.some((j) => j.staged)) return refuse('Nothing is planned');
    return ok({ ...state, jobs: state.jobs.map((j) => (j.staged ? { ...j, staged: false } : j)) });
  },

  discard(state) {
    if (!state.jobs.some((j) => j.staged)) return refuse('Nothing is planned');
    return ok(pruneJobs({ ...state, jobs: state.jobs.filter((j) => !j.staged) }));
  },

  cancel(state, { job: id }) {
    const job = openJobs(state).find((j) => j.id === id);
    if (!job) return refuse('That job is already done');
    const without: SimState = {
      ...state,
      jobs: state.jobs.filter((j) => j !== job),
      bots: state.bots.map((b) => (b.job === job ? { ...b, job: null } : b)),
    };
    return ok(pruneJobs(refund(without, [job])));
  },

  prioritize(state, { job: id }) {
    const job = state.jobs.find((j) => j.id === id);
    if (!job) return refuse('That job is not waiting');
    return ok({ ...state, jobs: [job, ...state.jobs.filter((j) => j !== job)] });
  },

  unlink(state, { corridor: id }) {
    const corridor = state.corridors.find((c) => c.id === id);
    if (!corridor) return refuse('That corridor is gone');
    const corridors = state.corridors.filter((c) => c !== corridor);
    return ok(pruneJobs(credit({ ...state, corridors }, corridor.paid)));
  },

  filter(state, { structure: id, resource, allow }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    const { convertsToEu, slots } = structureDef(structure.kind);
    if (!convertsToEu || !slots.some((s) => s.resource === resource)) {
      return refuse('It has no filter for that');
    }
    const others = structure.refuses.filter((r) => r !== resource);
    return ok(change(state, structure, { refuses: allow ? others : [...others, resource].sort() }));
  },

  assign(state, { structure: id, resource }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    const { slots } = structureDef(structure.kind);
    const fits = resource === null || slots.some((s) => s.accepts && s.resource === resource);
    if (!storesOneGood(structure) || !fits) return refuse('It cannot store that');
    if (structure.stores === resource) return refuse('It does that already');
    const goods = blockedByGoods(structure, resource);
    return goods ? refuse(goods) : ok(change(state, structure, { stores: resource }));
  },

  dismiss(state, { structure: id }) {
    const structure = structureById(state, id);
    if (!structure?.cutOff) return refuse('Nothing was cut here');
    return ok(change(state, structure, { cutOff: false }));
  },

  remove(state, { structure: id }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    const waste = blockedByWaste(state, structure);
    if (waste) return refuse(waste);
    const structures = state.structures.filter((s) => s !== structure);
    if (!structures.some(isBank)) return refuse('Keep at least one Storage Yard');
    const attached = state.corridors.filter((c) => c.from === id || c.to === id);
    const corridors = state.corridors.filter((c) => !attached.includes(c));
    const refund = sumAmounts(structure.paid, structure.stock, ...attached.map((c) => c.paid));
    return ok(pruneJobs(credit({ ...state, structures, corridors }, refund)));
  },
};

/** Pure, like tick(). Also usable as a dry run, to ask whether a command would be allowed. */
export function applyCommand(state: SimState, command: Command): CommandResult {
  const handler = HANDLERS[command.type] as (s: SimState, c: Command) => CommandResult;
  return handler(state, command);
}
