import { isBank } from './economy.ts';
import { distance, hexKey, neighbors, type Axial } from './hex.ts';
import type { GameMap, Job, SimState } from './state.ts';
import { claimedHexes, inMap, isClaimed, ORIGIN, terrainAt } from './world.ts';

/** Why a job waits, or is refused, when bots cannot get there with goods (D39). */
export const NO_CLAIMED_PATH = 'No claimed path';

/** Steps to the nearest start, by hexKey, for every hex that can be reached. */
type Steps = ReadonlyMap<string, number>;

/** Counts the steps from these hexes, which may be any ground, over ground that is open. */
function stepsFrom(starts: readonly Axial[], isOpen: (hex: Axial) => boolean): Steps {
  const steps = new Map(starts.map((hex) => [hexKey(hex), 0]));
  const open = [...starts];
  for (const hex of open) {
    const next = steps.get(hexKey(hex))! + 1;
    for (const n of neighbors(hex)) {
      if (steps.has(hexKey(n)) || !isOpen(n)) continue;
      steps.set(hexKey(n), next);
      open.push(n);
    }
  }
  return steps;
}

/** Ground that bots build and carry goods on: claimed, and no water. */
export const isHaulGround = (map: GameMap, hex: Axial): boolean =>
  isClaimed(map, hex) && terrainAt(map, hex)!.noHauling !== true;

/** Steps to a hex over the ground that bots carry goods on. */
export const haulSteps = (map: GameMap, to: Axial): Steps => stepsFrom([to], (hex) => isHaulGround(map, hex));

/** Areas by map. They follow from the map alone, and most ticks do not change it. */
const areasByMap = new WeakMap<GameMap, ReadonlyMap<string, number>>();

/** Numbers the areas that bots can carry goods across, by hexKey. Water and unclaimed land part them. */
function haulAreas(map: GameMap): ReadonlyMap<string, number> {
  const known = areasByMap.get(map);
  if (known) return known;
  const areas = new Map<string, number>();
  for (const hex of claimedHexes(map)) {
    if (areas.has(hexKey(hex)) || !isHaulGround(map, hex)) continue;
    const area = areas.size;
    for (const key of haulSteps(map, hex).keys()) areas.set(key, area);
  }
  areasByMap.set(map, areas);
  return areas;
}

/**
 * Tells which hexes claimed land joins to a site, so that bots can carry goods between them. Claims
 * in `others` count as done.
 */
export function haulReach({ map }: SimState, site: Axial, others: readonly Job[] = []): (from: Axial) => boolean {
  const areas = haulAreas(map);
  const area = areas.get(hexKey(site));
  const claims = new Set(others.flatMap((j) =>
    j.type === 'claim' && terrainAt(map, j.hex)?.noHauling !== true ? [hexKey(j.hex)] : []));
  const isOpen = (hex: Axial) => areas.has(hexKey(hex)) || claims.has(hexKey(hex));
  let steps: Steps | undefined;
  return (from) => {
    if (area !== undefined && areas.get(hexKey(from)) === area) return true;
    if (claims.size === 0 || !isOpen(site)) return false;
    steps ??= stepsFrom([site], isOpen);
    return steps.has(hexKey(from));
  };
}

/** Whether claimed land joins storage and a site. Without any storage, it counts from the middle of the first land. */
export function hasHaulPath(state: SimState, site: Axial, others: readonly Job[] = []): boolean {
  const banks = state.structures.filter(isBank).map((s) => s.hex);
  return (banks.length > 0 ? banks : [ORIGIN]).some(haulReach(state, site, others));
}

/** The neighbours that are one step nearer. There is always one, unless the bot is there. */
export type Route = (from: Axial) => Axial[];

/** Straight there, whatever the ground. Only scouts travel like this. */
export const straightRoute = (map: GameMap, to: Axial): Route => (from) =>
  neighbors(from).filter((n) => distance(n, to) < distance(from, to) && inMap(map, n));

/**
 * Over claimed land. A bot that an exploring trip or a claim left elsewhere first goes back to that
 * land: over what is claimed, water too, or else straight to the nearest hex of it.
 */
export function claimedRoute(map: GameMap, to: Axial): Route {
  const land = haulSteps(map, to);
  const hexes = [...land.keys()].map((key) => {
    const [q, r] = key.split(',').map(Number);
    return { q: q!, r: r! };
  });
  let back: Steps | undefined;
  const nearer = (steps: Steps, from: Axial) => {
    const left = steps.get(hexKey(from))!;
    return neighbors(from).filter((n) => (steps.get(hexKey(n)) ?? Infinity) < left);
  };
  return (from) => {
    if (land.has(hexKey(from))) return nearer(land, from);
    back ??= stepsFrom(hexes, (hex) => isClaimed(map, hex));
    if (back.has(hexKey(from))) return nearer(back, from);
    const nearest = hexes.reduce((a, b) => (distance(from, b) < distance(from, a) ? b : a));
    return straightRoute(map, nearest)(from);
  };
}
