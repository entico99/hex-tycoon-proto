import { linkGoods, type Keeps } from './accepts.ts';
import { clearances } from './clearance.ts';
import { CORRIDOR_TIERS, corridorCost, sharedResources } from './corridors.ts';
import { firstInTheWay, resolveCrossings } from './crossings.ts';
import { credit, funds, pay, refund } from './economy.ts';
import { claimEu, purseOf, settle, strainOf, type Strain } from './expansion.ts';
import { JOB_BASE_TICKS, JOB_PERCENT, TOOL_TIERS, toolTicks } from './fleet.ts';
import { crosses, distance, equals, neighbors, type Axial } from './hex.ts';
import {
  entries, resourceDef, scaleAmounts, sumAmounts, UNIT, type Amounts, type ResourceId,
} from './resources.ts';
import { scoutRange } from './recon.ts';
import type { Corridor, Job, JobType, SimState, Structure } from './state.ts';
import { structureDef } from './structures.ts';
import { techLabel, type TechId } from './techs.ts';
import {
  allowsTerrain, buildingAt, claimHex, depositAt, hexesOf, inMap, isClaimed, isNearClaim,
  newStructure, ORIGIN, readSignal, revealAround, structureById, survey, terrainAt,
} from './world.ts';

/** All a player is told about a gated deposit: neither what it is, nor what would read it (D16). */
export const UNREADABLE_SIGNAL = 'Unreadable Signal';

/** Whether the technology for a signal is there, so that scanning it again would read it. */
export const canReadSignal = ({ map, techs }: SimState, hex: Axial): boolean =>
  survey(map, hex).kind === 'unreadable' && techs.includes(depositAt(map, hex)!.tech);

type JobOf<T extends JobType> = Extract<Job, { type: T }>;

/**
 * How one kind of job works. `check` says why a job is not possible, or undefined if it is.
 * `others` are the jobs that count as done: the rest of the queue when a job is ordered, so
 * plans can build on plans, and none when the job starts, so that everything must be real.
 */
interface JobRule<J extends Job> {
  check(state: SimState, job: J, others: readonly Job[]): string | undefined;
  /** Where the bot has to stand. */
  site(state: SimState, job: J, others: readonly Job[]): Axial;
  /** At today's prices, paid when the job starts: whole units, or EU. */
  cost(state: SimState, job: J, others: readonly Job[]): Amounts | number;
  /** Base ticks, before job type and tools. */
  ticks(state: SimState, job: J, others: readonly Job[]): number;
  finish(state: SimState, job: J): SimState;
}

const FREE: Amounts = {};

/** Every job that is not finished: those the bots are on, then the queue. */
export const openJobs = (state: SimState): Job[] => [
  ...state.bots.flatMap((bot) => (bot.job ? [bot.job] : [])),
  ...state.jobs,
];

const plannedBuild = (others: readonly Job[], id: number) =>
  others.find((j): j is JobOf<'build'> => j.type === 'build' && j.id === id);

const plannedMove = (others: readonly Job[], id: number) =>
  others.find((j): j is JobOf<'relocate'> => j.type === 'relocate' && j.structure === id);

/** A structure, or one that is planned. A build job passes its id on to its structure. */
export function siteById(
  state: SimState,
  id: number,
  others: readonly Job[],
): (Keeps & { readonly id: number; readonly hex: Axial }) | undefined {
  const found = structureById(state, id) ?? plannedBuild(others, id);
  if (!found) return undefined;
  const { kind } = found;
  const hex = plannedMove(others, id)?.hex ?? found.hex;
  return 'stock' in found ? { id, kind, hex, stores: found.stores, stock: found.stock } : { id, kind, hex };
}

/** Every building, where it will stand once these jobs are done. */
const sitesOf = (state: SimState, others: readonly Job[]) =>
  [...state.structures, ...others.filter((j) => j.type === 'build')].map((s) => siteById(state, s.id, others)!);

const nameOf = ({ kind }: Keeps): string => structureDef(kind).label;

/**
 * Reasons to refuse an order that would be fine later on. A job already in the queue is never
 * dropped for these: its corridor is joined or cut when it is done, and shows what stops it.
 */
export function checkOrder(state: SimState, job: Job, others: readonly Job[]): string | undefined {
  if (job.type === 'link') {
    const [from, to] = [siteById(state, job.from, others)!, siteById(state, job.to, others)!];
    if (linkGoods(from, to, job.channel).length === 0) {
      const [site, good] = to.stores ? [to, to.stores] : [from, from.stores!];
      return `This ${nameOf(site)} stores only ${resourceDef(good).label}`;
    }
    const blocker = firstInTheWay(from.hex, to.hex, sitesOf(state, others));
    return blocker && `${nameOf(blocker)} is in the way`;
  }
  if (job.type !== 'relocate') return undefined;
  const sites = sitesOf(state, [...others, job]);
  const at = new Map(sites.map((s) => [s.id, s.hex]));
  for (const { from, to } of state.corridors) {
    if (from !== job.structure && to !== job.structure) continue;
    const blocker = firstInTheWay(at.get(from)!, at.get(to)!, sites);
    if (blocker) return `${nameOf(blocker)} would be in the way of a corridor`;
  }
  return undefined;
}

/** Corridors across a hex, ordered ones included, that do not start or end at this structure. */
function corridorsAcross(state: SimState, hex: Axial, id: number, others: readonly Job[]) {
  const at = new Map(sitesOf(state, others).map((s) => [s.id, s]));
  return [...state.corridors, ...others.filter((j) => j.type === 'link')].flatMap((c) => {
    const [from, to] = [at.get(c.from), at.get(c.to)];
    if (!from || !to || from.id === id || to.id === id || !crosses(from.hex, to.hex, hex)) return [];
    return [{ from, to, channel: c.channel, ordered: 'type' in c }];
  });
}

/** How many corridors a new building would join (D24). */
export const joinsAt = (state: SimState, hex: Axial): number =>
  corridorsAcross(state, hex, state.nextId, openJobs(state)).length;

/** A corridor that goods could not pass on through this structure has to go first (D24). */
function checkCrossings(state: SimState, hex: Axial, site: Keeps & { id: number }, others: readonly Job[]) {
  const linked = (from: number, to: number, channel: string) =>
    state.corridors.some((c) => c.channel === channel && c.from === from && c.to === to);
  const blocker = corridorsAcross(state, hex, site.id, others).find(
    ({ from, to, channel }) =>
      linkGoods(from, site, channel).length === 0 || linkGoods(site, to, channel).length === 0 ||
      linked(site.id, from.id, channel) || linked(to.id, site.id, channel),
  );
  if (!blocker) return undefined;
  const name = (s: Keeps & { hex: Axial }) => `${nameOf(s)} (${s.hex.q},${s.hex.r})`;
  const way = `${name(blocker.from)} → ${name(blocker.to)}`;
  return blocker.ordered ? `Cancel the link ${way} first` : `Unlink ${way} first`;
}

const willBeClaimed = (state: SimState, hex: Axial, others: readonly Job[]): boolean =>
  isClaimed(state.map, hex) || others.some((j) => j.type === 'claim' && equals(j.hex, hex));

/** Whether nothing stands on a hex, and nothing is planned there. */
export const hasRoom = (state: SimState, hex: Axial, others: readonly Job[] = openJobs(state)): boolean =>
  !buildingAt(state, hex) &&
  !others.some((j) => (j.type === 'build' || j.type === 'relocate') && equals(j.hex, hex));

function checkPlacement(
  state: SimState, hex: Axial, site: Keeps & { id: number }, others: readonly Job[],
): string | undefined {
  const { kind } = site;
  const terrain = terrainAt(state.map, hex);
  if (!terrain) return 'Outside the region';
  if (!willBeClaimed(state, hex, others)) return 'Claim this hex first';
  if (!hasRoom(state, hex, others)) return 'This hex is taken';
  if (!allowsTerrain(kind, terrain.id)) return `Cannot stand on ${terrain.label}`;
  return checkCrossings(state, hex, site, others);
}

const missingTech = (state: SimState, tech: TechId | undefined): string | undefined =>
  tech && !state.techs.includes(tech) ? `Needs ${techLabel(tech)}` : undefined;

/**
 * Structures about to move. They take no deliveries and do no work until then, so waste cannot hold
 * them up (D14). One that still waits for land or materials works on: it may be what brings them.
 */
export function packedStructures(state: SimState): ReadonlySet<number> {
  const moving = state.bots.flatMap(({ job }) => (job?.type === 'relocate' ? [job.structure] : []));
  const ready = state.jobs.flatMap((job) => {
    if (job.type !== 'relocate' || job.staged) return [];
    const canStand = checkPlacement(state, job.hex, structureById(state, job.structure)!, []) === undefined;
    return canStand && isCovered(quoteJob(state, job, [])) ? [job.structure] : [];
  });
  return new Set([...moving, ...ready]);
}

/** Everything a corridor of this tier costs between two hexes, in micro-units. */
export const corridorValue = (from: Axial, to: Axial, tier: number): Amounts =>
  scaleAmounts(
    sumAmounts(...CORRIDOR_TIERS.slice(0, tier + 1).map((_, t) => corridorCost(from, to, t))),
    UNIT,
  );

/** What `now` costs more than `before`. Never negative. */
const increase = (before: Amounts, now: Amounts): Amounts =>
  Object.fromEntries(
    entries(now).flatMap(([id, n]) => (n > (before[id] ?? 0) ? [[id, n - (before[id] ?? 0)]] : [])),
  );

/** Micro-units that moving a structure adds to each of its corridors that gets longer. */
function relocationParts(state: SimState, { structure: id, hex }: JobOf<'relocate'>) {
  const structure = structureById(state, id)!;
  const corridors = new Map<number, Amounts>();
  for (const c of state.corridors) {
    if (c.from !== id && c.to !== id) continue;
    const far = structureById(state, c.from === id ? c.to : c.from)!.hex;
    corridors.set(
      c.id, increase(corridorValue(structure.hex, far, c.tier), corridorValue(hex, far, c.tier)),
    );
  }
  return corridors;
}

const corridorById = (state: SimState, id: number): Corridor =>
  state.corridors.find((c) => c.id === id)!;

/** Bots work within reach of claimed land. Land that will be claimed counts for plans (D20). */
function checkReach(state: SimState, hex: Axial, others: readonly Job[]): string | undefined {
  const range = scoutRange(state);
  const near =
    isNearClaim(state.map, hex, range) ||
    others.some((j) => j.type === 'claim' && distance(j.hex, hex) <= range);
  return near ? undefined : `Too far: bots scout up to ${range} hexes from your land`;
}

const RULES: { readonly [T in JobType]: JobRule<JobOf<T>> } = {
  scout: {
    check: (state, { hex }, others) =>
      inMap(state.map, hex) ? checkReach(state, hex, others) : 'Outside the region',
    site: (_, { hex }) => hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.scout,
    finish: (state, { hex }) => ({ ...state, map: revealAround(state, hex) }),
  },

  signal: {
    check(state, { hex }, others) {
      if (survey(state.map, hex).kind !== 'unreadable') return 'There is no signal here';
      if (!canReadSignal(state, hex)) return UNREADABLE_SIGNAL;
      return checkReach(state, hex, others);
    },
    site: (_, { hex }) => hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.signal,
    finish: (state, { hex }) => ({ ...state, map: readSignal(state.map, hex) }),
  },

  claim: {
    check(state, { hex }, others) {
      const { kind } = survey(state.map, hex);
      if (kind === 'outside') return 'Outside the region';
      if (isClaimed(state.map, hex)) return 'Already yours';
      if (kind === 'fog') return 'Not explored yet';
      if (kind === 'unreadable') return UNREADABLE_SIGNAL;
      if (willBeClaimed(state, hex, others)) return 'Already being claimed';
      const touches = neighbors(hex).some((n) => willBeClaimed(state, n, others));
      return touches ? undefined : 'Must touch your land';
    },
    site: (_, { hex }) => hex,
    cost: (state, { hex }) => claimEu(state, hex),
    ticks: () => JOB_BASE_TICKS.claim,
    finish: (state, { hex }) => ({
      ...state,
      map: claimHex(state.map, hex, state.techs),
      expansion: { ...state.expansion, claims: state.expansion.claims + 1 },
    }),
  },

  build: {
    check: (state, job, others) => checkPlacement(state, job.hex, job, others),
    site: (_, { hex }) => hex,
    cost: (_, { kind }) => structureDef(kind).cost,
    ticks: (_, { kind }) => structureDef(kind).buildTicks,
    finish: (state, { id, hex, kind, paid }) => ({
      ...state,
      structures: byId([...state.structures, newStructure(id, kind, hex, {}, paid)]),
    }),
  },

  relocate: {
    check(state, { structure: id, hex }, others) {
      const structure = structureById(state, id);
      if (!structure) return 'That structure is gone';
      if (plannedMove(others, id)) return 'Already being moved';
      return blockedByWaste(state, structure) ?? checkPlacement(state, hex, structure, others);
    },
    site: (_, { hex }) => hex,
    cost(state, job) {
      const micro = sumAmounts(...relocationParts(state, job).values());
      return Object.fromEntries(entries(micro).map(([id, n]) => [id, n / UNIT]));
    },
    ticks: (state, job) => structureDef(structureById(state, job.structure)!.kind).buildTicks,
    finish(state, job) {
      const { structure: id, hex, paid } = job;
      const corridors = relocationParts(state, job);
      const moved: SimState = {
        ...state,
        structures: state.structures.map((s) => (s.id === id ? { ...s, hex } : s)),
        corridors: state.corridors.map((c) => {
          const extra = corridors.get(c.id);
          return extra ? { ...c, paid: sumAmounts(c.paid, extra) } : c;
        }),
      };
      // A corridor may have been unlinked on the way. What was paid for it comes back.
      return credit(moved, increase(sumAmounts(...corridors.values()), paid));
    },
  },

  link: {
    check(state, { from, to, channel }, others) {
      const [source, target] = [siteById(state, from, others), siteById(state, to, others)];
      if (!source || !target) return 'That structure is gone';
      if (from === to) return 'Pick another structure';
      if (sharedResources(source.kind, target.kind, channel).length === 0) {
        return `${structureDef(target.kind).label} takes nothing from here`;
      }
      const same = (c: { from: number; to: number; channel: string }) =>
        c.channel === channel &&
        ((c.from === from && c.to === to) || (c.from === to && c.to === from));
      if (state.corridors.some(same) || others.some((j) => j.type === 'link' && same(j))) {
        return 'Already linked';
      }
      return undefined;
    },
    site: (state, { from }, others) => siteById(state, from, others)!.hex,
    cost(state, { from, to }, others) {
      return corridorCost(siteById(state, from, others)!.hex, siteById(state, to, others)!.hex, 0);
    },
    ticks(state, { from, to }, others) {
      const [a, b] = [siteById(state, from, others)!.hex, siteById(state, to, others)!.hex];
      return JOB_BASE_TICKS.corridorPerHex * distance(a, b);
    },
    finish: (state, { id, from, to, channel, paid }) => ({
      ...state,
      structures: state.structures.map((s) =>
        s.cutOff && (s.id === from || s.id === to) ? { ...s, cutOff: false } : s,
      ),
      corridors: byId([
        ...state.corridors, { id, from, to, channel, tier: 0, paid, flow: 0, status: 'idle' },
      ]),
    }),
  },

  upgrade: {
    check(state, { corridor: id }, others) {
      const corridor = corridorById(state, id);
      if (!corridor) return 'That corridor is gone';
      if (!CORRIDOR_TIERS[corridor.tier + 1]) return 'Already the best tier';
      const planned = others.some((j) => j.type === 'upgrade' && j.corridor === id);
      return planned ? 'Already being upgraded' : undefined;
    },
    site: (state, { corridor }) => structureById(state, corridorById(state, corridor).from)!.hex,
    cost(state, { corridor: id }) {
      const { from, to, tier } = corridorById(state, id);
      return corridorCost(structureById(state, from)!.hex, structureById(state, to)!.hex, tier + 1);
    },
    ticks(state, { corridor: id }) {
      const { from, to } = corridorById(state, id);
      const length = distance(structureById(state, from)!.hex, structureById(state, to)!.hex);
      return JOB_BASE_TICKS.corridorPerHex * length;
    },
    finish: (state, { corridor, paid }) => ({
      ...state,
      corridors: state.corridors.map((c) =>
        c.id === corridor ? { ...c, tier: c.tier + 1, paid: sumAmounts(c.paid, paid) } : c,
      ),
    }),
  },

  retool: {
    check(state, _, others) {
      const tier = TOOL_TIERS[state.tooling + 1];
      if (!tier) return 'Already the best tools';
      if (others.some((j) => j.type === 'retool')) return 'Already being upgraded';
      return missingTech(state, tier.tech);
    },
    // At the oldest yard, where the materials are.
    site: (state) => state.structures.find((s) => structureDef(s.kind).bank)?.hex ?? ORIGIN,
    cost: (state) => TOOL_TIERS[state.tooling + 1]!.cost,
    ticks: () => JOB_BASE_TICKS.retool,
    finish: (state) => ({ ...state, tooling: state.tooling + 1 }),
  },
};

const byId = <T extends { readonly id: number }>(list: T[]): T[] =>
  list.sort((a, b) => a.id - b.id);

const ruleFor = (job: Job) => RULES[job.type] as JobRule<Job>;

/** D14: why waste keeps a structure where it is. */
export function blockedByWaste(state: SimState, structure: Structure): string | undefined {
  const [blocker] = clearances(state, structure);
  return blocker && `Must be empty of ${resourceDef(blocker.resource).label} first`;
}

export const checkJob = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  ruleFor(job).check(state, job, others);

export const jobSite = (state: SimState, job: Job, others = openJobs(state)): Axial =>
  ruleFor(job).site(state, job, others);

/** What a job would take if it started now. */
export interface Quote {
  /** The budget in EU, or null for a job with a fixed price. */
  readonly eu: number | null;
  /** Whole EU it takes from the bank. */
  readonly fromBank: number;
  /** Whole units it takes from storage. */
  readonly pays: Amounts;
  /** Whole units that are missing from a fixed price. */
  readonly short: Amounts;
  readonly shortEu: number;
}

export function quoteJob(state: SimState, job: Job, others = openJobs(state)): Quote {
  const cost = ruleFor(job).cost(state, job, others);
  if (typeof cost !== 'number') {
    return { eu: null, fromBank: 0, pays: cost, short: shortfall(state, cost), shortEu: 0 };
  }
  const { fromBank, pays, short } = settle(cost, purseOf(state));
  return { eu: cost, fromBank, pays, short: {}, shortEu: short };
}

const isCovered = ({ short, shortEu }: Quote): boolean =>
  shortEu === 0 && entries(short).length === 0;

/** Ticks of work once the bot is there, with today's tools. */
export const jobTicks = (state: SimState, job: Job, others = openJobs(state)): number =>
  toolTicks(ruleFor(job).ticks(state, job, others), JOB_PERCENT[job.type], state.tooling);

export function finishJob(state: SimState, job: Job): SimState {
  const done = ruleFor(job).finish(state, job);
  if (done.structures === state.structures && done.corridors === state.corridors) return done;
  const { state: clear, cut, spliced } = resolveCrossings(done);
  // A corridor that is gone takes jobs about it along.
  return cut + spliced > 0 ? pruneJobs(clear) : clear;
}

/** Whole units of a cost that storage cannot cover right now. */
function shortfall(state: SimState, cost: Amounts): Amounts {
  const held = funds(state);
  const missing: Partial<Record<ResourceId, number>> = {};
  for (const [id, n] of entries(cost)) {
    const gap = Math.ceil((n * UNIT - (held[id] ?? 0)) / UNIT);
    if (gap > 0) missing[id] = gap;
  }
  return missing;
}

/** Structures whose place a job depends on. */
function touches(state: SimState, job: Job): number[] {
  if (job.type === 'link') return [job.from, job.to];
  if (job.type === 'relocate') return [job.structure];
  if (job.type !== 'upgrade') return [];
  const { from, to } = corridorById(state, job.corridor);
  return [from, to];
}

/** Whether another bot is moving a structure this job needs to stay put, or the other way round. */
const isBusy = (state: SimState, job: Job): boolean =>
  state.bots.some(
    ({ job: active }) =>
      active !== null &&
      (active.type === 'relocate' || job.type === 'relocate') &&
      touches(state, active).some((id) => touches(state, job).includes(id)),
  );

/** Why a job in the queue has not started. */
export type Wait =
  | { readonly type: 'planned' | 'next' | 'earlier-job' | 'other-bot' }
  /** Storage or the bank does not hold the price yet. */
  | { readonly type: 'materials'; readonly quote: Quote }
  | { readonly type: 'blocked'; readonly reason: string };

/** The same questions startNextJob asks, answered for the player. */
export function waitOf(state: SimState, job: Job): Wait {
  if (job.staged) return { type: 'planned' };
  const reason = checkJob(state, job, []);
  if (reason !== undefined) {
    // Fine once the rest of the queue is done, or stuck on something else, such as waste (D14).
    const others = openJobs(state).filter((j) => j !== job);
    return checkJob(state, job, others) ? { type: 'blocked', reason } : { type: 'earlier-job' };
  }
  if (isBusy(state, job)) return { type: 'other-bot' };
  const quote = quoteJob(state, job, []);
  return isCovered(quote) ? { type: 'next' } : { type: 'materials', quote };
}

/**
 * Takes the first job that can start now, and pays for it. Jobs that wait for land, structures
 * or materials are passed over, so one of them never holds up the rest.
 */
export function startNextJob(state: SimState): { state: SimState; job: Job } | undefined {
  for (const job of state.jobs) {
    if (job.staged || checkJob(state, job, []) !== undefined || isBusy(state, job)) continue;
    const quote = quoteJob(state, job, []);
    if (!isCovered(quote)) continue;
    const paid = scaleAmounts(quote.pays, UNIT);
    const paidEu = quote.fromBank * UNIT;
    const { expansion } = state;
    const after = {
      ...pay(state, paid)!, expansion: { ...expansion, bankedEu: expansion.bankedEu - paidEu },
    };
    const started = { ...job, paid, paidEu, remainingTicks: jobTicks(state, job, []) };
    return { state: { ...after, jobs: state.jobs.filter((j) => j !== job) }, job: started };
  }
  return undefined;
}

/**
 * Drops jobs that can no longer happen, for example a corridor to a building that was cancelled,
 * and returns what was paid for them. A job stays only if it holds up together with jobs that
 * hold up themselves, so two jobs cannot keep each other alive.
 */
export function pruneJobs(state: SimState): SimState {
  let open = openJobs(state);
  const kept: Job[] = [];
  for (let found = true; found; ) {
    found = false;
    open = open.filter((job) => {
      if (checkJob(state, job, kept) !== undefined) return true;
      kept.push(job);
      found = true;
      return false;
    });
  }
  if (open.length === 0) return state;
  const dropped = new Set(open.map((j) => j.id));
  return refund(
    {
      ...state,
      jobs: state.jobs.filter((j) => !dropped.has(j.id)),
      bots: state.bots.map((b) => (b.job && dropped.has(b.job.id) ? { ...b, job: null } : b)),
    },
    open,
  );
}

/** A hex the player could claim next, and how its price sits with what there is. */
export interface FrontierHex {
  readonly hex: Axial;
  readonly eu: number;
  readonly strain: Strain;
}

/** Everything that can be claimed now, or once claims in the queue are done. */
export function claimFrontier(state: SimState): FrontierHex[] {
  const others = openJobs(state);
  const purse = purseOf(state);
  const job = { id: 0, type: 'claim', staged: false, paid: FREE, paidEu: 0, remainingTicks: 0 } as const;
  return hexesOf(state.map).flatMap((hex) => {
    if (checkJob(state, { ...job, hex }, others) !== undefined) return [];
    const eu = claimEu(state, hex);
    return [{ hex, eu, strain: strainOf(settle(eu, purse), purse) }];
  });
}
