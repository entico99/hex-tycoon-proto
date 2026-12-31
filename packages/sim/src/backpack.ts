import { BACKPACK_SLOTS } from './fleet.ts';
import type { Axial } from './hex.ts';
import { jobSite } from './jobs.ts';
import { entries, lessAmounts, sumAmounts, totalOf, type Amounts, type ResourceId } from './resources.ts';
import { roomInSlots, slotsTaken, stacksIn, type Stack } from './stacks.ts';
import type { Bot, Job, SimState, Source } from './state.ts';
import { structureById } from './world.ts';

/*
 * What a bot carries for its job (D31). Goods are set aside at their sources when a job is ordered
 * (D45), and move from `sources` to `carried` to `delivered`. `beside` is what else is in the
 * backpack: it takes slots too (D48).
 */

export interface Load {
  /** The goods of this trip, in micro-units: what it carries, and what it still fetches. */
  readonly goods: Amounts;
  /** Counted from 1. */
  readonly trip: number;
  readonly trips: number;
}

const goodsOf = (sources: readonly Source[]): Amounts =>
  sumAmounts(...sources.map((s) => ({ [s.resource]: s.amount })));

/**
 * What takes slots in the backpack of a bot and is not for the job it is on: goods that belong to no
 * job, and those set aside in it for orders. So a cancelled order always finds its place again.
 */
export const packBeside = (state: SimState, bot: Bot): Amounts => sumAmounts(
  bot.cargo, ...(bot === state.bots[0] ? state.jobs.map((j) => goodsOf(j.sources.filter((s) => s.from === null))) : []),
);

/** One slot of a backpack. `reserved` of the `amount` are for a job, in micro-units. */
export interface PackSlot extends Stack {
  readonly reserved: number;
}

/** What lies in the slots of a bot, with what orders and its job have set aside there first (D50). */
export function packSlots(state: SimState, bot: Bot): PackSlot[] {
  const held = sumAmounts(packBeside(state, bot), bot.job?.carried ?? {});
  const reserved = { ...lessAmounts(held, bot.cargo) } as Partial<Record<ResourceId, number>>;
  return stacksIn(BACKPACK_SLOTS, held).map((slot) => {
    if (slot.resource === null) return { ...slot, reserved: 0 };
    const part = Math.min(slot.amount, reserved[slot.resource] ?? 0);
    reserved[slot.resource] = (reserved[slot.resource] ?? 0) - part;
    return { ...slot, reserved: part };
  });
}

/** What a bot takes along from here on until its backpack is full, and what stays behind. */
function fill(sources: readonly Source[], held: Amounts): { taken: Source[]; rest: Source[] } {
  const taken: Source[] = [];
  const rest: Source[] = [];
  for (const source of sources) {
    const amount = Math.min(roomInSlots(BACKPACK_SLOTS, held, source.resource), source.amount);
    held = sumAmounts(held, { [source.resource]: amount });
    if (amount > 0) taken.push({ ...source, amount });
    if (amount < source.amount) rest.push({ ...source, amount: source.amount - amount });
  }
  return { taken, rest };
}

/** Whether the next source has nothing that still fits. */
const isFull = ({ sources, carried }: Job, beside: Amounts): boolean =>
  sources.length > 0 && roomInSlots(BACKPACK_SLOTS, sumAmounts(beside, carried), sources[0]!.resource) === 0;

/** Whether a job cannot go on, because something else fills the backpack. */
export const hasNoRoom = (job: Job, beside: Amounts): boolean =>
  entries(job.carried).length === 0 && isFull(job, beside);

/** How often a bot has to walk for this. */
export const tripsFor = (goods: Amounts, beside: Amounts = {}): number =>
  Math.ceil(slotsTaken(goods) / Math.max(1, BACKPACK_SLOTS - slotsTaken(beside)));

/** The trip a job is on, or undefined if there is nothing left to bring. */
export function loadOf(job: Job, beside: Amounts = {}): Load | undefined {
  const waiting = goodsOf(job.sources);
  if (totalOf(job.carried) + totalOf(waiting) === 0) return undefined;
  const { taken, rest } = fill(job.sources, sumAmounts(beside, job.carried));
  const left = 1 + tripsFor(goodsOf(rest), beside);
  const trips = Math.max(left, tripsFor(job.paid, beside));
  return { goods: sumAmounts(job.carried, goodsOf(taken)), trip: trips - left + 1, trips };
}

export type Stage = 'fetching' | 'bringing' | 'working';

/**
 * A bot goes on from source to source until its backpack is full or nothing is left to fetch. An
 * order to load ends there: its goods are for the bot itself (D55).
 */
export const stageOf = (job: Job, beside: Amounts = {}): Stage =>
  job.sources.length > 0 && !isFull(job, beside) ? 'fetching'
    : job.type !== 'load' && entries(job.carried).length > 0 ? 'bringing' : 'working';

/** Where the bot has to be for the next thing it does. */
export const goalOf = (state: SimState, job: Job, beside: Amounts = {}): Axial =>
  (stageOf(job, beside) === 'fetching' ? structureById(state, job.sources[0]!.from!)?.hex : undefined) ?? jobSite(state, job, []);

/** Fills the backpack at the next source, or empties it at the site. */
export function handleLoad(job: Job, beside: Amounts = {}): Job {
  if (stageOf(job, beside) !== 'fetching') return { ...job, carried: {}, delivered: sumAmounts(job.delivered, job.carried) };
  const { from } = job.sources[0]!;
  const { taken, rest } = fill(job.sources.filter((s) => s.from === from), sumAmounts(beside, job.carried));
  return {
    ...job, carried: sumAmounts(job.carried, goodsOf(taken)), sources: [...rest, ...job.sources.filter((s) => s.from !== from)],
  };
}

/** Whether goods do not fit into a backpack beside what it holds. */
export const isPackFull = (held: Amounts, more: Amounts): boolean => slotsTaken(sumAmounts(held, more)) > BACKPACK_SLOTS;
