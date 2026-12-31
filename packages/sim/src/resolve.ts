import { DIRECTIONS, add, distance, hexKey, type Axial } from './hex.ts';
import { cancelJob, checkJobSides, openJobs, pruneJobs, siteById } from './jobs.ts';
import { sideToward } from './lines.ts';
import { bestFacing, fitsFacing, fixedSides, wrongEnd } from './ports.ts';
import type { Corridor, Job, Piece, SimState, Structure } from './state.ts';
import { structureDef } from './structures.ts';
import { terrainDef } from './terrain.ts';
import { hexesOf, isClaimed, structureById, survey } from './world.ts';

const warn = (state: SimState, ends: readonly number[]): SimState => ({
  ...state, structures: state.structures.map((s) => (ends.includes(s.id) ? { ...s, cutOff: true } : s)),
});

/** Takes a corridor away, and marks both of its ends. It cost nothing, so nothing comes back (D41). */
const cut = (state: SimState, corridor: Corridor): SimState =>
  warn({ ...state, corridors: state.corridors.filter((c) => c !== corridor) }, [corridor.from, corridor.to]);

/**
 * Fits a game from before buildings had fixed sides (D33). Each building is turned to keep the most
 * corridors. What still does not fit is cut, or cancelled if it was only ordered. What such a save
 * paid for corridors was given back before this, when it was loaded (D41).
 */
export function resolveSides(state: SimState): SimState {
  const jobs = openJobs(state);
  const links = [...state.corridors, ...jobs.filter((j) => j.type === 'link')];
  const facings = new Map([...state.structures, ...jobs.filter((j) => j.type === 'build')].map(({ id }) => {
    const site = siteById(state, id, jobs)!;
    return [id, bestFacing(site, links, (other) => siteById(state, other, jobs)?.hex)];
  }));
  const turn = <T extends { readonly id: number; readonly facing: number }>(x: T): T => ({ ...x, facing: facings.get(x.id)! });
  state = {
    ...state,
    structures: state.structures.map(turn),
    bots: state.bots.map((b) => (b.job?.type === 'build' ? { ...b, job: turn(b.job) } : b)),
    jobs: state.jobs.map((j) => (j.type === 'build' ? turn(j) : j)),
  };

  for (;;) {
    const { corridors } = state;
    // A long one gets a way of its own in `layLongLinks`, from any side that fits.
    const wrong = corridors.find(({ from, to }) => {
      const [a, b] = [siteById(state, from, [])!, siteById(state, to, [])!];
      return distance(a.hex, b.hex) === 1 && wrongEnd(a, b, corridors);
    });
    if (!wrong) break;
    // A corridor that is gone takes jobs about it along.
    state = pruneJobs(cut(state, wrong));
  }

  for (const { id } of jobs) {
    // Cancelling one may take others along, or change what they lean on.
    const open = openJobs(state);
    const job = open.find((j) => j.id === id);
    if (job?.type !== 'link') continue;
    const others = open.filter((j) => j !== job && (job.staged || !j.staged));
    if (checkJobSides(state, job, others) !== undefined) state = cancelJob(state, job);
  }
  return state;
}

/** How a building with one way out stands that gives out on this side. */
const outOn = (site: Pick<Structure, 'kind'>, side: number): number =>
  DIRECTIONS.findIndex((_, facing) => fixedSides({ kind: site.kind, facing, forced: [] })[side] === 'out');

/**
 * Fits a game from before the sides of D62. A Grinder is turned so that every side goes the way it
 * went, and an Extractor so that it gives out where its corridor begins. A long corridor of an even
 * older game turns it when it is laid.
 */
export function keepSides(state: SimState): SimState {
  const jobs = openJobs(state);
  const facingOf = (site: Pick<Structure, 'id' | 'kind' | 'hex' | 'facing'>): number => {
    if (site.kind === 'smelter') return (site.facing + 5) % 6;
    if (!structureDef(site.kind).singleOut || !fixedSides({ ...site, forced: [] }).includes('out')) return site.facing;
    const link = [...state.corridors, ...jobs.filter((j) => j.type === 'link')].find((l) => l.from === site.id);
    if (!link) return site.facing;
    const first = 'pieces' in link ? state.pieces.find((p) => p.id === link.pieces[0]) : undefined;
    const next = (first ?? siteById(state, link.to, jobs))?.hex;
    return next && distance(site.hex, next) === 1 ? outOn(site, sideToward(site.hex, next)) : site.facing;
  };
  const turn = <T extends Pick<Structure, 'id' | 'kind' | 'hex' | 'facing'>>(x: T): T => ({ ...x, facing: facingOf(x) });
  return {
    ...state,
    structures: state.structures.map(turn),
    bots: state.bots.map((b) => (b.job?.type === 'build' ? { ...b, job: turn(b.job) } : b)),
    jobs: state.jobs.map((j) => (j.type === 'build' ? turn(j) : j)),
  };
}

/** Drops links that were ordered between buildings apart from each other (D42). They were free, and nothing was built yet. */
export function dropLongOrders(state: SimState): SimState {
  const jobs = openJobs(state);
  const long = jobs.filter((j): j is Extract<Job, { type: 'link' }> => {
    if (j.type !== 'link') return false;
    const [a, b] = [siteById(state, j.from, jobs), siteById(state, j.to, jobs)];
    return a !== undefined && b !== undefined && distance(a.hex, b.hex) !== 1;
  });
  if (long.length === 0) return state;
  return warn({
    ...state,
    jobs: state.jobs.filter((j) => !long.some((l) => l.id === j.id)),
    bots: state.bots.map((b) => (long.some((l) => l.id === b.job?.id) ? { ...b, job: null } : b)),
  }, long.flatMap((j) => [j.from, j.to]));
}

/**
 * The shortest way over free hexes between a side that gives out and one that takes in. The first of
 * several. A building with one way out may start on any side, and is turned to it.
 */
function freeWay(from: Structure, to: Structure, isFree: (hex: Axial) => boolean): Axial[] | undefined {
  const around = (hex: Axial) => DIRECTIONS.map((d) => add(hex, d)).filter(isFree);
  const ways = around(from.hex).filter((hex) => structureDef(from.kind).singleOut || fitsFacing(from, hex, 'out')).map((hex) => [hex]);
  const seen = new Set(ways.map(([hex]) => hexKey(hex!)));
  for (const way of ways) {
    const last = way.at(-1)!;
    if (distance(last, to.hex) === 1 && fitsFacing(to, last, 'in')) return way;
    for (const hex of around(last)) {
      if (seen.has(hexKey(hex))) continue;
      seen.add(hexKey(hex));
      ways.push([...way, hex]);
    }
  }
  return undefined;
}

/**
 * Turns every corridor between buildings apart from each other into a line of pieces, the oldest
 * first (D42). It keeps its id, tier and flow. Without a free way over claimed land it is cut.
 */
export function layLongLinks(state: SimState): SimState {
  const isDry = (hex: Axial): boolean => {
    const known = survey(state.map, hex);
    return known.kind === 'known' && !terrainDef(known.terrain.id).noCorridor;
  };
  const free = new Set(hexesOf(state.map).filter((h) => isClaimed(state.map, h) && isDry(h)).map(hexKey));
  for (const { hex } of state.structures) free.delete(hexKey(hex));
  // Places that something is ordered or planned for stay free for it.
  for (const job of openJobs(state)) if (job.type === 'build' || job.type === 'relocate') free.delete(hexKey(job.hex));

  for (const corridor of state.corridors) {
    const [from, to] = [structureById(state, corridor.from)!, structureById(state, corridor.to)!];
    if (distance(from.hex, to.hex) === 1) continue;
    const way = freeWay(from, to, (hex) => free.has(hexKey(hex)));
    if (!way) {
      state = pruneJobs(cut(state, corridor));
      continue;
    }
    const laid = way.map((hex, i): Piece => ({
      id: state.nextId + i, hex, channel: corridor.channel, tier: corridor.tier,
      in: sideToward(hex, way[i - 1] ?? from.hex), out: sideToward(hex, way[i + 1] ?? to.hex),
    }));
    for (const hex of way) free.delete(hexKey(hex));
    const pieces = laid.map((p) => p.id);
    const out = sideToward(from.hex, way[0]!);
    const facing = fitsFacing(from, way[0]!, 'out') ? from.facing : outOn(from, out);
    state = {
      ...state, structures: state.structures.map((s) => (s === from ? { ...s, facing } : s)),
      nextId: state.nextId + laid.length, pieces: [...state.pieces, ...laid],
      corridors: state.corridors.map((c) => (c.id === corridor.id ? { ...c, pieces } : c)),
    };
  }
  return state;
}
