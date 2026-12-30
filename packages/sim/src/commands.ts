import { blockedByGoods, storesOneGood } from './accepts.ts';
import type { Blueprint } from './blueprint.ts';
import type { ChannelId } from './channels.ts';
import { sharedResources } from './corridors.ts';
import { credit, isBank } from './economy.ts';
import { add, type Axial } from './hex.ts';
import {
  blockedByWaste, cancelJob, checkJob, checkOrder, isCovered, moveToFront, openJobs, orderedJobs,
  payForJob, priceReason, pruneJobs, quoteJob, siteById, sumQuotes, type Quote,
} from './jobs.ts';
import { resourceDef, sumAmounts, type ResourceId } from './resources.ts';
import type { Job, SimState, Structure } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';
import { structureById } from './world.ts';

/** Jobs for the bots, paid when ordered. With `staged`, a job is only planned, and free, until `release`. */
export type JobOrder = (
  | { readonly type: 'scout' | 'signal' | 'claim'; readonly hex: Axial }
  | { readonly type: 'build'; readonly hex: Axial; readonly kind: StructureKind }
  | { readonly type: 'relocate'; readonly structure: number; readonly hex: Axial }
  /** Without a channel, the first one that both ends share. */
  | { readonly type: 'link'; readonly from: number; readonly to: number; readonly channel?: ChannelId }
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

const checkAll = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  checkJob(state, job, others) ?? checkOrder(state, job, others);

/**
 * Adds a job, checked but not paid yet. A planned one must fit in with everything that is ordered and
 * planned. An order looks only at other orders: the plan is a preview that may never be started.
 */
function addJob(state: SimState, { staged = false, ...request }: JobOrder): string | { state: SimState; job: Job } {
  const others = openJobs(state);
  const base = { id: state.nextId, staged, paid: {}, paidEu: 0, carried: 0, delivered: 0, remainingTicks: 0 };
  let job: Job;
  if (request.type === 'link') {
    const [from, to] = [siteById(state, request.from, others), siteById(state, request.to, others)];
    const shared = from && to ? sharedResources(from.kind, to.kind)[0] : undefined;
    // One channel per corridor (D5). If nothing is shared, any channel gives the right refusal.
    job = { ...base, ...request, channel: request.channel ?? (shared ? resourceDef(shared).channel : 'solids') };
  } else {
    job = { ...base, ...request };
  }
  const planned = state.jobs.filter((j) => j.staged);
  const reason = checkAll(state, job, staged ? others : orderedJobs(state));
  if (reason !== undefined) {
    const isPlanned = !staged && planned.length > 0 && checkAll(state, job, others) === undefined;
    return isPlanned ? 'Start the plan first' : reason;
  }
  const queue = state.jobs.filter((j) => !j.staged);
  const jobs = staged ? [...queue, ...planned, job] : [...queue, job, ...planned];
  return { state: { ...state, nextId: state.nextId + 1, jobs }, job };
}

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
        return { type: 'build', kind: s.kind, hex: add(hex, s.hex), staged };
      }),
      ...blueprint.links.map((l) => (): JobOrder => ({
        type: 'link', ...l, from: ids[l.from]!, to: ids[l.to]!, staged,
      })),
    ]);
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
