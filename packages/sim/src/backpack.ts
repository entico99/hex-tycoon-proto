import { BACKPACK_UNITS } from './fleet.ts';
import type { Axial } from './hex.ts';
import { jobSite } from './jobs.ts';
import { entries, sumAmounts, totalOf, UNIT, type Amounts } from './resources.ts';
import type { Job, SimState, Source } from './state.ts';
import { structureById } from './world.ts';

/**
 * What a bot carries for its job (D31). Goods are set aside at their sources when a job is ordered
 * (D45), and move from `sources` to `carried` to `delivered`.
 */
const CAPACITY = BACKPACK_UNITS * UNIT;

export interface Load {
  /** The goods of this trip, in micro-units: what it carries, and what it still fetches. */
  readonly goods: Amounts;
  /** Counted from 1. */
  readonly trip: number;
  readonly trips: number;
}

/** What a bot takes along from here on until its backpack is full, and what stays behind. */
function fill(sources: readonly Source[], room: number): { taken: Source[]; rest: Source[] } {
  const taken: Source[] = [];
  const rest: Source[] = [];
  for (const source of sources) {
    const amount = Math.min(room, source.amount);
    room -= amount;
    if (amount > 0) taken.push({ ...source, amount });
    if (amount < source.amount) rest.push({ ...source, amount: source.amount - amount });
  }
  return { taken, rest };
}

const goodsOf = (sources: readonly Source[]): Amounts =>
  sumAmounts(...sources.map((s) => ({ [s.resource]: s.amount })));

const roomIn = ({ carried }: Job): number => Math.max(0, CAPACITY - totalOf(carried));

/** The trip a job is on, or undefined if there is nothing left to bring. */
export function loadOf(job: Job): Load | undefined {
  const left = totalOf(job.carried) + totalOf(goodsOf(job.sources));
  if (left === 0) return undefined;
  const done = Math.floor(totalOf(job.delivered) / CAPACITY);
  return {
    goods: sumAmounts(job.carried, goodsOf(fill(job.sources, roomIn(job)).taken)),
    trip: done + 1, trips: done + Math.ceil(left / CAPACITY),
  };
}

/** How often a bot has to walk for this. */
export const tripsFor = (paid: Amounts): number => Math.ceil(totalOf(paid) / CAPACITY);

export type Stage = 'fetching' | 'bringing' | 'working';

/** A bot goes on from source to source until its backpack is full or nothing is left to fetch. */
export const stageOf = (job: Job): Stage =>
  job.sources.length > 0 && roomIn(job) > 0 ? 'fetching' : entries(job.carried).length > 0 ? 'bringing' : 'working';

/** Where the bot has to be for the next thing it does. */
export const goalOf = (state: SimState, job: Job): Axial =>
  (stageOf(job) === 'fetching' ? structureById(state, job.sources[0]!.from!)?.hex : undefined) ?? jobSite(state, job, []);

/** Fills the backpack at the next source, or empties it at the site. */
export function handleLoad(job: Job): Job {
  if (stageOf(job) !== 'fetching') return { ...job, carried: {}, delivered: sumAmounts(job.delivered, job.carried) };
  const { from } = job.sources[0]!;
  const { taken, rest } = fill(job.sources.filter((s) => s.from === from), roomIn(job));
  return {
    ...job, carried: sumAmounts(job.carried, goodsOf(taken)), sources: [...rest, ...job.sources.filter((s) => s.from !== from)],
  };
}

/** Whether the backpack holds something that belongs to no job, and one more load does not fit. */
export const isPackFull = (cargo: Amounts, more: Amounts): boolean => totalOf(cargo) + totalOf(more) > CAPACITY;
