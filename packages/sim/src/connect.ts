import { linkGoods, storesOneGood } from './accepts.ts';
import { DIRECTIONS, add, equals, type Axial } from './hex.ts';
import { lineProblem, linksOf, linesAt, linesOf, openJobs, orderedJobs, siteById, UNPAID } from './jobs.ts';
import { PIECE_SHAPES, type Bend, type JoinedLine } from './lines.ts';
import { addJob, type JobOrder } from './orders.ts';
import { fixedSides, isRelay, isStorage, type Sited } from './ports.ts';
import { resourceDef, type ResourceId } from './resources.ts';
import type { Job, SimState } from './state.ts';
import { structureDef } from './structures.ts';
import { sharedResources } from './corridors.ts';
import type { ChannelId } from './channels.ts';
import { isClaimed, terrainAt } from './world.ts';

type BuildOrder = Extract<JobOrder, { type: 'build' }>;
type LinkOrder = Extract<JobOrder, { type: 'link' }>;
type Site = NonNullable<ReturnType<typeof siteById>>;

export interface AutoLink {
  readonly order: LinkOrder;
  /** The neighbour at the other end. */
  readonly neighbor: number;
  readonly goods: readonly ResourceId[];
}

/** A neighbour that gets no corridor, and why. */
export interface SkippedNeighbor {
  readonly neighbor: number;
  readonly reason: string;
}

export interface Connections {
  /** The state with the building and its corridors as unpaid jobs, to draw them. Null if it cannot stand there. */
  readonly preview: SimState | null;
  /** Why it cannot stand there. */
  readonly reason?: string;
  readonly links: readonly AutoLink[];
  /** Lines of pieces that end here and join by themselves (D42). */
  readonly lines: readonly JoinedLine[];
  readonly skipped: readonly SkippedNeighbor[];
}

/** The one good that a yard has settled on, or will once its corridors run. */
function goodToCome(state: SimState, yard: Site, jobs: readonly Job[]): ResourceId | undefined {
  if (yard.stores) return yard.stores;
  const links = [...state.corridors, ...jobs.filter((j) => j.type === 'link')];
  for (const { from, to, channel } of links) {
    if (from !== yard.id && to !== yard.id) continue;
    const goods = linkGoods(siteById(state, from, jobs)!, siteById(state, to, jobs)!, channel);
    if (goods.length === 1) return goods[0];
  }
  return undefined;
}

/** Why goods never go this way by themselves, though the player may link it (D36). */
function neverAlone(from: Site, to: Site, channel: ChannelId): string | undefined {
  const isOpen = ({ kind }: Site) => isStorage(kind) || isRelay(kind);
  if (isOpen(from) && isOpen(to) && !(isStorage(from.kind) && isStorage(to.kind))) return 'Goods could go either way. Link it yourself';
  if (isStorage(from.kind) && isStorage(to.kind)) return 'Storage to storage. Link it yourself, one way or the other';
  const { autoFrom, convertsToEu } = structureDef(to.kind);
  if (autoFrom && !autoFrom.includes(from.kind)) {
    return `Goods there ${convertsToEu ? 'turn into EU for good' : 'are used up for research'}. Link it yourself`;
  }
  if (channel !== 'waste') return undefined;
  if (isStorage(to.kind)) return 'Waste does not go into storage by itself. Link it yourself';
  const holdsWaste = sharedResources(from.kind, to.kind, channel).some((r) => (from.stock?.[r] ?? 0) > 0);
  return isStorage(from.kind) && !holdsWaste ? 'Holds no Waste' : undefined;
}

/**
 * The corridors that a new building gets to the six hexes around it, at most one for each neighbour
 * (D36). The same checks as for a corridor that the player orders decide what fits. What does not
 * fit is left out, with the reason.
 */
export function autoConnect(start: SimState, build: BuildOrder): Connections {
  const added = addJob(start, build);
  if (typeof added === 'string') return { preview: null, reason: added, links: [], lines: [], skipped: [] };
  const { id } = added.job;
  const { state, links, skipped } = joinNeighbors(added.state, id, build.staged === true);
  return { preview: state, links, lines: linesAt(state, id, build.staged ? openJobs(state) : orderedJobs(state)), skipped };
}

/**
 * The corridors that a building gets once it is turned: to each neighbour that it has none with,
 * unless the player unlinked the two (D61).
 */
export const reconnect = (state: SimState, id: number): Pick<Connections, 'links' | 'skipped'> => joinNeighbors(state, id, false);

/** Adds what fits between a building and those around it that it has no corridor with yet. */
function joinNeighbors(state: SimState, id: number, staged: boolean): Pick<Connections, 'links' | 'skipped'> & { state: SimState } {
  const links: AutoLink[] = [];
  const skipped: SkippedNeighbor[] = [];
  const jobsNow = () => (staged ? openJobs(state) : orderedJobs(state));

  const { hex, kind } = siteById(state, id, jobsNow())!;
  const linked = linksOf(state, jobsNow())
    .flatMap(({ from, to }) => (from === id ? [to] : to === id ? [from] : []));
  const siteIds = [...state.structures, ...jobsNow().filter((j) => j.type === 'build')].map((s) => s.id);
  const sites = siteIds.filter((n) => n !== id && !linked.includes(n)).map((n) => siteById(state, n, jobsNow())!);
  const neighbors = DIRECTIONS.flatMap((d) => sites.find((s) => equals(s.hex, add(hex, d))) ?? []);
  // With only one corridor to give, a building that uses the goods comes before one that keeps them.
  if (structureDef(kind).singleOut) {
    neighbors.sort((a, b) => Number(isStorage(a.kind)) - Number(isStorage(b.kind)));
  }

  for (const neighbor of neighbors) {
    const jobs = jobsNow();
    const self = siteById(state, id, jobs)!;
    let reason: string | undefined;
    const isLinked = ([[neighbor, self], [self, neighbor]] as const).some(([from, to]) => {
      const channels = new Set(sharedResources(from.kind, to.kind).map((r) => resourceDef(r).channel));
      return [...channels].some((channel) => {
        const order: LinkOrder = {
          type: 'link', from: from.id, to: to.id, channel, ...(staged ? { staged: true } : {}),
        };
        const goods = linkGoods(from, to, channel);
        const blocker = (isUnlinked(from.id, to.id) ? 'You unlinked it. Link it yourself' : undefined) ?? neverAlone(from, to, channel) ?? otherGood(from, to, goods, jobs);
        const result = blocker ?? addJob(state, order);
        if (typeof result === 'string') {
          reason ??= result;
          return false;
        }
        ({ state } = result);
        links.push({ order, neighbor: neighbor.id, goods });
        return true;
      });
    });
    if (!isLinked) skipped.push({ neighbor: neighbor.id, reason: reason ?? 'They have no goods for each other' });
  }
  return { state, links, skipped };

  function isUnlinked(from: number, to: number): boolean {
    return state.unlinked.some((pair) => pair.includes(from) && pair.includes(to));
  }

  /** A yard that will fill with another good would never let this corridor run. */
  function otherGood(from: Sited & Site, to: Sited & Site, goods: readonly ResourceId[], jobs: readonly Job[]) {
    for (const yard of [from, to]) {
      if (!storesOneGood(yard)) continue;
      const good = goodToCome(state, yard, jobs);
      if (good && !goods.includes(good)) return `This ${structureDef(yard.kind).label} is for ${resourceDef(good).label}`;
    }
    return undefined;
  }
}

/**
 * The rotation in which a new building gets the most corridors by itself. Of several, one that gives
 * to a building that uses the goods comes before one that gives to storage. With a single way in or out,
 * one toward land where a corridor can go on comes next. Then the first.
 */
export function bestRotation(state: SimState, build: BuildOrder): number {
  const worths = DIRECTIONS.map((_, facing) => {
    const { links, lines } = autoConnect(state, { ...build, facing });
    const worth = 4 * (links.length + lines.length);
    const { singleOut, sides = [] } = structureDef(build.kind);
    if (sides.filter((s) => s !== 'none').length !== 1) return worth;
    const toUsers = singleOut && links.some(({ neighbor }) => !isStorage(siteById(state, neighbor, openJobs(state))!.kind));
    const next = add(build.hex, DIRECTIONS[fixedSides({ kind: build.kind, facing, forced: [] }).findIndex((s) => s !== 'none')] ?? { q: 0, r: 0 });
    const isOpen = isClaimed(state.map, next) && !terrainAt(state.map, next)?.noCorridor && !state.structures.some((s) => equals(s.hex, next));
    return worth + (toUsers ? 2 : 0) + (isOpen ? 1 : 0);
  });
  return worths.indexOf(Math.max(...worths));
}

/** How a single piece lies best on a hex: so that it joins two buildings, or else as many ends as it can (D42). */
export function bestBend(state: SimState, hex: Axial, channel: ChannelId, others: readonly Job[]): Bend {
  const bends = PIECE_SHAPES.flatMap(({ turn }) => DIRECTIONS.map((_, i): Bend => ({ in: i, out: (i + turn) % 6 })));
  const worth = (bend: Bend): number => {
    const lay = { ...UNPAID, id: state.nextId, type: 'lay', hex, ...bend, channel } as const;
    const jobs = [...others, lay];
    const line = linesOf(state, jobs).find((l) => l.pieces.some((p) => p.id === lay.id))!;
    if (!lineProblem(state, line, jobs)) return 10;
    return Number(line.from !== null) + Number(line.to !== null) + 2 * Number(line.pieces.length > 1);
  };
  const worths = bends.map(worth);
  return bends[worths.indexOf(Math.max(...worths))]!;
}
