import type { ChannelId } from './channels.ts';
import { sharedResources } from './corridors.ts';
import type { Axial } from './hex.ts';
import { checkJob, checkOrder, openJobs, orderedJobs, siteById, UNPAID } from './jobs.ts';
import { resourceDef, type ResourceId } from './resources.ts';
import type { Job, SimState } from './state.ts';
import type { StructureKind } from './structures.ts';

/** Jobs for the bots, paid when ordered. With `staged`, a job is only planned, and free, until `release`. */
export type JobOrder = (
  | { readonly type: 'scout' | 'signal' | 'claim' | 'gather' | 'grind'; readonly hex: Axial }
  | { readonly type: 'build'; readonly hex: Axial; readonly kind: StructureKind; readonly facing?: number }
  | { readonly type: 'relocate'; readonly structure: number; readonly hex: Axial }
  | { readonly type: 'lay'; readonly hex: Axial; readonly in: number; readonly out: number; readonly channel: ChannelId }
  /** For two buildings side by side. Without a channel, the first one that both ends share. */
  | { readonly type: 'link'; readonly from: number; readonly to: number; readonly channel?: ChannelId }
  | { readonly type: 'upgrade'; readonly corridor: number }
  /**
   * `unload` brings what the bot holds of one good to a building that takes it. `load` takes as much
   * of one good from a building as fits into the bot, set aside when it is ordered (D50, D55).
   */
  | { readonly type: 'load'; readonly structure: number; readonly resource: ResourceId }
  | { readonly type: 'unload'; readonly structure: number; readonly resource: ResourceId }
  | { readonly type: 'retool' }
) & { readonly staged?: boolean };

export const checkAll = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  checkJob(state, job, others) ?? checkOrder(state, job, others);

/**
 * Adds a job, checked but not paid yet. A planned one must fit in with everything that is ordered and
 * planned. An order looks only at other orders: the plan is a preview that may never be started.
 */
export function addJob(state: SimState, { staged = false, ...request }: JobOrder): string | { state: SimState; job: Job } {
  const others = openJobs(state);
  const base = { ...UNPAID, id: state.nextId, staged };
  let job: Job;
  if (request.type === 'link') {
    const [from, to] = [siteById(state, request.from, others), siteById(state, request.to, others)];
    const shared = from && to ? sharedResources(from.kind, to.kind)[0] : undefined;
    // One channel per corridor (D5). If nothing is shared, any channel gives the right refusal.
    job = { ...base, ...request, channel: request.channel ?? (shared ? resourceDef(shared).channel : 'solids') };
  } else if (request.type === 'build') {
    job = { ...base, ...request, facing: request.facing ?? 0 };
  } else if (request.type === 'unload') {
    job = { ...base, ...request, amount: null };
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

