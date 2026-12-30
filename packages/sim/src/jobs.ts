import { blockedByGoods, linkGoods, type Keeps } from './accepts.ts';
import type { ChannelId } from './channels.ts';
import { clearances } from './clearance.ts';
import { CORRIDOR_TIERS, sharedResources } from './corridors.ts';
import { funds, pay, refund } from './economy.ts';
import { claimEu, purseOf, settle, strainOf, type Strain } from './expansion.ts';
import { JOB_BASE_TICKS, JOB_PERCENT, JOB_TRAVEL, TOOL_TIERS, toolTicks } from './fleet.ts';
import { distance, equals, neighbors, type Axial } from './hex.ts';
import {
  hasBothEnds, hexAfter, hexBefore, pieceAt, piecesOf, traceLines, type JoinedLine, type Line,
} from './lines.ts';
import { hasHaulPath, NO_CLAIMED_PATH } from './paths.ts';
import {
  AUTO_SIDES, canRotate, fitsFacing, isStorage, sidesFacing, wrongEnd, type Ends, type Sited,
} from './ports.ts';
import {
  entries, resourceDef, scaleAmounts, sumAmounts, UNIT, type Amounts, type ResourceId,
} from './resources.ts';
import { scoutRange } from './recon.ts';
import type { Corridor, Job, JobType, Piece, SimState, Structure } from './state.ts';
import { structureDef, type PortWay, type StructureKind } from './structures.ts';
import { terrainDef } from './terrain.ts';
import { discover, techDef, type TechId } from './techs.ts';
import {
  allowsTerrain, buildingAt, claimHex, depositAt, hexesOf, inMap, isClaimed, isKnownLand, isNearClaim, isOffshore, isSeen,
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

/** The sides in DIRECTIONS order, as the map shows them. */
export const SIDE_NAMES = ['East', 'North-east', 'North-west', 'West', 'South-west', 'South-east'] as const;

const WAY_NAMES: Readonly<Record<PortWay, string>> = { in: 'IN', out: 'OUT' };

const at = ({ kind, hex }: Pick<Sited, 'kind' | 'hex'>): string => `${structureDef(kind).label} (${hex.q},${hex.r})`;

/** A corridor between two buildings, built or not. */
interface Link extends Ends {
  readonly channel: ChannelId;
}

/** Every line of pieces, once these jobs are done. */
export const linesOf = (state: SimState, others: readonly Job[] = []): Line[] =>
  traceLines(piecesOf(state, others), others.length > 0 ? sitesOf(state, others) : state.structures);

/** Every corridor, with those that these jobs will make. */
function linksOf(state: SimState, others: readonly Job[]): Link[] {
  const links: Link[] = [...state.corridors, ...others.filter((j) => j.type === 'link')];
  if (!others.some((j) => j.type === 'lay')) return links;
  const coming = linesOf(state, others).filter(hasBothEnds)
    .filter(({ pieces }) => !state.corridors.some((c) => c.pieces.includes(pieces[0]!.id)));
  return [...links, ...coming.map(({ from, to, channel, pieces }) => ({ from, to, channel, pieces: pieces.map((p) => p.id) }))];
}

/** Why a side of a building does not take a corridor that goes the given way. */
function wrongSide(site: Sited, other: Axial, way: PortWay): string {
  const [side] = sidesFacing(site.hex, other);
  const set = WAY_NAMES[way === 'in' ? 'out' : 'in'];
  return canRotate(site.kind)
    ? `The ${SIDE_NAMES[side!]} side of ${at(site)} is ${set}. Rotate it first`
    : `The ${SIDE_NAMES[side!]} side of ${at(site)} is forced ${set}`;
}

/** Why a corridor does not fit the sides of its two buildings, which stand side by side (D33, D35). */
function sideReason(from: Sited, to: Sited, links: readonly Ends[]): string | undefined {
  const wrong = wrongEnd(from, to, links);
  return wrong && wrongSide(wrong.site, (wrong.site === from ? to : from).hex, wrong.way);
}

/** The end of a line where the building does not take it, or undefined if both do. */
function wrongLineEnd(pieces: readonly Piece[], from: Sited, to: Sited) {
  const [first, last] = [pieces[0]!, pieces.at(-1)!];
  if (!fitsFacing(from, first.hex, 'out')) return { site: from, way: 'out', hex: first.hex } as const;
  return fitsFacing(to, last.hex, 'in') ? undefined : { site: to, way: 'in', hex: last.hex } as const;
}

/** The same for any corridor. */
function wrongLinkEnd(state: SimState, link: Ends, siteOf: (id: number) => Sited, links: readonly Ends[]): Sited | undefined {
  const [from, to] = [siteOf(link.from), siteOf(link.to)];
  if (!link.pieces?.length) return wrongEnd(from, to, links)?.site;
  return wrongLineEnd(link.pieces.map((id) => state.pieces.find((p) => p.id === id)!), from, to)?.site;
}

/** Why two buildings get no corridor on a channel, whatever way it would take. */
function pairReason(source: Keeps & Sited, target: Keeps & Sited, channel: ChannelId, links: readonly Link[]): string | undefined {
  if (source.id === target.id) return 'Pick another structure';
  if (sharedResources(source.kind, target.kind, channel).length === 0) {
    return `${structureDef(target.kind).label} takes nothing from here`;
  }
  const same = links.filter((c) => c.channel === channel);
  if (same.some((c) => c.from === source.id && c.to === target.id)) return 'Already linked';
  const isReturn = same.some((c) => c.from === target.id && c.to === source.id);
  return isReturn && !canReturn(source, target, channel)
    ? 'Already linked the other way. Corridors run one way' : undefined;
}

/** Why a building that keeps to one good would never let this corridor run. */
function goodsReason(from: Keeps, to: Keeps, channel: ChannelId): string | undefined {
  if (linkGoods(from, to, channel).length > 0) return undefined;
  const [site, good] = to.stores ? [to, to.stores] : [from, from.stores!];
  return `This ${nameOf(site)} stores only ${resourceDef(good).label}`;
}

/** Why a line with a building at both ends does not join them (D42). Then it stays open. */
function joinReason(state: SimState, line: JoinedLine, others: readonly Job[]): string | undefined {
  const [from, to] = [siteById(state, line.from, others)!, siteById(state, line.to, others)!];
  const isOwn = (link: Ends) => link.pieces?.includes(line.pieces[0]!.id) === true;
  const reason = pairReason(from, to, line.channel, linksOf(state, others).filter((l) => !isOwn(l)));
  if (reason) return reason;
  const wrong = wrongLineEnd(line.pieces, from, to);
  return wrong ? wrongSide(wrong.site, wrong.hex, wrong.way) : outTaken(state, line.from, others, isOwn);
}

/** Why a line carries nothing, naming the end that is open, or undefined if it joins two buildings. */
export function lineProblem(state: SimState, line: Line, others: readonly Job[] = []): string | undefined {
  if (line.isRing) return 'It runs in a circle, so it joins no buildings';
  const [first, last] = [line.pieces[0]!, line.pieces.at(-1)!];
  const open = (piece: Piece, way: PortWay) =>
    `Open at (${piece.hex.q},${piece.hex.r}): nothing fits its ${WAY_NAMES[way]} side, ${SIDE_NAMES[piece[way]]}`;
  if (line.from === null) return open(first, 'in');
  return hasBothEnds(line) ? joinReason(state, line, others) : open(last, 'out');
}

/**
 * Why a line that the player lays now is refused. One that is only open so far is fine. While it is
 * not done, it may run up to a building that does not take it, to turn away there later.
 */
export function checkLine(state: SimState, line: Line, others: readonly Job[], isDone = true): string | undefined {
  if (isDone && hasBothEnds(line)) {
    const [from, to] = [siteById(state, line.from, others)!, siteById(state, line.to, others)!];
    return joinReason(state, line, others) ?? goodsReason(from, to, line.channel);
  }
  if (line.from === null) return undefined;
  const from = siteById(state, line.from, others)!;
  const { hex } = line.pieces[0]!;
  const gives = structureDef(from.kind).slots.some((s) => s.offers && resourceDef(s.resource).channel === line.channel);
  if (!gives) return `${nameOf(from)} gives nothing of that kind`;
  const isOwn = (link: Ends) => link.pieces?.includes(line.pieces[0]!.id) === true;
  return outTaken(state, line.from, others, isOwn) ?? (fitsFacing(from, hex, 'out') ? undefined : wrongSide(from, hex, 'out'));
}

/** The lines that a building will join once these jobs are done. */
export function linesAt(state: SimState, id: number, others: readonly Job[]): JoinedLine[] {
  const hex = siteById(state, id, others)?.hex;
  if (!hex || !piecesOf(state, others).some((p) => equals(hexBefore(p), hex) || equals(hexAfter(p), hex))) return [];
  return linesOf(state, others).filter(hasBothEnds)
    .filter((l) => (l.from === id || l.to === id) && !joinReason(state, l, others));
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
    const wrong = wrongLinkEnd(state, link, siteOf, links);
    if (!wrong) continue;
    const siteNow = (end: number) => siteById(state, end, others) ?? siteOf(end);
    const [a, b] = [siteNow(link.from), siteNow(link.to)];
    if (wrong.id !== id && wrongLinkEnd(state, link, siteNow, links)?.id === wrong.id) continue;
    const way = `${at(a)} → ${at(b)}`;
    return `${way} would not fit its sides. ${'type' in link ? 'Cancel that link' : 'Unlink it'} first`;
  }
  return undefined;
}

/** Why an ordered link would not fit the sides of its buildings (D33, D35). */
export const checkJobSides = (state: SimState, job: JobOf<'link'>, others: readonly Job[]): string | undefined =>
  sideReason(siteById(state, job.from, others)!, siteById(state, job.to, others)!, linksOf(state, others));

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
export function outTaken(
  state: SimState, id: number, others: readonly Job[], isOwn: (link: Ends) => boolean = () => false,
): string | undefined {
  const from = siteById(state, id, others);
  if (!from || !structureDef(from.kind).singleOut) return undefined;
  const taken = linksOf(state, others).find((l) => l.from === id && !isOwn(l));
  return taken && `${at(from)} gives to one building only, now ${at(siteById(state, taken.to, others)!)}`;
}

/** Whether a job only joins the bays of two buildings side by side. That takes no bot (D41). */
function touches(state: SimState, job: Job, others: readonly Job[]): boolean {
  if (job.type !== 'link') return false;
  const [from, to] = [siteById(state, job.from, others), siteById(state, job.to, others)];
  return from !== undefined && to !== undefined && distance(from.hex, to.hex) === 1;
}

/**
 * Why bots cannot do a job that is possible in itself: no claimed land joins its site to storage
 * (D39). A job in the queue waits for that, it is not dropped.
 */
export const checkPath = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  JOB_TRAVEL[job.type] !== 'haul' || touches(state, job, others) || hasHaulPath(state, jobSite(state, job, others), others)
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
  if (job.type !== 'link') return undefined;
  const [from, to] = [siteById(state, job.from, others)!, siteById(state, job.to, others)!];
  return goodsReason(from, to, job.channel) ?? outTaken(state, job.from, others) ?? checkJobSides(state, job, others);
}

const willBeClaimed = (state: SimState, hex: Axial, others: readonly Job[]): boolean =>
  isClaimed(state.map, hex) || others.some((j) => j.type === 'claim' && equals(j.hex, hex));

/** Why a hex is not free, or undefined if nothing is there and nothing is planned there. A piece takes its hex too (D42). */
function takenReason(state: SimState, hex: Axial, others: readonly Job[]): string | undefined {
  if (pieceAt(state, hex)) return 'A corridor lies here. Remove that piece first';
  const isTaken = buildingAt(state, hex) !== undefined ||
    others.some((j) => (j.type === 'build' || j.type === 'relocate' || j.type === 'lay') && equals(j.hex, hex));
  return isTaken ? 'This hex is taken' : undefined;
}

export const hasRoom = (state: SimState, hex: Axial, others: readonly Job[] = openJobs(state)): boolean =>
  takenReason(state, hex, others) === undefined;

/** Why no piece of a corridor can lie on a hex (D42). */
export function checkPiecePlace(state: SimState, hex: Axial, others: readonly Job[]): string | undefined {
  if (!inMap(state.map, hex)) return 'Outside the region';
  // Fog is refused whatever it hides, so that gives nothing away.
  if (!isSeen(state.map, hex)) return 'Not explored yet';
  const known = survey(state.map, hex);
  if (known.kind === 'known' && terrainDef(known.terrain.id).noCorridor) return `Corridors cannot cross ${known.terrain.label}`;
  if (!willBeClaimed(state, hex, others)) return 'Claim this hex first';
  return takenReason(state, hex, others);
}

function checkPlacement(state: SimState, hex: Axial, kind: StructureKind, others: readonly Job[]): string | undefined {
  const terrain = terrainAt(state.map, hex);
  if (!terrain) return 'Outside the region';
  if (!willBeClaimed(state, hex, others)) return 'Claim this hex first';
  const taken = takenReason(state, hex, others);
  if (taken) return taken;
  if (!allowsTerrain(kind, terrain.id)) return `Cannot stand on ${terrain.label}`;
  const { beside } = structureDef(kind);
  return beside && !touchesTerrain(state.map, hex, beside) ? `Must stand next to ${terrainDef(beside).label}` : undefined;
}

/** Everything about a move except what it still holds, which can go in time (D14, D32). */
function checkMove(
  state: SimState, { structure: id, hex }: JobOf<'relocate'>, others: readonly Job[],
): string | undefined {
  const structure = structureById(state, id);
  if (!structure) return 'That structure is gone';
  if (plannedMove(others, id)) return 'Already being moved';
  return checkPlacement(state, hex, structure.kind, others);
}

/** Why a kind of building cannot be built anywhere yet, or undefined if it can. */
export const lockOf = (state: SimState, kind: StructureKind): string | undefined =>
  missingTech(state, structureDef(kind).tech);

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
    const canStand = checkPlacement(state, job.hex, structureById(state, job.structure)!.kind, []) === undefined;
    return canStand && !checkPath(state, job, []) ? [job.structure] : [];
  });
  return new Set([...moving, ...ready]);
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
      missingTech(state, structureDef(job.kind).tech) ?? checkPlacement(state, job.hex, job.kind, others),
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
    cost: () => FREE,
    ticks: (state, job) => structureDef(structureById(state, job.structure)!.kind).buildTicks,
    // Its corridors stay behind (D42). Only bays that meet as they did stay joined.
    finish(state, { structure: id, hex }) {
      const structures = state.structures.map((s) => (s.id === id ? { ...s, hex } : s));
      const siteOf = (n: number) => structures.find((s) => s.id === n)!;
      const isApart = ({ from, to }: Ends) => distance(siteOf(from).hex, siteOf(to).hex) !== 1;
      let { corridors } = state;
      for (let before; before !== corridors.length; ) {
        before = corridors.length;
        corridors = corridors.filter((c, _, all) => c.pieces.length > 0 || (c.from !== id && c.to !== id) ||
          !(isApart(c) || wrongEnd(siteOf(c.from), siteOf(c.to), all)));
      }
      return { ...state, structures, corridors };
    },
  },

  lay: {
    check(state, { hex, in: takes, out }, others) {
      return takes === out ? 'IN and OUT need two different sides' : checkPiecePlace(state, hex, others);
    },
    site: (_, { hex }) => hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.corridorPerHex,
    finish: (state, { id, hex, in: takes, out, channel }) => ({
      ...state, pieces: byId([...state.pieces, { id, hex, in: takes, out, channel, tier: 0 }]),
    }),
  },

  link: {
    check(state, { from, to, channel }, others) {
      const [source, target] = [siteById(state, from, others), siteById(state, to, others)];
      if (!source || !target) return 'That structure is gone';
      return pairReason(source, target, channel, linksOf(state, others)) ??
        (distance(source.hex, target.hex) === 1 ? undefined : 'They do not stand side by side. Lay a corridor between them');
    },
    site: (state, { from }, others) => siteById(state, from, others)!.hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.corridorPerHex,
    finish: (state, { id, from, to, channel }) => ({
      ...state,
      structures: state.structures.map((s) =>
        s.cutOff && (s.id === from || s.id === to) ? { ...s, cutOff: false } : s,
      ),
      corridors: byId([
        ...state.corridors, { id, from, to, channel, pieces: [], tier: 0, flow: 0, status: 'idle' },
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
    cost: () => FREE,
    ticks: (state, { corridor }) =>
      JOB_BASE_TICKS.corridorPerHex * Math.max(1, corridorById(state, corridor).pieces.length),
    // Every piece of a line that is behind catches up.
    finish(state, { corridor: id }) {
      const { pieces } = corridorById(state, id);
      const tier = corridorById(state, id).tier + 1;
      return {
        ...state,
        pieces: pieces.length === 0 ? state.pieces
          : state.pieces.map((p) => (pieces.includes(p.id) && p.tier < tier ? { ...p, tier } : p)),
        corridors: state.corridors.map((c) => (c.id === id ? { ...c, tier } : c)),
      };
    },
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

/**
 * Opens every ordered link whose two buildings stand side by side, at once and without a bot (D41).
 * One that counts on an earlier move waits for that.
 */
export function openBays(state: SimState): SimState {
  for (const job of state.jobs) {
    if (job.staged || !touches(state, job, []) || checkJob(state, job, []) || heldUp(state, job)) continue;
    state = ruleFor(job).finish({ ...state, jobs: state.jobs.filter((j) => j !== job) }, job);
  }
  return state;
}

/** Turns lines of pieces between two buildings into corridors, and takes away those that are open now (D42). */
function joinLines(state: SimState): SimState {
  const old = state.corridors.filter((c) => c.pieces.length > 0);
  if (state.pieces.length === 0 && old.length === 0) return state;
  const lines = linesOf(state).filter(hasBothEnds);
  const corridorOf = new Map(lines.map((line) => [line, old.find((c) =>
    c.from === line.from && c.to === line.to && c.channel === line.channel && line.pieces.some((p) => c.pieces.includes(p.id)))]));
  const refresh = (c: Corridor, { pieces }: Line): Corridor => {
    const tier = Math.min(...pieces.map((p) => p.tier));
    const isSame = c.tier === tier && c.pieces.length === pieces.length && c.pieces.every((id, i) => id === pieces[i]!.id);
    return isSame ? c : { ...c, tier, pieces: pieces.map((p) => p.id) };
  };
  const siteOf = (id: number) => structureById(state, id)!;
  // One that runs already goes first, and only has to fit its sides.
  const kept = lines.flatMap((line) => {
    const c = corridorOf.get(line);
    return c && !wrongLineEnd(line.pieces, siteOf(line.from), siteOf(line.to)) ? [refresh(c, line)] : [];
  });
  const isSame = kept.length === old.length && kept.every((c) => old.includes(c));
  let next = isSame ? state
    : { ...state, corridors: byId([...state.corridors.filter((c) => c.pieces.length === 0), ...kept]) };
  for (const line of lines) {
    if (corridorOf.get(line) || joinReason(next, line, [])) continue;
    const { from, to, channel } = line;
    const corridor = refresh({ id: next.nextId, from, to, channel, pieces: [], tier: 0, flow: 0, status: 'idle' }, line);
    next = {
      ...next,
      nextId: next.nextId + 1,
      corridors: [...next.corridors, corridor],
      structures: next.structures.map((s) => (s.cutOff && (s.id === from || s.id === to) ? { ...s, cutOff: false } : s)),
    };
  }
  return next;
}

/** Joins everything that fits, after any change to buildings, pieces or corridors. It takes no bot. */
export function joinUp(state: SimState): SimState {
  const next = joinLines(openBays(state));
  const isLost = state.corridors.some((c) => !next.corridors.some((n) => n.id === c.id));
  // A corridor that is gone takes jobs about it along.
  return isLost ? joinUp(pruneJobs(next)) : next;
}

/** A job that is done, and everything that follows from it. Links that a move has pulled apart are dropped. */
export function finishJob(state: SimState, job: Job): SimState {
  const done = ruleFor(job).finish(state, job);
  if (done.structures === state.structures && done.pieces === state.pieces && done.corridors === state.corridors) return done;
  return joinUp(job.type === 'relocate' ? pruneJobs(done) : done);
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
function placesOf(state: SimState, job: Job): number[] {
  if (job.type === 'link') return [job.from, job.to];
  if (job.type === 'upgrade') {
    const corridor = corridorById(state, job.corridor);
    return corridor ? [corridor.from, corridor.to] : [];
  }
  return job.type === 'relocate' ? [job.structure] : [];
}

/** Whether one of two jobs moves a structure that the other one counts on. */
function collide(state: SimState, a: Job, b: Job): boolean {
  const moves = (x: Job, y: Job) =>
    x.type === 'relocate' && placesOf(state, y).includes(x.structure);
  return moves(a, b) || moves(b, a);
}

/** Why a job in the queue has not started. */
export type Wait =
  | { readonly type: 'planned' | 'next' | 'earlier-job' | 'other-bot' }
  | { readonly type: 'blocked'; readonly reason: string };

/**
 * A move, and jobs that count on where the moved structure stands, keep the order they were given
 * in, because that is what they were checked for.
 */
function heldUp(state: SimState, job: Job): 'other-bot' | 'earlier-job' | undefined {
  const ordered = orderedJobs(state);
  if (!ordered.some((j) => j.type === 'relocate')) return undefined;
  const isActive = (j: Job) => state.bots.some((b) => b.job === j);
  const before = ordered.slice(0, ordered.indexOf(job)).find((j) => collide(state, j, job));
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
    if (front.some((f) => collide(state, j, f))) front.unshift(j);
  }
  const rest = group.filter((j) => !front.includes(j));
  const others = state.jobs.filter((j) => j.staged !== job.staged);
  return job.staged ? [...others, ...front, ...rest] : [...front, ...rest, ...others];
}

/**
 * Takes jobs out and gives back what was paid for them. A move that goes takes the orders along
 * that were checked for the new place.
 */
function withdraw(state: SimState, jobs: readonly Job[]): SimState {
  const gone = new Set(jobs);
  const ordered = orderedJobs(state);
  ordered.forEach((job, i) => {
    const counted = (j: Job) =>
      j.type === 'relocate' && gone.has(j) && placesOf(state, job).includes(j.structure);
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
