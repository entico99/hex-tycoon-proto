import { linkGoods, storesOneGood } from './accepts.ts';
import { DIRECTIONS, add, equals } from './hex.ts';
import { openJobs, orderedJobs, siteById } from './jobs.ts';
import { addJob, type JobOrder } from './orders.ts';
import { isStorage, type Sited } from './ports.ts';
import { resourceDef, type ResourceId } from './resources.ts';
import type { Job, SimState } from './state.ts';
import { structureDef } from './structures.ts';
import { sharedResources } from './corridors.ts';
import type { ChannelId } from './channels.ts';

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
  if (isStorage(from.kind) && isStorage(to.kind)) return 'Storage to storage. Link it yourself, one way or the other';
  const { autoFrom } = structureDef(to.kind);
  if (autoFrom && !autoFrom.includes(from.kind)) return 'Goods there turn into EU for good. Link it yourself';
  if (channel !== 'waste') return undefined;
  if (isStorage(to.kind)) return 'Waste does not go into storage by itself. Link it yourself';
  const holdsWaste = sharedResources(from.kind, to.kind, channel).some((r) => (from.stock?.[r] ?? 0) > 0);
  return isStorage(from.kind) && !holdsWaste ? 'Holds no Waste' : undefined;
}

/** Whether a building that gets one corridor out by itself has it, built or to come. */
const hasItsOne = (state: SimState, from: Site, jobs: readonly Job[]): boolean =>
  structureDef(from.kind).autoSingleOut === true &&
  [...state.corridors, ...jobs.filter((j) => j.type === 'link')].some((c) => c.from === from.id);

/**
 * The corridors that a new building gets to the six hexes around it, at most one for each neighbour
 * (D36). The same checks as for a corridor that the player orders decide what fits. What does not
 * fit is left out, with the reason, and costs nothing.
 */
export function autoConnect(start: SimState, build: BuildOrder): Connections {
  const added = addJob(start, build);
  if (typeof added === 'string') return { preview: null, reason: added, links: [], skipped: [] };
  let { state } = added;
  const { id } = added.job;
  const links: AutoLink[] = [];
  const skipped: SkippedNeighbor[] = [];
  const jobsNow = () => (build.staged ? openJobs(state) : orderedJobs(state));

  const siteIds = [...start.structures, ...jobsNow().filter((j) => j.type === 'build')].map((s) => s.id);
  const sites = siteIds.map((n) => siteById(state, n, jobsNow())!);
  const neighbors = DIRECTIONS.flatMap((d) => sites.find((s) => equals(s.hex, add(build.hex, d))) ?? []);
  // With only one corridor to give, a building that uses the goods comes before one that keeps them.
  if (structureDef(build.kind).autoSingleOut) {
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
          type: 'link', from: from.id, to: to.id, channel, ...(build.staged ? { staged: true } : {}),
        };
        const goods = linkGoods(from, to, channel);
        const blocker = neverAlone(from, to, channel) ?? taken(from, jobs) ?? otherGood(from, to, goods, jobs);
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
  return { preview: state, links, skipped };

  function taken(from: Site, jobs: readonly Job[]) {
    const { label } = structureDef(from.kind);
    return hasItsOne(state, from, jobs) ? `One corridor out of a ${label} is the default. Link more yourself` : undefined;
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

/** The rotation in which a new building gets the most corridors by itself. The first one of several. */
export function bestRotation(state: SimState, build: BuildOrder): number {
  const counts = DIRECTIONS.map((_, facing) => autoConnect(state, { ...build, facing }).links.length);
  return counts.indexOf(Math.max(...counts));
}
