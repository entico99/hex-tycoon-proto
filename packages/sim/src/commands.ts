import { blockedByGoods, storesOneGood } from './accepts.ts';
import type { Blueprint } from './blueprint.ts';
import { autoConnect } from './connect.ts';
import { credit, isBank } from './economy.ts';
import { add, type Axial } from './hex.ts';
import {
  blockedByWaste, cancelJob, checkSides, isCovered, moveToFront, openJobs, orderedJobs, payForJob,
  priceReason, pruneJobs, quoteJob, sumQuotes, type Quote,
} from './jobs.ts';
import { addJob, checkAll, type JobOrder } from './orders.ts';
import { canRotate, isStorage } from './ports.ts';
import { sumAmounts, type ResourceId } from './resources.ts';
import type { Job, SimState, Structure } from './state.ts';
import { structureDef, type PortWay, type StructureKind } from './structures.ts';
import { structureById } from './world.ts';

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
  /** Orders a building, and with `connect` corridors to the neighbours it fits, all for one price (D36). */
  | {
      readonly type: 'place';
      readonly kind: StructureKind;
      readonly hex: Axial;
      readonly facing: number;
      readonly connect: boolean;
      readonly staged?: boolean;
    }
  /** Turns a building, at once and for free (D33). */
  | { readonly type: 'rotate'; readonly structure: number; readonly facing: number }
  /** Forces a side of storage to IN or OUT, or gives it back to Auto with null (D35). */
  | { readonly type: 'side'; readonly structure: number; readonly side: number; readonly way: PortWay | null }
  /** Pays for and starts what is staged, as far as storage and the bank go. The rest stays staged. */
  | { readonly type: 'release' }
  /** Drops everything that is staged. */
  | { readonly type: 'discard' }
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
  /** `short` is set if only the price stands in the way. */
  | { readonly ok: false; readonly reason: string; readonly short?: true };

const ok = (state: SimState): CommandResult => ({ ok: true, state });
const refuse = (reason: string): CommandResult => ({ ok: false, reason });

const change = (state: SimState, structure: Structure, by: Partial<Structure>): SimState => ({
  ...state, structures: state.structures.map((s) => (s === structure ? { ...s, ...by } : s)),
});

/** Orders jobs all together or not at all: one check of the whole price, then it is paid (D18). */
function orderAll(state: SimState, requests: readonly (() => JobOrder)[]): CommandResult {
  const bill: [Job, Quote][] = [];
  for (const request of requests) {
    const added = addJob(state, request());
    if (typeof added === 'string') return refuse(added);
    ({ state } = added);
    if (!added.job.staged) bill.push([added.job, quoteJob(state, added.job)]);
  }
  if (bill.length === 0) return ok(state);
  const total = sumQuotes(state, bill.map(([, quote]) => quote));
  if (!isCovered(total)) return { ok: false, reason: priceReason(total), short: true };
  const paid = bill.reduce((s, [job, quote]) => payForJob(s, job, quote), state);
  // What was planned in the same place gives way.
  return ok(paid.jobs.some((j) => j.staged) ? pruneJobs(paid) : paid);
}

const order = (state: SimState, request: JobOrder): CommandResult => orderAll(state, [() => request]);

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
    return orderAll(state, [
      ...blueprint.structures.map((s, i) => (): JobOrder => {
        ids.push(state.nextId + i);
        return { type: 'build', kind: s.kind, hex: add(hex, s.hex), facing: s.facing ?? 0, staged };
      }),
      ...blueprint.links.map((l) => (): JobOrder => ({
        type: 'link', ...l, from: ids[l.from]!, to: ids[l.to]!, staged,
      })),
    ]);
  },

  place(state, { kind, hex, facing, connect, staged = false }) {
    const build = { type: 'build', kind, hex, facing, staged } as const;
    const { links } = connect ? autoConnect(state, build) : { links: [] };
    return orderAll(state, [build, ...links.map(({ order }) => order)].map((o) => () => o));
  },

  rotate(state, { structure: id, facing }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    if (!canRotate(structure.kind)) return refuse('Turning it makes no difference');
    if (!Number.isInteger(facing) || facing < 0 || facing > 5) return refuse('There is no such rotation');
    if (structure.facing === facing) return refuse('It stands that way already');
    const reason = checkSides(state, id, { facing });
    return reason ? refuse(reason) : ok(change(state, structure, { facing }));
  },

  side(state, { structure: id, side, way }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    if (!isStorage(structure.kind) || structure.forced[side] === undefined) return refuse('It has no such side to set');
    if (structure.forced[side] === way) return refuse('It is set to that already');
    const forced = structure.forced.map((old, i) => (i === side ? way : old));
    const reason = checkSides(state, id, { forced });
    return reason ? refuse(reason) : ok(change(state, structure, { forced }));
  },

  release(state) {
    const planned = state.jobs.filter((j) => j.staged);
    if (planned.length === 0) return refuse('Nothing is planned');
    let [reason, short]: [string | undefined, boolean] = [undefined, false];
    let started = 0;
    for (const job of planned) {
      const others = orderedJobs(state);
      const blocker = checkAll(state, job, others);
      const quote = blocker === undefined ? quoteJob(state, job, others) : undefined;
      if (!quote || !isCovered(quote)) {
        // The first one says what the plan needs. Later ones may only wait for it.
        reason ??= quote ? priceReason(quote) : blocker;
        short ||= quote !== undefined;
        continue;
      }
      const jobs = [...state.jobs.filter((j) => !j.staged), job, ...state.jobs.filter((j) => j.staged && j.id !== job.id)];
      state = payForJob({ ...state, jobs }, job, quote);
      started++;
    }
    return started > 0 ? ok(state) : { ok: false, reason: reason!, ...(short ? { short: true as const } : {}) };
  },

  discard(state) {
    if (!state.jobs.some((j) => j.staged)) return refuse('Nothing is planned');
    return ok(pruneJobs({ ...state, jobs: state.jobs.filter((j) => !j.staged) }));
  },

  cancel(state, { job: id }) {
    const job = openJobs(state).find((j) => j.id === id);
    return job ? ok(cancelJob(state, job)) : refuse('That job is already done');
  },

  prioritize(state, { job: id }) {
    const job = state.jobs.find((j) => j.id === id);
    if (!job) return refuse('That job is not waiting');
    return ok({ ...state, jobs: moveToFront(state, job) });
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
    // A hub can fill up with waste, so it cannot be the only place for Scrap.
    if (!structures.some((s) => isBank(s) && storesOneGood(s))) return refuse('Keep at least one Storage Yard');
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
