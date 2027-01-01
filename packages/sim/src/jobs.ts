import { blockedByGoods, linkGoods, type Keeps } from './accepts.ts';
import { CHANNELS, type ChannelId } from './channels.ts';
import { clearances } from './clearance.ts';
import { CORRIDOR_TIERS, sharedResources } from './corridors.ts';
import { goalOf, hasNoRoom, isPackFull, packBeside, stageOf } from './backpack.ts';
import { credit } from './economy.ts';
import { claimEu, purseOf, settle, strainOf, type Strain } from './expansion.ts';
import { BACKPACK_SLOTS, BY_HAND, HAND_GRIND, JOB_BASE_TICKS, JOB_PERCENT, JOB_TRAVEL, TOOL_TIERS, toolTicks } from './fleet.ts';
import type { TapKind } from './deposits.ts';
import { distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import {
  hasBothEnds, hexAfter, hexBefore, pieceAt, piecesOf, traceLines, type JoinedLine, type Line,
  bendReason,
} from './lines.ts';
import { hasHaulPath, haulReach, isHaulGround, NO_CLAIMED_PATH } from './paths.ts';
import {
  AUTO_SIDES, canRotate, fitsFacing, fixedSides, isRelay, isStorage, portsOf, sharedSide, sidesFacing, wrongEnd,
  type Ends, type PortLayout, type Sides, type Sited,
} from './ports.ts';
import {
  entries, lessAmounts, resourceDef, scaleAmounts, sumAmounts, UNIT, type Amounts, type ResourceId,
} from './resources.ts';
import { scoutRange } from './recon.ts';
import { roomInSlots } from './stacks.ts';
import {
  canCome, canUnload, gives, missingGoods, planSources, putBack, reliefFor, reservedAt, returnsFor, SOURCE_UNAVAILABLE, takeOut, unload, unloadProblem, type LeftOut, type Sourcing,
} from './sourcing.ts';
import type { Bot, Corridor, Job, JobType, Piece, SimState, Source, Structure } from './state.ts';
import { STRUCTURES, structureDef, type PortWay, type StructureKind } from './structures.ts';
import { terrainDef } from './terrain.ts';
import { discover, techDef, type TechId } from './techs.ts';
import {
  allowsTerrain, buildingAt, claimedHexes, claimHex, depositAt, inMap, isClaimed, isKnownLand, isNearClaim, isOffshore, isSeen,
  newStructure, ORIGIN, readSignal, revealAround, sourceAt, structureById, survey, terrainAt, touchesTerrain,
} from './world.ts';

/** What a tap needs, in words. */
const SOURCE_NAMES: Readonly<Record<TapKind, string>> = { vent: 'heat vent', seam: 'Crystal Seam' };

/** The building that taps a kind of source. */
export const tapFor = (tap: TapKind) => STRUCTURES.map((s) => structureDef(s.id)).find((s) => s.taps === tap)!;

const tapLabel = (tap: TapKind): string => tapFor(tap).label;

/** The source that a building of this kind draws on here (D58). */
const tappedAt = ({ map }: SimState, hex: Axial, kind: StructureKind) => (structureDef(kind).taps ? sourceAt(map, hex) : null);

/** All a player is told about a gated deposit: neither what it is, nor what would read it (D16). */
export const UNREADABLE_SIGNAL = 'Unreadable Signal';

/** Why bots do not go there yet. It says nothing about what the fog hides. */
const OFFSHORE = 'Off the shore: bots explore only next to land they know';

/** Whether the technology for a signal is there, so that scanning it again would read it. */
export const canReadSignal = ({ map, techs }: SimState, hex: Axial): boolean =>
  survey(map, hex).kind === 'unreadable' && techs.includes(depositAt(map, hex)!.tech!);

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

/** What every job starts with: nothing is paid, set aside or brought yet. */
export const UNPAID = {
  staged: true, paid: FREE, paidEu: 0, sources: [], carried: FREE, delivered: FREE, remainingTicks: 0,
} as const;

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
export const SIDE_NAMES = ['South-east', 'North-east', 'North', 'North-west', 'South-west', 'South'] as const;

const WAY_NAMES: Readonly<Record<PortWay, string>> = { in: 'IN', out: 'OUT' };

const at = ({ kind, hex }: Pick<Sited, 'kind' | 'hex'>): string => `${structureDef(kind).label} (${hex.q},${hex.r})`;

/** A corridor between two buildings, built or not. */
interface Link extends Ends {
  readonly channel: ChannelId;
}

/** Every line of pieces, once these jobs are done. */
export const linesOf = (state: SimState, others: readonly Job[] = []): Line[] =>
  traceLines(piecesOf(state, others), others.length > 0 ? sitesOf(state, others) : state.structures);

/**
 * A corridor once a Junction stands on one of its pieces: one that goes to it and one that goes on
 * (D63). The first keeps its id. Either has no pieces if the building stands right beside.
 */
function splitAt<T extends Ends>(link: T, junction: number, piece: number): [T, T] {
  const pieces = link.pieces ?? [];
  const at = pieces.indexOf(piece);
  return [{ ...link, to: junction, pieces: pieces.slice(0, at) }, { ...link, from: junction, pieces: pieces.slice(at + 1) }];
}

/** Every corridor, with those that these jobs will make. */
export function linksOf(state: SimState, others: readonly Job[]): Link[] {
  let laid: Link[] = [...state.corridors];
  for (const job of others) {
    const piece = job.type === 'build' && isRelay(job.kind) ? pieceAt(state, job.hex) : undefined;
    if (piece) {
      laid = laid.flatMap((l) => {
        if (!l.pieces?.includes(piece.id)) return [l];
        const [before, after] = splitAt(l, job.id, piece.id);
        // The second half has no id until it is there.
        return [before, { from: after.from, to: after.to, channel: after.channel, pieces: after.pieces! }];
      });
    }
  }
  const links: Link[] = [...laid, ...others.filter((j) => j.type === 'link')];
  if (!others.some((j) => j.type === 'lay')) return links;
  const coming = linesOf(state, others).filter(hasBothEnds)
    .filter(({ pieces }) => !state.corridors.some((c) => c.pieces.includes(pieces[0]!.id)));
  return [...links, ...coming.map(({ from, to, channel, pieces }) => ({ from, to, channel, pieces: pieces.map((p) => p.id) }))];
}

/** Why a side of a building does not take a corridor that goes the given way. */
function wrongSide(site: Sited, other: Axial, way: PortWay): string {
  const [side] = sidesFacing(site.hex, other);
  if (fixedSides(site)[side!] === 'none') return `${at(site)} has no port on its ${SIDE_NAMES[side!]} side. Rotate it first`;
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

/** Everything that decides which sides are used. Each corridor gets its place in the list as its id. */
const layoutOf = (state: SimState, others: readonly Job[], links: readonly Link[]): PortLayout => ({
  structures: sitesOf(state, others), pieces: piecesOf(state, others), corridors: links.map((l, id) => ({ ...l, id })),
});

/**
 * Why a side would serve two neighbours at once (D60). Asked when the player orders something, never
 * of what is there already. `now` is what counts as there, and `then` adds the change.
 */
function sharedReason(
  state: SimState, others: readonly Job[], ids: readonly number[], now: readonly Link[], then: readonly Link[],
): string | undefined {
  const [before, after] = [now, then].map((links) => layoutOf(state, others, links)) as [PortLayout, PortLayout];
  for (const id of ids) {
    const shared = sharedSide(after, id);
    if (!shared || sharedSide(before, id)?.side === shared.side) continue;
    const { from, to } = then[Math.min(...shared.links)]!;
    const nameAt = (end: number) => at(siteById(state, end, others)!);
    return `The ${SIDE_NAMES[shared.side]} side of ${nameAt(id)} is taken by ${nameAt(from)} → ${nameAt(to)}`;
  }
  return undefined;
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

/** What a Junction carries: one kind of cargo, set by its oldest corridor (D63). Undefined for all else, or without one. */
const cargoOf = ({ id, kind }: Pick<Sited, 'id' | 'kind'>, links: readonly Link[]): ChannelId | undefined =>
  isRelay(kind) ? links.find((l) => l.from === id || l.to === id)?.channel : undefined;

/** The same for a Junction in the game, or one that is planned. */
export function junctionCargo(state: SimState, id: number, others: readonly Job[] = orderedJobs(state)): ChannelId | undefined {
  const site = siteById(state, id, others);
  return site && cargoOf(site, linksOf(state, others));
}

/**
 * Why a Junction takes no further corridor in or out (D67). It joins several into one, or splits one
 * into several, but never both.
 */
function relayFull(site: Sited, way: PortWay, links: readonly Ends[]): string | undefined {
  const { relay } = structureDef(site.kind);
  if (!relay) return undefined;
  const count = { in: links.filter((l) => l.to === site.id).length, out: links.filter((l) => l.from === site.id).length };
  const then = { ...count, [way]: count[way] + 1 };
  if (Math.min(then.in, then.out) <= 1 && Math.max(then.in, then.out) <= relay.branches) return undefined;
  const now = count.in > 1 ? `joins ${count.in} corridors into 1` : count.out > 1 ? `splits 1 corridor into ${count.out}` : 'is full';
  return `${at(site)} ${now} already. Build another Junction to go on`;
}

/** Why two buildings get no corridor on a channel, whatever way it would take. */
function pairReason(source: Keeps & Sited, target: Keeps & Sited, channel: ChannelId, links: readonly Link[]): string | undefined {
  if (source.id === target.id) return 'Pick another structure';
  if (sharedResources(source.kind, target.kind, channel).length === 0) {
    return `${structureDef(target.kind).label} takes nothing from here`;
  }
  for (const site of [source, target]) {
    const cargo = cargoOf(site, links);
    if (cargo && cargo !== channel) return `${at(site)} carries ${CHANNELS.find((c) => c.id === cargo)!.label}. A Junction carries one kind of cargo`;
  }
  const same = links.filter((c) => c.channel === channel);
  if (same.some((c) => c.from === source.id && c.to === target.id)) return 'Already linked';
  const isReturn = same.some((c) => c.from === target.id && c.to === source.id);
  if (isReturn && !canReturn(source, target, channel)) return 'Already linked the other way. Corridors run one way';
  return relayFull(source, 'out', links) ?? relayFull(target, 'in', links);
}

/** Why a building that keeps to one good would never let this corridor run. */
function goodsReason(from: Keeps, to: Keeps, channel: ChannelId): string | undefined {
  if (linkGoods(from, to, channel).length > 0) return undefined;
  const [site, good] = to.stores ? [to, to.stores] : [from, from.stores!];
  return `This ${nameOf(site)} stores only ${resourceDef(good).label}`;
}

/**
 * What a line between two buildings can carry: what it was laid for, or if they share none of that,
 * the only other kind that they do share (D62). A Junction takes only what it carries already (D63).
 */
export function cargoBetween(state: SimState, line: JoinedLine, others: readonly Job[] = []): ChannelId {
  const [from, to] = [siteById(state, line.from, others)!, siteById(state, line.to, others)!];
  const relays = [from, to].filter((s) => isRelay(s.kind));
  const links = relays.length === 0 ? [] : linksOf(state, others).filter((l) => !l.pieces?.includes(line.pieces[0]!.id));
  const kinds = [...new Set(sharedResources(from.kind, to.kind).map((r) => resourceDef(r).channel))]
    .filter((kind) => relays.every((s) => (cargoOf(s, links) ?? kind) === kind));
  return kinds.length === 1 ? kinds[0]! : line.channel;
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
    const links = linksOf(state, others);
    const isOwn = (link: Ends) => link.pieces?.includes(line.pieces[0]!.id) === true;
    return joinReason(state, line, others) ?? goodsReason(from, to, line.channel)
      ?? sharedReason(state, others, [from.id, to.id], links.filter((l) => !isOwn(l)), links);
  }
  if (line.from === null) return undefined;
  const from = siteById(state, line.from, others)!;
  const { hex } = line.pieces[0]!;
  const gives = structureDef(from.kind).slots.some((s) => s.offers && resourceDef(s.resource).channel === line.channel);
  if (!gives) return `${nameOf(from)} gives nothing of that kind`;
  const isOwn = (link: Ends) => link.pieces?.includes(line.pieces[0]!.id) === true;
  return outTaken(state, line.from, others, isOwn) ?? relayFull(from, 'out', linksOf(state, others)) ?? (fitsFacing(from, hex, 'out') ? undefined : wrongSide(from, hex, 'out'));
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

/** Why the sides of storage cannot be forced like this (D35). */
export function checkSides(state: SimState, id: number, forced: Sides): string | undefined {
  const others = orderedJobs(state);
  const siteOf = (other: number): Sited => {
    const site = siteById(state, other, others)!;
    return other === id ? { ...site, forced } : site;
  };
  return blockedSide(state, id, siteOf, others.filter((j) => j.type === 'link'));
}

/**
 * Turns a building and takes away the links that do not fit then, one by one (D61). A pair of links
 * that lean on each other stays if it still can. Of two that would share a side, the older one stays.
 * Lines of pieces come apart, but the pieces stay where they are.
 */
export function turnTo(state: SimState, id: number, facing: number): SimState {
  const wrongIn = (s: SimState, link: Ends, links: readonly Ends[]) =>
    wrongLinkEnd(s, link, (other) => siteById(s, other, orderedJobs(s))!, links)?.id;
  const before = linksOf(state, orderedJobs(state));
  /** Whether its other end did not fit before either. Then it may stay, like in any other change. */
  const wasWrong = (link: Link) => before.includes(link) && wrongIn(state, link, before) !== undefined;

  let next = joinLines({ ...state, structures: state.structures.map((s) => (s.id === id ? { ...s, facing } : s)) });
  for (;;) {
    const others = orderedJobs(next);
    const links = linksOf(next, others);
    const isOwn = (l: Link) => !l.pieces?.length && (l.from === id || l.to === id);
    const wrong = links.find((l) => {
      if (!isOwn(l)) return false;
      const end = wrongIn(next, l, links);
      return end !== undefined && (end === id || !wasWrong(l));
    }) ?? sharedSide(layoutOf(next, others, links), id)?.links.map((i) => links[i]!).filter(isOwn).at(-1);
    if (!wrong) return joinUp(pruneJobs(next));
    const job = others.find((j) => j === wrong);
    next = job ? cancelJob(next, job) : { ...next, corridors: next.corridors.filter((c) => c !== wrong) };
  }
}

/** A corridor, or a link that is ordered. */
export type AnyLink = Corridor | JobOf<'link'>;

/** What a command does to the corridors of a building, to show it before it happens (D61). */
export function linkChanges(before: SimState, after: SimState, id: number): Readonly<Record<'kept' | 'added' | 'dropped', readonly AnyLink[]>> {
  const at = (s: SimState): AnyLink[] =>
    [...s.corridors, ...orderedJobs(s).filter((j) => j.type === 'link')].filter((l) => l.from === id || l.to === id);
  const [old, now] = [at(before), at(after)];
  const isIn = (list: readonly AnyLink[]) => (link: AnyLink) => list.some((l) => l.id === link.id);
  return { kept: now.filter(isIn(old)), added: now.filter((l) => !isIn(old)(l)), dropped: old.filter((l) => !isIn(now)(l)) };
}

/**
 * The laid corridors that a turn would cut (D62). Bays that touch let go by themselves, but these
 * the player has drawn, so the player has to agree.
 */
export const cutByTurn = (state: SimState, turned: SimState, id: number): Corridor[] =>
  state.corridors.filter((c) => c.pieces.length > 0 && (c.from === id || c.to === id) && !turned.corridors.some((x) => x.id === c.id));

/** Names a corridor by its two ends. */
export const corridorName = (state: SimState, { from, to }: Corridor): string =>
  [from, to].map((id) => at(structureById(state, id)!)).join(' → ');

/** One side of a building that takes in or gives out, as it is used. */
export interface PortView {
  readonly way: PortWay;
  /** The corridors on it, by id. One that is only ordered has the id of its job, and a line that is not laid yet has none. */
  readonly links: readonly (number | undefined)[];
}

/** Only what matters for the sides of a building: those beside it, and their corridors with both ends. A large base has much more. */
function near(state: SimState, id: number): SimState {
  const { hex } = structureById(state, id)!;
  const beside = new Set(state.structures.flatMap((s) => (distance(s.hex, hex) <= 1 ? [s.id] : [])));
  const corridors = state.corridors.filter((c) => beside.has(c.from) || beside.has(c.to));
  const ends = new Set(corridors.flatMap((c) => [c.from, c.to]));
  // An open line can end anywhere, so buildings at pieces stay too.
  const atPieces = new Set(state.pieces.flatMap((p) => [hexBefore(p), hexAfter(p)]).map(hexKey));
  return {
    ...state, corridors,
    structures: state.structures.filter((s) => beside.has(s.id) || ends.has(s.id) || atPieces.has(hexKey(s.hex))),
  };
}

/**
 * The sides of a building as its corridors use them, once these jobs are done (D61). Null is a wall
 * without a port, or a side on Auto that nothing uses.
 */
export function portViews(state: SimState, id: number, others: readonly Job[] = []): readonly (PortView | null)[] {
  if (others.length === 0) state = near(state, id);
  const site = siteById(state, id, others)!;
  const links = linksOf(state, others);
  const layout = layoutOf(state, others, links);
  const { sides, byCorridor } = portsOf(layout, id);

  return fixedSides(site).map((fixed, side) => {
    const way = fixed ?? sides[side];
    if (!way || way === 'none') return null;
    const own = links.flatMap((l, i) => (byCorridor.get(i) === side ? [(l as { readonly id?: number }).id] : []));
    return { way, links: own };
  });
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

/**
 * Why a job cannot get at the goods it was ordered for (D45): their source is gone and nothing else
 * covers them, or no claimed path leads there.
 */
function checkSources(state: SimState, job: Job, others: readonly Job[]): string | undefined {
  if (entries(job.paid).length === 0) return undefined;
  const site = jobSite(state, job, others);
  const lost = missingGoods(job);
  const isLost = entries(lost).length > 0 && entries(planSources(state, site, lost, others).short).length > 0;
  return isLost || cutSources(state, job, others).length > 0 ? SOURCE_UNAVAILABLE : undefined;
}

/** Goods set aside for a job that no claimed path joins to its site. */
function cutSources(state: SimState, job: Job, others: readonly Job[]): Source[] {
  if (job.sources.length === 0) return [];
  const reach = haulReach(state, jobSite(state, job, others), others);
  return job.sources.filter(({ from }) => {
    const hex = from === null ? undefined : structureById(state, from)?.hex;
    return from !== null && !(hex && reach(hex));
  });
}

/** Whether a bot has no slots for what a job would fetch, or for what it would make (D45, D48). */
export function lacksRoom(state: SimState, job: Job, bot: Bot): boolean {
  const waiting = { ...job, carried: {}, sources: job.sources.filter((s) => s.from !== null) };
  const beside = packBeside({ ...state, jobs: state.jobs.filter((j) => j.id !== job.id) }, bot);
  const made = handYield(state, job);
  const hasOwn = job.sources.some((s) => s.from === null && s.amount > 0);
  return (entries(made).length > 0 && isPackFull(beside, made)) || (!hasOwn && hasNoRoom(waiting, beside));
}

/** Unloads a bot, and drops orders to unload what is gone by now. */
export const putDown = (state: SimState, bot: Bot, structure: number, resource: ResourceId, most?: number): SimState =>
  pruneJobs(unload(state, bot, structure, resource, most));

/**
 * Micro-units of a good that an order to load would take from a building: what lies there free, as
 * far as it fits into the robot once these orders are done (D55).
 */
export function loadAmount(state: SimState, structure: number, resource: ResourceId, others: readonly Job[] = orderedJobs(state)): number {
  const coming = others.map((j) => (j.type === 'load' ? j.paid : handYield(state, j)));
  const going = others.flatMap((j) => (j.type === 'unload' ? [{ [j.resource]: j.amount ?? Infinity }] : []));
  const held = lessAmounts(sumAmounts(packBeside(state, state.bots[0]!), ...coming), ...going);
  return Math.min(structureById(state, structure)?.stock[resource] ?? 0, roomInSlots(BACKPACK_SLOTS, held, resource));
}

/** Why an order to load is refused. Once it is given, its goods are set aside and nothing here stops it. */
function checkLoad(state: SimState, { structure: id, resource }: JobOf<'load'>, others: readonly Job[]): string | undefined {
  const { hex, stock } = structureById(state, id)!;
  const { label } = resourceDef(resource);
  if (!canCome(state, hex)) return NO_CLAIMED_PATH;
  if (!stock[resource]) return reservedAt(orderedJobs(state), id)[resource] ? `All ${label} here is set aside for orders` : `No ${label} here`;
  return loadAmount(state, id, resource, others) > 0 ? undefined : `The robot has no room for ${label}`;
}

/** No bot has room, and none can put something away to get it. */
const checkPack = (state: SimState, job: Job): string | undefined =>
  state.bots.every((b) => lacksRoom(state, job, b) && !reliefFor(state, b)) ? 'The backpack is full and no storage has room' : undefined;

/** Whether the goods can be put down now. An order that is refused for this is fine later on. */
const checkUnload = (state: SimState, job: Job): string | undefined => {
  if (job.type !== 'unload') return undefined;
  const to = structureById(state, job.structure)!;
  return canUnload(state, job.resource, to.hex) === 'no-path' ? NO_CLAIMED_PATH : unloadProblem(state, to, job.resource);
};

/** Everything that keeps a job from starting, apart from the order of the queue. */
const checkStart = (state: SimState, job: Job, others: readonly Job[]): string | undefined =>
  checkJob(state, job, others) ?? checkSources(state, job, others) ?? checkPath(state, job, others) ??
  checkUnload(state, job) ?? ((job.type === 'load' || job.type === 'walk') && !canCome(state, jobSite(state, job, others)) ? NO_CLAIMED_PATH : undefined) ??
  checkPack(state, job);

/** Micro-units that a bot gathers or makes by hand in one job. They go into its backpack. */
export const handYield = ({ map }: SimState, job: Job): Amounts =>
  scaleAmounts((job.type === 'gather' ? terrainAt(map, job.hex)?.byHand : job.type === 'grind' ? HAND_GRIND.makes : undefined) ?? FREE, UNIT);

/**
 * Reasons to refuse an order that would be fine later on. A job already in the queue is never
 * dropped for these: its corridor then shows what stops it.
 */
export function checkOrder(state: SimState, job: Job, others: readonly Job[]): string | undefined {
  const path = checkPath(state, job, others);
  if (path) return path;
  if (job.type === 'unload') return checkUnload(state, job);
  if (job.type === 'load') return checkLoad(state, job, others);
  if (job.type === 'walk') return canCome(state, job.hex) ? undefined : NO_CLAIMED_PATH;
  if (job.type === 'relocate') return brokenByMove(state, job, others);
  if (job.type !== 'link') return undefined;
  return linkReason(state, job, others);
}

/** Why a link between buildings side by side does not work, apart from what `pairReason` says. */
function linkReason(state: SimState, link: Link, others: readonly Job[]): string | undefined {
  const [from, to] = [siteById(state, link.from, others)!, siteById(state, link.to, others)!];
  const links = linksOf(state, others);
  return goodsReason(from, to, link.channel) ?? outTaken(state, link.from, others) ?? sideReason(from, to, links)
    ?? sharedReason(state, others, [from.id, to.id], links, [...links, link]);
}

/**
 * The first corridor that a move would break, as a reason (Q2-B, D48). Bays that meet at the new
 * place as they do now are fine. A line of pieces stays where it is, so it always holds a building.
 */
function brokenByMove(state: SimState, job: JobOf<'relocate'>, others: readonly Job[]): string | undefined {
  const links = linksOf(state, others);
  const siteNow = (id: number) => siteById(state, id, others)!;
  const siteThen = (id: number): Sited => (id === job.structure ? { ...siteNow(id), hex: job.hex } : siteNow(id));
  const broken = links.find((l) => {
    if (l.from !== job.structure && l.to !== job.structure) return false;
    const [from, to] = [siteThen(l.from), siteThen(l.to)];
    return (l.pieces?.length ?? 0) > 0 || distance(from.hex, to.hex) !== 1 || wrongEnd(from, to, links) !== undefined;
  });
  return broken && `It would break ${at(siteNow(broken.from))} → ${at(siteNow(broken.to))}. ${
    state.corridors.includes(broken as Corridor) ? 'Unlink it' : 'Cancel that link'} first`;
}

const willBeClaimed = (state: SimState, hex: Axial, others: readonly Job[]): boolean =>
  isClaimed(state.map, hex) || others.some((j) => j.type === 'claim' && equals(j.hex, hex));

/** Why a hex is not free, or undefined if nothing is there and nothing is planned there. A piece takes its hex too (D42). */
function takenReason(state: SimState, hex: Axial, others: readonly Job[], onPiece = false): string | undefined {
  if (!onPiece && pieceAt(state, hex)) return 'A corridor lies here. Remove that piece first';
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
  return sourceReason(state, hex) ?? takenReason(state, hex, others);
}

/** Why something does not go on a hex because of a source of power, which takes only its own tap (D58). */
function sourceReason({ map }: SimState, hex: Axial, taps?: TapKind): string | undefined {
  const deposit = depositAt(map, hex);
  const tap = deposit?.source?.tap;
  if (tap === taps) return undefined;
  if (tap) return `Only a ${tapLabel(tap)} fits on a ${deposit!.label}`;
  return `Stands only on a ${SOURCE_NAMES[taps!]}`;
}

function checkPlacement(state: SimState, hex: Axial, kind: StructureKind, others: readonly Job[], onPiece = false): string | undefined {
  const terrain = terrainAt(state.map, hex);
  if (!terrain) return 'Outside the region';
  if (!willBeClaimed(state, hex, others)) return 'Claim this hex first';
  const taken = takenReason(state, hex, others, onPiece);
  if (taken) return taken;
  if (!allowsTerrain(kind, terrain.id)) return `Cannot stand on ${terrain.label}`;
  const { beside, taps, terrainTech } = structureDef(kind);
  const locked = missingTech(state, terrainTech?.[terrain.id]);
  if (locked) return locked;
  const source = sourceReason(state, hex, taps);
  if (source) return source;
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

function missingTech({ techs }: SimState, tech: TechId | undefined): string | undefined {
  if (!tech || techs.includes(tech)) return undefined;
  const { label, taps, components } = techDef(tech);
  if (components !== undefined) return `Research ${label} first`;
  return taps === undefined ? `Needs ${label}` : `Needs ${label}: tap a heat vent first`;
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
      };
    },
  },

  build: {
    check: (state, job, others) =>
      missingTech(state, structureDef(job.kind).tech) ?? checkPlacement(state, job.hex, job.kind, others, isRelay(job.kind)),
    site: (_, { hex }) => hex,
    cost: (_, { kind }) => structureDef(kind).cost,
    ticks: (_, { kind }) => structureDef(kind).buildTicks,
    finish(state, { id, hex, kind, paid, facing }) {
      const built = { ...newStructure(id, kind, hex, {}, paid, facing), source: tappedAt(state, hex, kind) };
      const structures = byId([...state.structures, built]);
      const next = { ...state, structures, techs: discover(state.techs, structures.filter((s) => s.source).length) };
      const piece = isRelay(kind) ? pieceAt(state, hex) : undefined;
      return piece ? replacePiece(next, piece, id) : next;
    },
  },

  relocate: {
    check(state, job, others) {
      const structure = structureById(state, job.structure);
      return (structure && blockedMove(state, structure)) ?? checkMove(state, job, others);
    },
    site: (_, { hex }) => hex,
    cost: () => FREE,
    ticks: (state, job) => structureDef(structureById(state, job.structure)!.kind).buildTicks,
    // An order that would break a corridor is refused (Q2-B). One that came later is left behind here.
    finish(state, { structure: id, hex }) {
      const structures = state.structures.map((s) => (s.id === id ? { ...s, hex, source: tappedAt(state, hex, s.kind) } : s));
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
      return bendReason({ in: takes, out }) ?? checkPiecePlace(state, hex, others);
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
      unlinked: state.unlinked.filter((pair) => !(pair.includes(from) && pair.includes(to))),
      structures: state.structures.map((s) =>
        s.cutOff && (s.id === from || s.id === to) ? { ...s, cutOff: false } : s,
      ),
      corridors: byId([
        ...state.corridors, { id, from, to, channel, pieces: [], tier: 0, flow: 0, moved: {}, status: 'idle' },
      ]),
    }),
  },

  upgrade: {
    check(state, { corridor: id }, others) {
      const corridor = corridorById(state, id);
      if (!corridor) return 'That corridor is gone';
      const tier = CORRIDOR_TIERS[corridor.tier + 1];
      if (!tier) return 'Already the best tier';
      const planned = others.some((j) => j.type === 'upgrade' && j.corridor === id);
      return planned ? 'Already being upgraded' : missingTech(state, tier.tech);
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

  // What it brings goes into the backpack, and stays there (D50).
  gather: {
    check(state, { hex }, others) {
      const known = survey(state.map, hex);
      if (known.kind === 'outside') return 'Outside the region';
      if (known.kind === 'fog') return 'Not explored yet';
      if (known.kind === 'unreadable' || !known.terrain.byHand) return 'There is nothing to gather by hand here';
      return willBeClaimed(state, hex, others) ? undefined : 'Claim this hex first';
    },
    site: (_, { hex }) => hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.gather,
    finish: (state) => state,
  },

  // It uses up its price. What it makes goes the same way as what is gathered.
  grind: {
    check: (state, { hex }, others) =>
      !inMap(state.map, hex) ? 'Outside the region' : willBeClaimed(state, hex, others) ? undefined : 'Claim this hex first',
    site: (_, { hex }) => hex,
    cost: () => HAND_GRIND.takes,
    ticks: () => JOB_BASE_TICKS.grind,
    finish: (state) => state,
  },

  // Its goods are set aside where they lie, and what the bot picked up is its own by now (D55).
  load: {
    check(state, { structure: id, resource }) {
      const structure = structureById(state, id);
      if (!structure) return 'That structure is gone';
      const [{ label, channel }, { label: name }] = [resourceDef(resource), structureDef(structure.kind)];
      if (channel !== 'solids') return `The robot carries no ${label}`;
      return gives(structure.kind, resource) ? undefined : `${name} has no ${label} to give`;
    },
    site: (state, { structure }) => structureById(state, structure)!.hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.load,
    // What did not fit after all stays there.
    finish: (state, { sources }) => putBack(state, sources),
  },

  // It takes all there is of the good by then, or its amount. What does not fit stays in the backpack.
  unload: {
    check(state, { structure, resource }) {
      if (!structureById(state, structure)) return 'That structure is gone';
      return canUnload(state, resource, ORIGIN) === 'none' ? `The robot holds no free ${resourceDef(resource).label}` : undefined;
    },
    site: (state, { structure }) => structureById(state, structure)!.hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.unload,
    finish(state, { structure, resource, amount }) {
      const { hex } = structureById(state, structure)!;
      const bot = state.bots.find((b) => equals(b.hex, hex) && (b.cargo[resource] ?? 0) > 0);
      return bot ? putDown(state, bot, structure, resource, amount ?? undefined) : state;
    },
  },

  walk: {
    check({ map }, { hex }) {
      const terrain = terrainAt(map, hex);
      if (!terrain) return 'Outside the region';
      if (!isClaimed(map, hex)) return 'The robot walks only on your land';
      return isHaulGround(map, hex) ? undefined : `The robot cannot walk onto ${terrain.label}`;
    },
    site: (_, { hex }) => hex,
    cost: () => FREE,
    ticks: () => JOB_BASE_TICKS.walk,
    finish: (state) => state,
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

/** Puts a Junction in the place of a piece. A corridor that went through here goes to it and on from it (D63). */
function replacePiece(state: SimState, piece: Piece, junction: number): SimState {
  const cut = state.corridors.find((c) => c.pieces.includes(piece.id));
  const pieces = state.pieces.filter((p) => p !== piece);
  if (!cut) return { ...state, pieces };
  const [before, after] = splitAt(cut, junction, piece.id);
  const corridors = state.corridors.map((c) => (c === cut ? before : c));
  return { ...state, pieces, nextId: state.nextId + 1, corridors: [...corridors, { ...after, id: state.nextId }] };
}

const byId = <T extends { readonly id: number }>(list: T[]): T[] =>
  list.sort((a, b) => a.id - b.id);

const ruleFor = (job: Job) => RULES[job.type] as JobRule<Job>;

/** D14: why waste keeps a structure where it is. */
export function blockedByWaste(state: SimState, structure: Structure): string | undefined {
  const [blocker] = clearances(state, structure);
  return blocker && `Must be empty of ${resourceDef(blocker.resource).label} first`;
}

/** Goods other than this one that lie in storage set aside for an order (D45), as a reason. */
export function blockedByReserve(state: SimState, { id }: Structure, resource: ResourceId | null = null): string | undefined {
  const other = entries(reservedAt(orderedJobs(state), id)).find(([good]) => good !== resource);
  return other && `Still holds ${amountOf(other[1])} ${resourceDef(other[0]).label} for an order`;
}

/** Why what it holds keeps a structure from being moved. A hub has to be empty (D32). */
export function blockedMove(state: SimState, structure: Structure): string | undefined {
  if (structureDef(structure.kind).storageSlots === undefined) return blockedByWaste(state, structure);
  const goods = blockedByGoods(structure, null) ?? blockedByReserve(state, structure);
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
  /** Whole units it takes. */
  readonly pays: Amounts;
  /** Where they would come from (D45). If some are missing, these are all there are. */
  readonly sources: readonly Source[];
  /** Goods of the same kinds that do not count, and why. */
  readonly leftOut: readonly LeftOut[];
  /** Whole units that are missing from a fixed price. */
  readonly short: Amounts;
  readonly shortEu: number;
}

const claimsIn = (jobs: readonly Job[]): number => jobs.filter((j) => j.type === 'claim').length;

export function quoteJob(
  state: SimState, job: Job, others: readonly Job[] = orderedJobs(state).filter((j) => j.id !== job.id),
): Quote {
  if (job.type === 'load') {
    const { structure: from, resource } = job;
    const amount = loadAmount(state, from, resource, others);
    return { eu: null, fromBank: 0, pays: FREE, sources: [{ from, resource, amount }], leftOut: [], short: FREE, shortEu: 0 };
  }
  const cost = ruleFor(job).cost(state, job, others);
  if (typeof cost !== 'number') {
    return { eu: null, fromBank: 0, pays: cost, ...sourcesFor(state, job, cost, others), shortEu: 0 };
  }
  const { fromBank, pays, short } = settle(cost, purseOf(state));
  return { eu: cost, fromBank, pays, ...sourcesFor(state, job, pays, [...others, job]), shortEu: short };
}

/** Where the price of a job would come from, and what is missing in whole units. */
function sourcesFor(state: SimState, job: Job, price: Amounts, others: readonly Job[]): Sourcing {
  if (entries(price).length === 0) return { sources: [], short: FREE, leftOut: [] };
  const plan = planSources(state, jobSite(state, job, others), scaleAmounts(price, UNIT), others);
  return { ...plan, short: wholeUnits(plan.short) };
}

const wholeUnits = (amounts: Amounts): Amounts =>
  Object.fromEntries(entries(amounts).map(([id, n]) => [id, Math.ceil(n / UNIT)]));

export const isCovered = ({ short, shortEu }: Quote): boolean =>
  shortEu === 0 && entries(short).length === 0;

const listGoods = (units: Amounts): string =>
  entries(units).map(([id, n]) => `${n} ${resourceDef(id).label}`).join(', ');

/** Micro-units in words, with one decimal if they are not whole. It never says more than there is. */
export const amountOf = (micro: number): string =>
  micro % UNIT === 0 ? String(micro / UNIT) : micro < UNIT / 10 ? 'under 0.1' : (Math.floor(micro / (UNIT / 10)) / 10).toFixed(1);

const listAmounts = (amounts: Amounts): string =>
  entries(amounts).map(([id, n]) => `${amountOf(n)} ${resourceDef(id).label}`).join(', ');

const WHY_LEFT_OUT: Readonly<Record<LeftOut['why'], string>> = { switch: 'build pickup is off', path: 'no claimed path' };

/** Goods that an order could use if the player changed something, for example "Not used: 40 Scrap in Storage Yard (build pickup is off)". */
export const leftOutNote = (leftOut: readonly LeftOut[]): string | undefined =>
  leftOut.length === 0 ? undefined : `Not used: ${leftOut
    .map(({ kind, why, goods }) => `${listAmounts(goods)} in ${structureDef(kind).label} (${WHY_LEFT_OUT[why]})`).join(', ')}`;

/** Where the goods of an order come from, for example "20 Scrap from Storage Yard (0,-1)". */
export function sourceList(state: SimState, sources: readonly Source[]): string {
  const isSame = (a: Source) => (b: Source) => a.from === b.from && a.resource === b.resource;
  return sources.filter((s, i) => sources.findIndex(isSame(s)) === i).map((s) => {
    const amount = sources.filter(isSame(s)).reduce((sum, { amount: n }) => sum + n, 0);
    const place = s.from === null ? 'the backpack' : at(structureById(state, s.from)!);
    return `${amountOf(amount)} ${resourceDef(s.resource).label} from ${place}`;
  }).join(', ');
}

/** Why an order was refused, for a player who cannot pay for it. */
export const priceReason = ({ eu, pays, short, shortEu, leftOut }: Quote): string => {
  if (eu !== null) return `Costs ${eu} EU. Missing: ${shortEu} EU`;
  const note = leftOutNote(leftOut);
  return `Costs ${listGoods(pays)}. Missing: ${listGoods(short)}${note ? `. ${note}` : ''}`;
};

/** The price of several jobs together, each quoted after the ones before it were paid. */
export function sumQuotes(quotes: readonly Quote[]): Quote {
  if (quotes.length === 1) return quotes[0]!;
  const pays = sumAmounts(...quotes.map((q) => q.pays));
  const add = (pick: (q: Quote) => number | null) => quotes.reduce((sum, q) => sum + (pick(q) ?? 0), 0);
  return {
    eu: quotes.some((q) => q.eu !== null) ? add((q) => q.eu) : null,
    fromBank: add((q) => q.fromBank), pays, short: sumAmounts(...quotes.map((q) => q.short)), shortEu: add((q) => q.shortEu),
    sources: quotes.flatMap((q) => q.sources),
    // What is left out stays where it is, so every quote names the same.
    leftOut: quotes.flatMap((q) => q.leftOut).filter((l, i, all) =>
      all.findIndex((o) => o.kind === l.kind && o.why === l.why) === i),
  };
}

/** Sets the goods for one job aside at their sources, takes its EU from the bank, and notes both on the job. */
export function payForJob(state: SimState, { id }: Job, { fromBank, sources }: Quote): SimState {
  const [paid, paidEu] = [sumAmounts(...sources.map((s) => ({ [s.resource]: s.amount }))), fromBank * UNIT];
  const { expansion } = state;
  return {
    ...takeOut(state, sources),
    expansion: { ...expansion, bankedEu: expansion.bankedEu - paidEu },
    jobs: state.jobs.map((j) => (j.id === id ? { ...j, staged: false, paid, paidEu, sources } : j)),
  };
}

/** Ticks of work once the bot is there, with today's tools. */
export const jobTicks = (state: SimState, job: Job, others = openJobs(state)): number =>
  toolTicks(ruleFor(job).ticks(state, job, others), JOB_PERCENT[job.type], BY_HAND.includes(job.type) ? 0 : state.tooling);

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
  // Pieces laid before their other end stood there may be set to a cargo that it does not take.
  const cargo = new Map<number, ChannelId>();
  const lines = linesOf(state).filter(hasBothEnds).map((line): JoinedLine => {
    const channel = cargoBetween(state, line);
    if (channel === line.channel) return line;
    for (const { id } of line.pieces) cargo.set(id, channel);
    return { ...line, channel };
  });
  if (cargo.size > 0) state = { ...state, pieces: state.pieces.map((p) => (cargo.has(p.id) ? { ...p, channel: cargo.get(p.id)! } : p)) };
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
    const corridor = refresh({ id: next.nextId, from, to, channel, pieces: [], tier: 0, flow: 0, moved: {}, status: 'idle' }, line);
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
  return mendSources(joinUp(job.type === 'relocate' ? pruneJobs(done) : done));
}

/**
 * Looks after goods that are set aside where they cannot be fetched any more, because the building
 * is gone or no claimed path leads there (D45). They go back to storage, and the job gets others
 * at once if there are enough. If not, it says "Source unavailable" until there are.
 */
export function mendSources(state: SimState): SimState {
  for (const { id } of orderedJobs(state)) {
    const find = () => orderedJobs(state).find((j) => j.id === id)!;
    const others = orderedJobs(state).filter((j) => j.id !== id);
    const cut = cutSources(state, find(), others);
    if (cut.length > 0) {
      const sources = find().sources.filter((s) => !cut.includes(s));
      state = putBack(changeJob(state, id, { sources }), cut);
    }
    const job = find();
    if (entries(missingGoods(job)).length > 0) state = replaceLost(state, job, others) ?? state;
  }
  return state;
}

const changeJob = (state: SimState, id: number, change: Partial<Pick<Job, 'sources'>>): SimState => ({
  ...state,
  jobs: state.jobs.map((j) => (j.id === id ? { ...j, ...change } : j)),
  bots: state.bots.map((b) => (b.job?.id === id ? { ...b, job: { ...b.job, ...change } } : b)),
});

/** Sets new goods aside for those that a job has lost, all of them or none. */
function replaceLost(state: SimState, job: Job, others: readonly Job[]): SimState | undefined {
  // A bot that is under way has its hands full, so it takes nothing more from its own backpack.
  const isActive = state.bots.some((b) => b.job?.id === job.id);
  const { sources, short } = planSources(state, jobSite(state, job, others), missingGoods(job), others, !isActive);
  if (entries(short).length > 0) return undefined;
  return changeJob(takeOut(state, sources), job.id, { sources: [...job.sources, ...sources] });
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
 * The first job that can start now. All of them are paid. One that waits for land or for a
 * structure is passed over, so it never holds up the rest.
 */
export const nextJob = (state: SimState): Job | undefined =>
  state.jobs.find((j) => !j.staged && checkStart(state, j, []) === undefined && !heldUp(state, j));

/** Takes a job out of the queue for a bot, with goods set aside for all of it. */
export function startJob(state: SimState, job: Job): { state: SimState; job: Job } {
  const isWhole = entries(missingGoods(job)).length === 0;
  const ready = isWhole ? state : replaceLost(state, job, [])!;
  const { sources } = ready.jobs.find((j) => j.id === job.id)!;
  // What is in the backpack already does not have to be fetched.
  const packed = sources.filter((s) => s.from === null).map((s) => ({ [s.resource]: s.amount }));
  const started = {
    ...job, sources: sources.filter((s) => s.from !== null), carried: sumAmounts(...packed),
    remainingTicks: jobTicks(state, job, []),
  };
  return { state: { ...ready, jobs: ready.jobs.filter((j) => j.id !== job.id) }, job: started };
}

/**
 * Puts the job of a bot back at the front of the queue, to start again later. What was brought so
 * far stays at the site, and what is in the backpack stays there until the job or storage takes it.
 */
export const requeueJob = (state: SimState, job: Job): SimState => ({
  ...state,
  bots: state.bots.map((b) => (b.job === job ? { ...b, job: null, cargo: sumAmounts(b.cargo, job.carried) } : b)),
  jobs: [{ ...job, carried: {}, remainingTicks: 0 }, ...state.jobs],
});

/** Whether a bot stands at its job and works on it. Walks and trips for goods do not count. */
export function isAtWork(state: SimState, bot: Bot): boolean {
  if (!bot.job || bot.next) return false;
  const beside = packBeside(state, bot);
  return stageOf(bot.job, beside) === 'working' && equals(bot.hex, goalOf(state, bot.job, beside));
}

/**
 * Sends the first bot to a hex before anything else (D65). It turns around at once if it is only on
 * its way, and that job is next after the walk, with its goods still set aside on the bot. Work that
 * has begun is finished first, because it would start over. A new walk takes the place of the last.
 */
export function walkTo(state: SimState, hex: Axial): SimState {
  const walk: Job = { ...UNPAID, id: state.nextId, type: 'walk', staged: false, hex };
  const [bot, ...others] = state.bots as [Bot, ...Bot[]];
  const jobs = state.jobs.filter((j) => j.type !== 'walk');
  const next = { ...state, nextId: state.nextId + 1 };
  if (isAtWork(state, bot) && bot.job!.type !== 'walk') return { ...next, jobs: [walk, ...jobs] };
  const { job } = bot;
  const held = entries(job?.carried ?? FREE).map(([resource, amount]): Source => ({ from: null, resource, amount }));
  const paused = job && job.type !== 'walk' ? [{ ...job, sources: [...held, ...job.sources], carried: FREE, remainingTicks: 0 }] : [];
  return { ...next, bots: [{ ...bot, job: null }, ...others], jobs: [walk, ...paused, ...jobs] };
}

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
 * Takes jobs out and gives back what was paid for them (D45). Goods that nobody picked up yet stay
 * at their source, those at the site go to storage, and a bot is sent to bring back what it carries,
 * as far as storage in reach has room (D55). A move
 * that goes takes the orders along that were checked for the new place.
 */
function withdraw(state: SimState, jobs: readonly Job[]): SimState {
  const gone = new Set(jobs);
  const ordered = orderedJobs(state);
  ordered.forEach((job, i) => {
    const counted = (j: Job) =>
      j.type === 'relocate' && gone.has(j) && placesOf(state, job).includes(j.structure);
    if (ordered.slice(0, i).some(counted)) gone.add(job);
  });
  const eu = [...gone].reduce((sum, j) => sum + j.paidEu, 0);
  const at = state.bots.findIndex((b) => b.job && gone.has(b.job));
  const returned = state.bots[at]?.job?.carried ?? FREE;
  state = {
    ...state,
    jobs: state.jobs.filter((j) => !gone.has(j)),
    bots: state.bots.map((b) => (b.job && gone.has(b.job) ? { ...b, job: null, cargo: sumAmounts(b.cargo, b.job.carried) } : b)),
    expansion: eu > 0 ? { ...state.expansion, bankedEu: state.expansion.bankedEu + eu } : state.expansion,
  };
  for (const { sources, delivered } of gone) state = credit(putBack(state, sources), delivered);
  if (entries(returned).length === 0) return state;
  const back = returnsFor(state, state.bots[at]!, returned).map((job, i): Job => ({ ...UNPAID, id: state.nextId + i, type: 'unload', staged: false, ...job }));
  return { ...state, nextId: state.nextId + back.length, jobs: [...back, ...state.jobs] };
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
  const job = { ...UNPAID, id: 0, type: 'claim', staged: false } as const;
  // A claim has to touch land that is claimed or ordered, so nothing else of the region is looked at.
  const land = [...claimedHexes(state.map), ...others.flatMap((j) => (j.type === 'claim' ? [j.hex] : []))];
  const beside = new Map(land.flatMap(neighbors).map((hex) => [hexKey(hex), hex]));
  return [...beside.values()].flatMap((hex) => {
    if (checkJob(state, { ...job, hex }, others) !== undefined) return [];
    const eu = claimEu(state, hex, ordered);
    return [{ hex, eu, strain: strainOf(settle(eu, purse), purse) }];
  });
}
