import { clearances } from './clearance.ts';
import { CORRIDOR_TIERS, corridorCost, sharedResources } from './corridors.ts';
import { credit, funds, pay } from './economy.ts';
import { claimCost, distanceTechs, EXPANSION, structureCost } from './expansion.ts';
import { JOB_BASE_TICKS, JOB_PERCENT, TOOL_TIERS, toolTicks } from './fleet.ts';
import { distance, equals, neighbors, type Axial } from './hex.ts';
import {
  entries, resourceDef, scaleAmounts, sumAmounts, UNIT, type Amounts, type ResourceId,
} from './resources.ts';
import type { Corridor, Job, JobType, SimState, Structure } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';
import { techLabel, type TechId } from './techs.ts';
import {
  allowsTerrain, BOT_SIGHT, claimHex, depositAt, inMap, isClaimed, newStructure, ORIGIN,
  readSignal, reveal, sharesHex, structureById, structuresAt, survey, terrainAt,
} from './world.ts';

/** All a player is told about a gated deposit: neither what it is, nor what would read it (D16). */
export const UNREADABLE_SIGNAL = 'Unreadable Signal';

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
  /** Whole units, at today's prices. Paid when the job starts. */
  cost(state: SimState, job: J, others: readonly Job[]): Amounts;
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
): { kind: StructureKind; hex: Axial } | undefined {
  const found = structureById(state, id) ?? plannedBuild(others, id);
  if (!found) return undefined;
  return { kind: found.kind, hex: plannedMove(others, id)?.hex ?? found.hex };
}

const willBeClaimed = (state: SimState, hex: Axial, others: readonly Job[]): boolean =>
  isClaimed(state.map, hex) || others.some((j) => j.type === 'claim' && equals(j.hex, hex));

/** Whether a structure of this kind fits, counting what is planned there. */
export function hasRoomFor(
  state: SimState,
  hex: Axial,
  kind: StructureKind,
  others: readonly Job[] = openJobs(state),
): boolean {
  const planned = others.flatMap((j) => {
    if (j.type === 'build' && equals(j.hex, hex)) return [j.kind];
    if (j.type === 'relocate' && equals(j.hex, hex)) return [structureById(state, j.structure)!.kind];
    return [];
  });
  const present = structuresAt(state, hex).map((s) => s.kind);
  return ![...present, ...planned].some((k) => sharesHex(k) === sharesHex(kind));
}

function checkPlacement(state: SimState, hex: Axial, kind: StructureKind, others: readonly Job[]) {
  const terrain = terrainAt(state.map, hex);
  if (!terrain) return 'Outside the region';
  if (!willBeClaimed(state, hex, others)) return 'Claim this hex first';
  if (!hasRoomFor(state, hex, kind, others)) return 'This hex is taken';
  if (!allowsTerrain(kind, terrain.id)) return `Cannot stand on ${terrain.label}`;
  return undefined;
}

const missingTech = (state: SimState, tech: TechId | undefined): string | undefined =>
  tech && !state.techs.includes(tech) ? `Needs ${techLabel(tech)}` : undefined;

/** Structures ordered to move, not just planned to. They take no deliveries and do no work until then. */
export const packedStructures = (state: SimState): ReadonlySet<number> =>
  new Set(openJobs(state).flatMap((j) => (j.type === 'relocate' && !j.staged ? [j.structure] : [])));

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

/** Micro-units that moving a structure adds: a dearer place, and longer corridors. */
function relocationParts(state: SimState, { structure: id, hex }: JobOf<'relocate'>) {
  const structure = structureById(state, id)!;
  const place = (at: Axial) => scaleAmounts(structureCost(state, structure.kind, at), UNIT);
  const corridors = new Map<number, Amounts>();
  for (const c of state.corridors) {
    if (c.from !== id && c.to !== id) continue;
    const far = structureById(state, c.from === id ? c.to : c.from)!.hex;
    corridors.set(
      c.id, increase(corridorValue(structure.hex, far, c.tier), corridorValue(hex, far, c.tier)),
    );
  }
  return { own: increase(place(structure.hex), place(hex)), corridors };
}

const corridorById = (state: SimState, id: number): Corridor =>
  state.corridors.find((c) => c.id === id)!;

const RULES: { readonly [T in JobType]: JobRule<JobOf<T>> } = {
  scout: {
    check: (state, { hex }) => (inMap(state.map, hex) ? undefined : 'Outside the region'),
    site: (_, { hex }) => hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.scout,
    finish: (state, { hex }) => ({
      ...state, map: reveal(state.map, hex, BOT_SIGHT, state.techs),
    }),
  },

  signal: {
    check(state, { hex }) {
      if (survey(state.map, hex).kind !== 'unreadable') return 'There is no signal here';
      return state.techs.includes(depositAt(state.map, hex)!.tech) ? undefined : UNREADABLE_SIGNAL;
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
      if (!neighbors(hex).some((n) => willBeClaimed(state, n, others))) return 'Must touch your land';
      const reaches = ({ kind: k, hex: at }: { kind: StructureKind; hex: Axial }) =>
        distance(at, hex) <= (structureDef(k).claimRange ?? -1);
      const planned = others.some((j) => j.type === 'build' && reaches(j));
      if (!planned && !state.structures.some(reaches)) return 'Too far from a Claim Beacon';
      return distanceTechs(hex)
        .filter((gate) => gate.enforced)
        .map((gate) => missingTech(state, gate.tech))
        .find((reason) => reason !== undefined);
    },
    site: (_, { hex }) => hex,
    cost: (state, { hex }) => claimCost(state, hex),
    ticks: () => JOB_BASE_TICKS.claim,
    finish: (state, { hex }) => ({
      ...state,
      map: claimHex(state.map, hex, state.techs),
      expansion: { ...state.expansion, claims: state.expansion.claims + 1 },
    }),
  },

  build: {
    check: (state, { hex, kind }, others) => checkPlacement(state, hex, kind, others),
    site: (_, { hex }) => hex,
    cost: (state, { hex, kind }) => structureCost(state, kind, hex),
    ticks: (_, { kind }) => structureDef(kind).buildTicks,
    finish(state, { id, hex, kind, paid }) {
      const beacons = state.expansion.beacons + (EXPANSION.structures[kind] ? 1 : 0);
      const sight = structureDef(kind).claimRange ?? 0;
      return {
        ...state,
        map: reveal(state.map, hex, sight, state.techs),
        structures: byId([...state.structures, newStructure(id, kind, hex, {}, paid)]),
        expansion: { ...state.expansion, beacons },
      };
    },
  },

  relocate: {
    check(state, { structure: id, hex }, others) {
      const structure = structureById(state, id);
      if (!structure) return 'That structure is gone';
      if (plannedMove(others, id)) return 'Already being moved';
      return blockedByWaste(state, structure) ?? checkPlacement(state, hex, structure.kind, others);
    },
    site: (_, { hex }) => hex,
    cost(state, job) {
      const { own, corridors } = relocationParts(state, job);
      const micro = sumAmounts(own, ...corridors.values());
      return Object.fromEntries(entries(micro).map(([id, n]) => [id, n / UNIT]));
    },
    ticks: (state, job) => structureDef(structureById(state, job.structure)!.kind).buildTicks,
    finish(state, job) {
      const { structure: id, hex, paid } = job;
      const { own, corridors } = relocationParts(state, job);
      const moved: SimState = {
        ...state,
        structures: state.structures.map((s) =>
          s.id === id ? { ...s, hex, paid: sumAmounts(s.paid, own) } : s,
        ),
        corridors: state.corridors.map((c) => {
          const extra = corridors.get(c.id);
          return extra ? { ...c, paid: sumAmounts(c.paid, extra) } : c;
        }),
        map: reveal(
          state.map, hex, structureDef(structureById(state, id)!.kind).claimRange ?? 0, state.techs,
        ),
      };
      // A corridor may have been unlinked on the way. What was paid for it comes back.
      return credit(moved, increase(sumAmounts(own, ...corridors.values()), paid));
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

/** Whole units the job would cost if it started now. */
export const jobCost = (state: SimState, job: Job, others = openJobs(state)): Amounts =>
  ruleFor(job).cost(state, job, others);

/** Ticks of work once the bot is there, with today's tools. */
export const jobTicks = (state: SimState, job: Job, others = openJobs(state)): number =>
  toolTicks(ruleFor(job).ticks(state, job, others), JOB_PERCENT[job.type], state.tooling);

export const finishJob = (state: SimState, job: Job): SimState => ruleFor(job).finish(state, job);

/** Whole units of a cost that storage cannot cover right now. */
export function shortfall(state: SimState, cost: Amounts): Amounts {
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

/**
 * Takes the first job that can start now, and pays for it. Jobs that wait for land, structures
 * or materials are passed over, so one of them never holds up the rest.
 */
export function startNextJob(state: SimState): { state: SimState; job: Job } | undefined {
  for (const job of state.jobs) {
    if (job.staged || checkJob(state, job, []) !== undefined || isBusy(state, job)) continue;
    const paid = scaleAmounts(jobCost(state, job, []), UNIT);
    const after = pay(state, paid);
    if (!after) continue;
    const started = { ...job, paid, remainingTicks: jobTicks(state, job, []) };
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
  return credit(
    {
      ...state,
      jobs: state.jobs.filter((j) => !dropped.has(j.id)),
      bots: state.bots.map((b) => (b.job && dropped.has(b.job.id) ? { ...b, job: null } : b)),
    },
    sumAmounts(...open.map((j) => j.paid)),
  );
}
