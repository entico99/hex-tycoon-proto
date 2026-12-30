import { isBank } from './economy.ts';
import { BACKPACK_UNITS } from './fleet.ts';
import { distance, hexKey, type Axial } from './hex.ts';
import { jobSite } from './jobs.ts';
import { haulSteps } from './paths.ts';
import { entries, UNIT, type Amounts, type ResourceId } from './resources.ts';
import type { Job, SimState } from './state.ts';

/**
 * What a bot carries (D31). Goods leave storage when a job is ordered, and `paid` holds them until
 * it is done. Here is only where they are on their way, so a refund never depends on it.
 */
const CAPACITY = BACKPACK_UNITS * UNIT;

const total = (amounts: Amounts): number => entries(amounts).reduce((sum, [, n]) => sum + n, 0);

/** Micro-units that still have to get to the site, those in the backpack included. */
const missing = ({ paid, delivered }: Job): number => total(paid) - delivered;

export interface Load {
  /** The goods of this trip, in micro-units. */
  readonly goods: Amounts;
  /** Counted from 1. */
  readonly trip: number;
  readonly trips: number;
}

/** The trip a job is on, or undefined once everything is at the site. */
export function loadOf(job: Job): Load | undefined {
  if (missing(job) <= 0) return undefined;
  const from = job.delivered;
  const to = from + (job.carried || Math.min(CAPACITY, missing(job)));
  const goods: Partial<Record<ResourceId, number>> = {};
  let at = 0;
  for (const [id, n] of entries(job.paid)) {
    const part = Math.min(at + n, to) - Math.max(at, from);
    if (part > 0) goods[id] = part;
    at += n;
  }
  return { goods, trip: Math.floor(from / CAPACITY) + 1, trips: tripsFor(job.paid) };
}

/** How often a bot has to walk for this. */
export const tripsFor = (paid: Amounts): number => Math.ceil(total(paid) / CAPACITY);

export type Stage = 'fetching' | 'bringing' | 'working';

export const stageOf = (job: Job): Stage =>
  missing(job) <= 0 ? 'working' : job.carried > 0 ? 'bringing' : 'fetching';

/**
 * The yard to load at: the nearest to the site that keeps these goods, else the nearest of all. One
 * that no claimed path joins to the site does not count (D39).
 */
export function yardFor(state: SimState, job: Job): Axial {
  const site = jobSite(state, job, []);
  const good = entries(loadOf(job)?.goods ?? {})[0]?.[0];
  const steps = haulSteps(state.map, site);
  const banks = state.structures.filter((s) => isBank(s) && steps.has(hexKey(s.hex)));
  const keeps = banks.filter((s) => s.stores === good);
  const [nearest] = (keeps.length > 0 ? keeps : banks)
    .sort((a, b) => distance(a.hex, site) - distance(b.hex, site) || a.id - b.id);
  return nearest?.hex ?? site;
}

/** Where the bot has to be for the next thing it does. */
export const goalOf = (state: SimState, job: Job): Axial =>
  stageOf(job) === 'fetching' ? yardFor(state, job) : jobSite(state, job, []);

/** Fills the backpack at a yard, or empties it at the site. */
export const handleLoad = (job: Job): Job =>
  job.carried > 0
    ? { ...job, carried: 0, delivered: job.delivered + job.carried }
    : { ...job, carried: Math.min(CAPACITY, missing(job)) };
