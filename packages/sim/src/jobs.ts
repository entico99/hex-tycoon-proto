import { blockedByGoods, linkGoods, type Keeps } from './accepts.ts';
import type { ChannelId } from './channels.ts';
import { clearances } from './clearance.ts';
import { CORRIDOR_TIERS, corridorCost, sharedResources } from './corridors.ts';
import { firstInTheWay, groundInTheWay, resolveCrossings } from './crossings.ts';
import { credit, funds, pay, refund } from './economy.ts';
import { claimEu, purseOf, settle, strainOf, type Strain } from './expansion.ts';
import { JOB_BASE_TICKS, JOB_PERCENT, JOB_TRAVEL, TOOL_TIERS, toolTicks } from './fleet.ts';
import { crosses, distance, equals, neighbors, type Axial } from './hex.ts';
import { hasHaulPath, NO_CLAIMED_PATH } from './paths.ts';
import {
  AUTO_SIDES, canRotate, isStorage, sidesFacing, wrongEnd, type Ends, type Sited,
} from './ports.ts';
import {
  entries, resourceDef, scaleAmounts, sumAmounts, UNIT, type Amounts, type ResourceId,
} from './resources.ts';
import { scoutRange } from './recon.ts';
import type { Corridor, Job, JobType, SimState, Structure } from './state.ts';
import { structureDef, type PortWay } from './structures.ts';
import { terrainDef } from './terrain.ts';
import { discover, techDef, type TechId } from './techs.ts';
import {
  allowsTerrain, buildingAt, claimHex, depositAt, hexesOf, inMap, isClaimed, isKnownLand, isNearClaim, isOffshore,
  newStructure, ORIGIN, readSignal, revealAround, structureById, survey, terrainAt, touchesTerrain,
} from './world.ts';

/** All a player is told about a gated deposit: neither what it is, nor what would read it (D16). */
export const UNREADABLE_SIGNAL = 'Unreadable Signal';

/** Why bots do not go there yet. It says nothing about what the fog hides. */
const OFFSHORE = 'Off the shore: bots explore only next to land they know';

/** Whether the technology for a signal is there, so that scanning it again would read it. */
export const canReadSignal = ({ map, techs }: SimState, hex: Axial): boolean =>
  survey(map, hex).kind === 'unreadable' && techs.includes(depositAt(map, hex)!.tech);

type JobOf<T extends JobType> = Extract<Job, { type: T }>;

/**
 * How one kind of job works. `check` says why a job is not possible, or undefined if it is.
 * `others` are the jobs that count as done: those before it when a job is ordered, so orders can
 * build on orders, and none when the job starts, so that everything must be real.
 */
interface JobRule<J extends Job> {
  check(state: SimState, job: J, others: readonly Job[]): string | undefined;
  /** Where the bot has to stand. */
  site(state: SimState, job: J, others: readonly Job[]): Axial;
  /** At today's prices, paid when the job is ordered (D18): whole units, or EU. */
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

/** Every open job that is paid for: all but the plan. */
export const orderedJobs = (state: SimState): Job[] => openJobs(state).filter((j) => !j.staged);

const plannedBuild = (others: readonly Job[], id: number) =>
  others.find((j): j is JobOf<'build'> => j.type === 'build' && j.id === id);

const plannedMove = (others: readonly Job[], id: number) =>
  others.find((j): j is JobOf<'relocate'> => j.type === 'relocate' && j.structure === id);

/** A structure, or one that is planned. A build job passes its id on to its structure. */
export function siteById(
  state: SimState,
  id: number,
  others: readonly Job[],
): (Keeps & Sited) | undefined {
  const found = structureById(state, id) ?? plannedBuild(others, id);
  if (!found) return undefined;
  const { kind, facing } = found;
  const hex = plannedMove(others, id)?.hex ?? found.hex;
  return 'stock' in found
    ? { id, kind, hex, facing, forced: found.forced, stores: found.stores, stock: found.stock }
    : { id, kind, hex, facing, forced: isStorage(kind) ? AUTO_SIDES : [] };
}

/** Every building, where it will stand once these jobs are done. */
const sitesOf = (state: SimState, others: readonly Job[]) =>
  [...state.structures, ...others.filter((j) => j.type === 'build')].map((s) => siteById(state, s.id, others)!);

const nameOf = ({ kind }: Keeps): string => structureDef(kind).label;

/** Why the ground between two hexes takes no new corridor. Those that stand already stay. */
function groundReason(state: SimState, from: Axial, to: Axial): string | undefined {
  const block = groundInTheWay(state.map, from, to);
  if (!block) return undefined;
  const at = `(${block.hex.q},${block.hex.r})`;
  if (block.ground === 'fog' && isOffshore(state.map, block.hex)) return `Corridors cannot cross ${at}: it lies off the shore`;
  return block.ground === 'fog'
    ? `Explore ${at} first: a corridor would cross it`
    : `Corridors cannot cross ${block.label} ${at}`;
}

/** The sides in DIRECTIONS order, as the map shows them. */
export const SIDE_NAMES = ['East', 'North-east', 'North-west', 'West', 'South-west', 'South-east'] as const;

const WAY_NAMES: Readonly<Record<PortWay, string>> = { in: 'IN', out: 'OUT' };

const at = ({ kind, hex }: Pick<Sited, 'kind' | 'hex'>): string => `${structureDef(kind).label} (${hex.q},${hex.r})`;

const linksOf = (state: SimState, others: readonly Job[]): Ends[] => [
  ...state.corridors, ...others.filter((j) => j.type === 'link'),
];

/** Why a corridor does not fit the sides of its two buildings (D33, D35). */
function sideReason(from: Sited, to: Sited, links: readonly Ends[]): string | undefined {
  const wrong = wrongEnd(from, to, links);
  if (!wrong) return undefined;
  const { site, way } = wrong;
  const [side] = sidesFacing(site.hex, (site === from ? to : from).hex);
  const set = WAY_NAMES[way === 'in' ? 'out' : 'in'];
  return canRotate(site.kind)
    ? `The ${SIDE_NAMES[side!]} side of ${at(site)} is ${set}. Rotate it first`
    : `The ${SIDE_NAMES[side!]} side of ${at(site)} is forced ${set}`;
}

/**
 * The first corridor of a building that would not fit after a change to it, as a reason. A corridor
 * that has lost the one it leaned on may stay as it is at its other end.
 */
function blockedSide(
  state: SimState, id: number, siteOf: (id: number) => Sited, ordered: readonly JobOf<'link'>[],
): string | undefined {
  const links = [...state.corridors, ...ordered];
  const others = orderedJobs(state);
  for (const link of links) {
    if (link.from !== id && link.to !== id) continue;
    const wrong = wrongEnd(siteOf(link.from), siteOf(link.to), links);
    if (!wrong) continue;
    const [a, b] = [link.from, link.to].map((end) => siteById(state, end, others) ?? siteOf(end));
    if (wrong.site.id !== id && wrongEnd(a!, b!, links)?.site.id === wrong.site.id) continue;
    const way = `${at(a!)} → ${at(b!)}`;
    return `${way} would not fit its sides. ${'type' in link ? 'Cancel that link' : 'Unlink it'} first`;
  }
  return undefined;
}

/** Why the corridors of a link or a move would not fit the sides of their buildings (D33, D35). */
export function checkJobSides(state: SimState, job: JobOf<'link' | 'relocate'>, others: readonly Job[]): string | undefined {
  if (job.type === 'link') {
    return sideReason(siteById(state, job.from, others)!, siteById(state, job.to, others)!, linksOf(state, others));
  }
  const links = others.filter((j) => j.type === 'link');
  return blockedSide(state, job.structure, (id) => siteById(state, id, [...others, job])!, links);
}

/** Why a building cannot be turned, or its sides forced, like this (D33, D35). */
export function checkSides(state: SimState, id: number, change: Partial<Pick<Sited, 'facing' | 'forced'>>): string | undefined {
  const others = orderedJobs(state);
  const siteOf = (other: number): Sited => {
    const site = siteById(state, other, others)!;
    return other === id ? { ...site, ...change } : site;
  };
  return blockedSide(state, id, siteOf, others.filter((j) => j.type === 'link'));
}

/** Why a building that gives to one other only (D37) gets no further corridor out. */
export function outTaken(state: SimState, id: number, others: readonly Job[]): string | undefined {
  const from = siteById(state, id, others);
  if (!from || !structureDef(from.kind).singleOut) return undefined;
  const taken = linksOf(state, others).find((l) => l.from === id);
  return taken && `${at(from)} gives to one building only, now ${at(siteById(state, taken.to, others)!)}`;
}

/**
 * Why bots cannot do a job that is possible in itself: no claimed land joins its site to storage
 * (D39). A job in the queue waits for that, it is not dropped.
 */
export const checkPath = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  JOB_TRAVEL[job.type] !== 'haul' || hasHaulPath(state, jobSite(state, job, others), others)
    ? undefined : NO_CLAIMED_PATH;

/** Everything that keeps a job from starting, apart from the order of the queue. */
const checkStart = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  checkJob(state, job, others) ?? checkPath(state, job, others);

/**
 * Reasons to refuse an order that would be fine later on. A job already in the queue is never
 * dropped for these: its corridor then shows what stops it.
 */
export function checkOrder(state: SimState, job: Job, others: readonly Job[]): string | undefined {
  const path = checkPath(state, job, others);
  if (path) return path;
  if (job.type === 'link') {
    const [from, to] = [siteById(state, job.from, others)!, siteById(state, job.to, others)!];
    if (linkGoods(from, to, job.channel).length === 0) {
      const [site, good] = to.stores ? [to, to.stores] : [from, from.stores!];
      return `This ${nameOf(site)} stores only ${resourceDef(good).label}`;
    }
    const taken = outTaken(state, job.from, others);
    if (taken) return taken;
    const blocker = firstInTheWay(from.hex, to.hex, sitesOf(state, others));
    if (blocker) return `${nameOf(blocker)} is in the way`;
    return groundReason(state, from.hex, to.hex) ?? checkJobSides(state, job, others);
  }
  if (job.type !== 'relocate') return undefined;
  const sites = sitesOf(state, [...others, job]);
  const hexAt = new Map(sites.map((s) => [s.id, s.hex]));
  const links = others.filter((j) => j.type === 'link');
  for (const { from, to } of [...state.corridors, ...links]) {
    if (from !== job.structure && to !== job.structure) continue;
    const blocker = firstInTheWay(hexAt.get(from)!, hexAt.get(to)!, sites);
    if (blocker) return `${nameOf(blocker)} would be in the way of a corridor`;
    const ground = groundReason(state, hexAt.get(from)!, hexAt.get(to)!);
    if (ground) return ground;
  }
  return checkJobSides(state, job, others);
}

/** Nothing is placed on a hex that a corridor crosses, ordered ones included (D24). */
function checkCrossings(state: SimState, hex: Axial, id: number, others: readonly Job[]): string | undefined {
  const links = [...state.corridors, ...others.filter((j) => j.type === 'link')];
  if (links.length === 0) return undefined;
  const blocker = links.find((c) => {
    if (c.from === id || c.to === id) return false;
    const [from, to] = [siteById(state, c.from, others), siteById(state, c.to, others)];
    return from !== undefined && to !== undefined && crosses(from.hex, to.hex, hex);
  });
  if (!blocker) return undefined;
  const name = (end: number) => at(siteById(state, end, others)!);
  const way = `${name(blocker.from)} → ${name(blocker.to)}`;
  return 'type' in blocker ? `Cancel the link ${way} first` : `Unlink ${way} first`;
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
  const { beside } = structureDef(kind);
  if (beside && !touchesTerrain(state.map, hex, beside)) return `Must stand next to ${terrainDef(beside).label}`;
  return checkCrossings(state, hex, site.id, others);
}

/** Everything about a move except what it still holds, which can go in time (D14, D32). */
function checkMove(
  state: SimState, { structure: id, hex }: JobOf<'relocate'>, others: readonly Job[],
): string | undefined {
  const structure = structureById(state, id);
  if (!structure) return 'That structure is gone';
  if (plannedMove(others, id)) return 'Already being moved';
  return checkPlacement(state, hex, structure, others);
}

function missingTech({ techs, expansion }: SimState, tech: TechId | undefined): string | undefined {
  if (!tech || techs.includes(tech)) return undefined;
  const { label, claims } = techDef(tech);
  if (claims === undefined) return `Needs ${label}`;
  const left = claims - expansion.claims;
  return `Needs ${label}: claim ${left} more ${left === 1 ? 'hex' : 'hexes'}`;
}

/**
 * Structures about to move. They take no deliveries and do no work until then, so waste cannot hold
 * them up (D14). One that still waits for land works on.
 */
export function packedStructures(state: SimState): ReadonlySet<number> {
  const moving = state.bots.flatMap(({ job }) => (job?.type === 'relocate' ? [job.structure] : []));
  const ready = state.jobs.flatMap((job) => {
    if (job.type !== 'relocate' || job.staged) return [];
    const canStand = checkPlacement(state, job.hex, structureById(state, job.structure)!, []) === undefined;
    return canStand && !checkPath(state, job, []) ? [job.structure] : [];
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

/** Divides what was paid into what something costs, as far as it goes, and what is left. */
function spend(paid: Amounts, cost: Amounts): [Amounts, Amounts] {
  const used = Object.fromEntries(entries(paid).map(([id, n]) => [id, Math.min(n, cost[id] ?? 0)]));
  return [used, increase(used, paid)];
}

/**
 * Micro-units that moving a structure adds to each of its corridors that gets longer. Links and
 * upgrades ordered before the move are counted as done.
 */
function relocationParts(
  state: SimState, { structure: id, hex }: JobOf<'relocate'>, others: readonly Job[],
) {
  const structure = structureById(state, id)!;
  const links = others.flatMap((j) => (j.type === 'link' ? [{ ...j, tier: 0 }] : []));
  const parts = new Map<number, Amounts>();
  for (const c of [...state.corridors, ...links]) {
    if (c.from !== id && c.to !== id) continue;
    const far = siteById(state, c.from === id ? c.to : c.from, others)!.hex;
    const tier = c.tier + others.filter((j) => j.type === 'upgrade' && j.corridor === c.id).length;
    parts.set(c.id, increase(corridorValue(structure.hex, far, tier), corridorValue(hex, far, tier)));
  }
  return parts;
}

const corridorById = (state: SimState, id: number): Corridor =>
  state.corridors.find((c) => c.id === id)!;

/** Whether what a corridor between these brings can rebuild a base that has nothing (D28). */
function isLifeline(state: SimState, from: number, to: number, others: readonly Job[]): boolean {
  const [source, target] = [siteById(state, from, others), siteById(state, to, others)];
  return (
    source !== undefined && target !== undefined && structureDef(source.kind).restarts === true &&
    structureDef(target.kind).bank === true && linkGoods(source, target).length > 0
  );
}

/** D28: free if it is the only lifeline there is, so no base can get stuck without Scrap. */
const isFreeLink = (state: SimState, { from, to }: JobOf<'link'>, others: readonly Job[]): boolean =>
  isLifeline(state, from, to, others) &&
  ![...state.corridors, ...others.filter((j) => j.type === 'link')].some((c) =>
    isLifeline(state, c.from, c.to, others),
  );

/** Bots work within reach of claimed land. Land that will be claimed counts for plans (D20). */
function checkReach(state: SimState, hex: Axial, others: readonly Job[]): string | undefined {
  const range = scoutRange(state);
  const near =
    isNearClaim(state.map, hex, range) ||
    others.some((j) => j.type === 'claim' && distance(j.hex, hex) <= range);
  return near ? undefined : `Too far: bots scout up to ${range} hexes from your land`;
}

/**
 * Whether two buildings may have a corridor each way on one channel (D32): one of them is a hub, and
 * no good could go in a circle. So a hub can feed a Grinder and take its Components back.
 */
function canReturn(a: Keeps, b: Keeps, channel: ChannelId): boolean {
  const back = sharedResources(b.kind, a.kind, channel);
  return (
    [a, b].some(({ kind }) => structureDef(kind).storageSlots !== undefined) &&
    !sharedResources(a.kind, b.kind, channel).some((r) => back.includes(r))
  );
}

const RULES: { readonly [T in JobType]: JobRule<JobOf<T>> } = {
  scout: {
    check(state, { hex }, others) {
      if (!inMap(state.map, hex)) return 'Outside the region';
      return checkReach(state, hex, others) ?? (isOffshore(state.map, hex) ? OFFSHORE : undefined);
    },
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
      if (!touches) return 'Must touch your land';
      const isShore = neighbors(hex).some((n) => isKnownLand(state.map, n) && willBeClaimed(state, n, others));
      return isShore || isKnownLand(state.map, hex) ? undefined : 'Only water along your own shore can be claimed';
    },
    site: (_, { hex }) => hex,
    cost: (state, { hex }, others) => claimEu(state, hex, claimsIn(others)),
    ticks: () => JOB_BASE_TICKS.claim,
    finish(state, { hex }) {
      const claims = state.expansion.claims + 1;
      return {
        ...state,
        map: claimHex(state.map, hex, state.techs),
        expansion: { ...state.expansion, claims },
        techs: discover(state.techs, claims),
      };
    },
  },

  build: {
    check: (state, job, others) =>
      missingTech(state, structureDef(job.kind).tech) ?? checkPlacement(state, job.hex, job, others),
    site: (_, { hex }) => hex,
    cost: (_, { kind }) => structureDef(kind).cost,
    ticks: (_, { kind }) => structureDef(kind).buildTicks,
    finish: (state, { id, hex, kind, paid, facing }) => ({
      ...state,
      structures: byId([...state.structures, newStructure(id, kind, hex, {}, paid, facing)]),
    }),
  },

  relocate: {
    check(state, job, others) {
      const structure = structureById(state, job.structure);
      return (structure && blockedMove(state, structure)) ?? checkMove(state, job, others);
    },
    site: (_, { hex }) => hex,
    cost(state, job, others) {
      const micro = sumAmounts(...relocationParts(state, job, others).values());
      return Object.fromEntries(entries(micro).map(([id, n]) => [id, n / UNIT]));
    },
    ticks: (state, job) => structureDef(structureById(state, job.structure)!.kind).buildTicks,
    finish(state, job) {
      const { structure: id, hex } = job;
      const parts = relocationParts(state, job, []);
      let left = job.paid;
      const corridors = state.corridors.map((c) => {
        const [used, rest] = spend(left, parts.get(c.id) ?? FREE);
        left = rest;
        return parts.has(c.id) ? { ...c, paid: sumAmounts(c.paid, used) } : c;
      });
      const structures = state.structures.map((s) => (s.id === id ? { ...s, hex } : s));
      // A corridor may have been unlinked on the way. What was paid for it comes back.
      return credit({ ...state, structures, corridors }, left);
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
      const links = [...state.corridors, ...others.filter((j) => j.type === 'link')]
        .filter((c) => c.channel === channel);
      if (links.some((c) => c.from === from && c.to === to)) return 'Already linked';
      const isReturn = links.some((c) => c.from === to && c.to === from);
      return isReturn && !canReturn(source, target, channel)
        ? 'Already linked the other way. Corridors run one way' : undefined;
    },
    site: (state, { from }, others) => siteById(state, from, others)!.hex,
    cost(state, job, others) {
      if (isFreeLink(state, job, others)) return FREE;
      const { from, to } = job;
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
    cost(state, { corridor: id }, others) {
      const { from, to, tier } = corridorById(state, id);
      return corridorCost(siteById(state, from, others)!.hex, siteById(state, to, others)!.hex, tier + 1);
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

/** Why what it holds keeps a structure from being moved. A hub has to be empty (D32). */
export function blockedMove(state: SimState, structure: Structure): string | undefined {
  if (structureDef(structure.kind).storageSlots === undefined) return blockedByWaste(state, structure);
  const goods = blockedByGoods(structure, null);
  return goods && `Must be empty first. ${goods}`;
}

export const checkJob = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  ruleFor(job).check(state, job, others);

export const jobSite = (state: SimState, job: Job, others: readonly Job[] = openJobs(state)): Axial =>
  ruleFor(job).site(state, job, others);

/** What a job takes if it is ordered now. */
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

const claimsIn = (jobs: readonly Job[]): number => jobs.filter((j) => j.type === 'claim').length;

export function quoteJob(
  state: SimState, job: Job, others: readonly Job[] = orderedJobs(state).filter((j) => j.id !== job.id),
): Quote {
  const cost = ruleFor(job).cost(state, job, others);
  if (typeof cost !== 'number') {
    return { eu: null, fromBank: 0, pays: cost, short: shortfall(state, cost), shortEu: 0 };
  }
  const { fromBank, pays, short } = settle(cost, purseOf(state));
  return { eu: cost, fromBank, pays, short: {}, shortEu: short };
}

export const isCovered = ({ short, shortEu }: Quote): boolean =>
  shortEu === 0 && entries(short).length === 0;

const listGoods = (units: Amounts): string =>
  entries(units).map(([id, n]) => `${n} ${resourceDef(id).label}`).join(', ');

/** Why an order was refused, for a player who cannot pay for it. */
export const priceReason = ({ eu, pays, short, shortEu }: Quote): string =>
  eu === null
    ? `Costs ${listGoods(pays)}. Missing: ${listGoods(short)}`
    : `Costs ${eu} EU. Missing: ${shortEu} EU`;

/** The price of several jobs together, and what is missing for all of them. */
export function sumQuotes(state: SimState, quotes: readonly Quote[]): Quote {
  if (quotes.length === 1) return quotes[0]!;
  const pays = sumAmounts(...quotes.map((q) => q.pays));
  const add = (pick: (q: Quote) => number | null) => quotes.reduce((sum, q) => sum + (pick(q) ?? 0), 0);
  return {
    eu: quotes.some((q) => q.eu !== null) ? add((q) => q.eu) : null,
    fromBank: add((q) => q.fromBank), pays, short: shortfall(state, pays), shortEu: add((q) => q.shortEu),
  };
}

/** Takes the price of one job from storage and the bank, and notes it on the job. */
export function payForJob(state: SimState, { id }: Job, { pays, fromBank }: Quote): SimState {
  const [paid, paidEu] = [scaleAmounts(pays, UNIT), fromBank * UNIT];
  const { expansion } = state;
  return {
    ...pay(state, paid)!,
    expansion: { ...expansion, bankedEu: expansion.bankedEu - paidEu },
    jobs: state.jobs.map((j) => (j.id === id ? { ...j, staged: false, paid, paidEu } : j)),
  };
}

/** Ticks of work once the bot is there, with today's tools. */
export const jobTicks = (state: SimState, job: Job, others = openJobs(state)): number =>
  toolTicks(ruleFor(job).ticks(state, job, others), JOB_PERCENT[job.type], state.tooling);

export function finishJob(state: SimState, job: Job): SimState {
  const done = ruleFor(job).finish(state, job);
  if (done.structures === state.structures && done.corridors === state.corridors) return done;
  // Only a building ordered in an older save can still end up on a corridor.
  const { state: clear, cut } = resolveCrossings(done);
  // A corridor that is gone takes jobs about it along.
  return cut > 0 ? pruneJobs(clear) : clear;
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

/** Structures whose place a job, and its price, depends on. */
function placesOf(state: SimState, job: Job, others: readonly Job[]): number[] {
  if (job.type === 'link') return [job.from, job.to];
  if (job.type === 'upgrade') {
    const corridor = corridorById(state, job.corridor);
    return corridor ? [corridor.from, corridor.to] : [];
  }
  if (job.type !== 'relocate') return [];
  const ends = [...state.corridors, ...others.filter((j) => j.type === 'link')]
    .filter(({ from, to }) => from === job.structure || to === job.structure);
  return [job.structure, ...ends.flatMap(({ from, to }) => [from, to])];
}

/** Whether one of two jobs moves a structure that the other one counts on. */
function collide(state: SimState, a: Job, b: Job, others: readonly Job[]): boolean {
  const moves = (x: Job, y: Job) =>
    x.type === 'relocate' && placesOf(state, y, others).includes(x.structure);
  return moves(a, b) || moves(b, a);
}

/** Why a job in the queue has not started. */
export type Wait =
  | { readonly type: 'planned' | 'next' | 'earlier-job' | 'other-bot' }
  | { readonly type: 'blocked'; readonly reason: string };

/**
 * A move, and jobs that count on where the moved structure stands, keep the order they were given
 * in, because that is what they were priced for.
 */
function heldUp(state: SimState, job: Job): 'other-bot' | 'earlier-job' | undefined {
  const ordered = orderedJobs(state);
  if (!ordered.some((j) => j.type === 'relocate')) return undefined;
  const isActive = (j: Job) => state.bots.some((b) => b.job === j);
  const before = ordered.slice(0, ordered.indexOf(job)).find((j) => collide(state, j, job, ordered));
  return before && (isActive(before) ? 'other-bot' : 'earlier-job');
}

/** The same questions startNextJob asks, answered for the player. */
export function waitOf(state: SimState, job: Job): Wait {
  if (job.staged) return { type: 'planned' };
  const reason = checkStart(state, job, []);
  if (reason !== undefined) {
    // Fine once the rest of the queue is done, or stuck on something else, such as waste (D14).
    const others = orderedJobs(state).filter((j) => j !== job);
    return checkStart(state, job, others) ? { type: 'blocked', reason } : { type: 'earlier-job' };
  }
  return { type: heldUp(state, job) ?? 'next' };
}

/**
 * Takes the first job that can start now. All of them are paid. One that waits for land or for a
 * structure is passed over, so it never holds up the rest.
 */
export function startNextJob(state: SimState): { state: SimState; job: Job } | undefined {
  const job = state.jobs.find(
    (j) => !j.staged && checkStart(state, j, []) === undefined && !heldUp(state, j),
  );
  if (!job) return undefined;
  const started = { ...job, remainingTicks: jobTicks(state, job, []) };
  return { state: { ...state, jobs: state.jobs.filter((j) => j !== job) }, job: started };
}

/**
 * Puts the job of a bot back at the front of the queue, to start again later. It stays paid in full,
 * and what was brought so far is set aside in storage again.
 */
export const requeueJob = (state: SimState, job: Job): SimState => ({
  ...state,
  bots: state.bots.map((b) => (b.job === job ? { ...b, job: null } : b)),
  jobs: [{ ...job, carried: 0, delivered: 0, remainingTicks: 0 }, ...state.jobs],
});

/** The queue with a job first. Jobs it must not overtake go along with it. */
export function moveToFront(state: SimState, job: Job): Job[] {
  const group = state.jobs.filter((j) => j.staged === job.staged);
  const front = [job];
  for (const j of group.slice(0, group.indexOf(job)).reverse()) {
    if (front.some((f) => collide(state, j, f, group))) front.unshift(j);
  }
  const rest = group.filter((j) => !front.includes(j));
  const others = state.jobs.filter((j) => j.staged !== job.staged);
  return job.staged ? [...others, ...front, ...rest] : [...front, ...rest, ...others];
}

/**
 * Takes jobs out and gives back what was paid for them. A move that goes takes the orders along
 * that were priced for the new place.
 */
function withdraw(state: SimState, jobs: readonly Job[]): SimState {
  const gone = new Set(jobs);
  const ordered = orderedJobs(state);
  ordered.forEach((job, i) => {
    const counted = (j: Job) =>
      j.type === 'relocate' && gone.has(j) && placesOf(state, job, ordered).includes(j.structure);
    if (ordered.slice(0, i).some(counted)) gone.add(job);
  });
  return refund(
    {
      ...state,
      jobs: state.jobs.filter((j) => !gone.has(j)),
      bots: state.bots.map((b) => (b.job && gone.has(b.job) ? { ...b, job: null } : b)),
    },
    [...gone],
  );
}

export const cancelJob = (state: SimState, job: Job): SimState => pruneJobs(withdraw(state, [job]));

/**
 * Drops jobs that can no longer happen, for example a corridor to a building that was cancelled,
 * and returns what was paid for them. A job stays only if it holds up together with jobs that
 * hold up themselves, so two jobs cannot keep each other alive. An order never leans on the plan.
 */
export function pruneJobs(state: SimState): SimState {
  const kept: Job[] = [];
  const dropped = [true, false].flatMap((isOrdered) => {
    let open = openJobs(state).filter((j) => j.staged !== isOrdered);
    for (let found = true; found; ) {
      found = false;
      open = open.filter((job) => {
        const reason = job.type === 'relocate' ? checkMove(state, job, kept) : checkJob(state, job, kept);
        if (reason !== undefined) return true;
        kept.push(job);
        found = true;
        return false;
      });
    }
    return open;
  });
  return dropped.length === 0 ? state : pruneJobs(withdraw(state, dropped));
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
  const ordered = claimsIn(others.filter((j) => !j.staged));
  const purse = purseOf(state);
  const job = { id: 0, type: 'claim', staged: false, paid: FREE, paidEu: 0, carried: 0, delivered: 0, remainingTicks: 0 } as const;
  return hexesOf(state.map).flatMap((hex) => {
    if (checkJob(state, { ...job, hex }, others) !== undefined) return [];
    const eu = claimEu(state, hex, ordered);
    return [{ hex, eu, strain: strainOf(settle(eu, purse), purse) }];
  });
}
