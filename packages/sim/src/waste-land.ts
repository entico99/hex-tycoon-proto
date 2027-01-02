import { add, DIRECTIONS, distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import { createRng, mix32, type Rng } from './prng.ts';
import { FINDS, LAND_SIDE, SPIRE, type BuildingDef, type FindKind, type GoodId, type Place } from './waste-data.ts';

/** The first land of the wasteland (D72). It follows from the seed alone, so a save holds only the seed. */

export interface Find {
  readonly hex: Axial;
  readonly kind: FindKind;
}

export interface Land {
  /** Every tile that Rocky can see: the first land, and the whole brine pool, which reaches beyond it. */
  readonly finds: readonly Find[];
  readonly findAt: ReadonlyMap<string, FindKind>;
}

const MIDDLE: Axial = { q: 0, r: 0 };
const RADIUS = LAND_SIDE - 1;
const times = ({ q, r }: Axial, n: number): Axial => ({ q: q * n, r: r * n });

export const isOnLand = (hex: Axial): boolean => distance(MIDDLE, hex) <= RADIUS;

/** All of its tiles, row by row. */
export const LAND: readonly Axial[] = Array.from({ length: (2 * RADIUS + 1) * (2 * RADIUS + 1) }, (_, i) => ({
  q: (i % (2 * RADIUS + 1)) - RADIUS, r: Math.floor(i / (2 * RADIUS + 1)) - RADIUS,
})).filter(isOnLand);

/** Groups of tiles that lie together, how many tiles each has, and how far from the middle it begins. */
const PATCHES: readonly { readonly kind: FindKind; readonly tiles: number; readonly from: number }[] = [
  { kind: 'basalt', tiles: 4, from: 4 },
  { kind: 'grove', tiles: 5, from: 4 },
  { kind: 'quartz', tiles: 3, from: 4 },
  { kind: 'burrow', tiles: 2, from: 7 },
];
/** Bare tiles between two groups, at least, so that tracks fit side by side (Marcin, D89). */
const GAP = 4;
const RIFT = { tiles: 4, from: 5 };
/** The pool: how far out its middle lies, and how far it reaches from there. */
const POOL = { out: 11, reach: 3 };

/** Tiles with clay, at least. */
const MIN_SHORE = 6;

const pick = <T>(rng: Rng, from: readonly T[]): T => from[rng.nextUint32() % from.length]!;

const known = new Map<number, Land>();

export function landOf(seed: number): Land {
  let land = known.get(seed);
  // Now and then a pool or a rift cuts tiles off. Or there is hardly any shore. Then it tries again.
  // Or there is no room for a group far enough from the others.
  for (let attempt = 0; !land; attempt++) {
    const made = makeLand(createRng(mix32(mix32(seed) + attempt)));
    if (!made) continue;
    const steps = reach(made, MIDDLE);
    if (LAND.filter((hex) => gatherable(made, hex).includes('clay')).length < MIN_SHORE) continue;
    if (LAND.every((hex) => !canWalk(made, hex) || steps.has(hexKey(hex)))) known.set(seed, land = made);
  }
  return land;
}

/**
 * Every find has a direction of its own from the middle. Those that lie far out and those that lie near take turns, which keeps
 * them apart and the walks short. The pool keeps away from the Spire.
 */
function makeLand(rng: Rng): Land | undefined {
  const finds: Find[] = [];
  const isFree = (hex: Axial) => !finds.some((f) => equals(f.hex, hex));
  const ways = [0, 1, 2, 3, 4, 5];
  const takeWay = (from: readonly number[]): Axial => {
    const way = pick(rng, from);
    ways.splice(ways.indexOf(way), 1);
    return DIRECTIONS[way]!;
  };

  const wayOfPool = pick(rng, [2, 3, 4, 5]);
  const farWays = ways.filter((way) => way % 2 === wayOfPool % 2 && way !== wayOfPool);
  const middle = times(takeWay([wayOfPool]), POOL.out);
  for (let q = -POOL.reach; q <= POOL.reach; q++) {
    for (let r = -POOL.reach; r <= POOL.reach; r++) {
      const hex = add(middle, { q, r });
      const far = distance(middle, hex);
      // A ragged edge.
      if (far < POOL.reach || (far === POOL.reach && rng.nextUint32() % 3 > 0)) finds.push({ hex, kind: 'brine' });
    }
  }

  const heading = takeWay(farWays);
  const bend = pick(rng, neighbors(heading).filter((h) => distance(MIDDLE, h) === 1));
  let crack = times(heading, RIFT.from);
  for (let i = 0; i < RIFT.tiles; i++) {
    finds.push({ hex: crack, kind: 'rift' });
    crack = add(crack, i % 2 === 0 ? heading : bend);
    if (!isOnLand(crack) || !isFree(crack)) break;
  }

  for (const { kind, tiles, from } of PATCHES) {
    const start = times(takeWay(ways.filter((way) => (way % 2 === wayOfPool % 2) === (from >= RIFT.from))), from);
    const patch: Axial[] = [];
    const isApart = (hex: Axial) => finds.every((f) => distance(f.hex, hex) > GAP);
    while (patch.length < tiles) {
      const around = LAND.filter((hex) => isApart(hex) && !patch.some((p) => equals(p, hex)) && distance(MIDDLE, hex) >= 3
        && (patch.length === 0 ? distance(start, hex) <= 1 : patch.some((p) => distance(p, hex) === 1)));
      if (around.length === 0) return undefined;
      patch.push(pick(rng, around));
    }
    finds.push(...patch.map((hex) => ({ hex, kind })));
  }

  return { finds, findAt: new Map(finds.map((f) => [hexKey(f.hex), f.kind])) };
}

export const canWalk = (land: Land, hex: Axial): boolean => {
  const kind = land.findAt.get(hexKey(hex));
  return isOnLand(hex) && !(kind && FINDS[kind].blocks);
};

/** What a building of this kind would find on this tile: under it or beside it. */
export function placesAt(land: Land, hex: Axial, works: BuildingDef['works']): readonly Place[] {
  const beside = neighbors(hex).flatMap((n) => land.findAt.get(hexKey(n)) ?? []);
  if (works === 'beside') return [...new Set(beside)];
  const under = land.findAt.get(hexKey(hex));
  return works !== 'on' ? [] : under ? [under] : beside.includes('brine') ? ['shore'] : [];
}

/** What Rocky can gather on a tile. */
export function gatherable(land: Land, hex: Axial): readonly GoodId[] {
  if (!canWalk(land, hex)) return [];
  const kind = land.findAt.get(hexKey(hex));
  if (kind) return FINDS[kind].gives;
  return [...new Set(neighbors(hex).flatMap((n) => {
    const beside = land.findAt.get(hexKey(n));
    const gives = beside && FINDS[beside].shoreGives;
    return gives ? [gives] : [];
  }))];
}

/** Steps to every tile that can be reached from here. */
export function reach(land: Land, from: Axial): ReadonlyMap<string, number> {
  const steps = new Map([[hexKey(from), 0]]);
  const open = [from];
  for (const hex of open) {
    for (const next of neighbors(hex)) {
      if (steps.has(hexKey(next)) || !canWalk(land, next)) continue;
      steps.set(hexKey(next), steps.get(hexKey(hex))! + 1);
      open.push(next);
    }
  }
  return steps;
}

/** The next tile on a shortest way, or undefined if there is none. */
export function stepToward(land: Land, from: Axial, to: Axial): Axial | undefined {
  const steps = reach(land, to);
  const here = steps.get(hexKey(from));
  return here === undefined ? undefined : neighbors(from).find((n) => steps.get(hexKey(n)) === here - 1);
}

/** Keeps the place of the shell apart from the rest of the land. */
const SHELL = 77;
/** Where the second Rocky lies in its shell (D81): on bare ground near the edge, away from finds if that is possible. */
export function shellPlace(seed: number, isFree: (hex: Axial) => boolean = () => true): Axial {
  const land = landOf(seed);
  const open = LAND.filter((hex) => canWalk(land, hex) && !land.findAt.has(hexKey(hex)) && gatherable(land, hex).length === 0 && distance(MIDDLE, hex) >= 2 && isFree(hex));
  const apart = open.filter((hex) => neighbors(hex).every((n) => !land.findAt.has(hexKey(n))));
  const far = apart.filter((hex) => distance(MIDDLE, hex) >= RADIUS - 1);
  return pick(createRng(mix32(mix32(seed) ^ SHELL)), [far, apart, open].find((tiles) => tiles.length > 0)!);
}

export const isSpire = (hex: Axial): boolean => distance(hex, SPIRE) <= 1;
