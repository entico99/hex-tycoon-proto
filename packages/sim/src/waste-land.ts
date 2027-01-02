import { add, DIRECTIONS, distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import { createRng, mix32, type Rng } from './prng.ts';
import { FINDS, FURTHER, LAND_SIDE, SPIRE, type BuildingDef, type FindKind, type GoodId, type Place } from './waste-data.ts';

/**
 * The land of the wasteland (D72). It follows from the seed alone, so a save holds only the seed. The first land is made as a
 * whole, and what lies beyond it bit by bit, when somebody asks (D90). It has no edge, so never go over all of it.
 */

export interface Find {
  readonly hex: Axial;
  readonly kind: FindKind;
}

export interface Land {
  /** Those of the first land, with the whole brine pool, which reaches beyond it. */
  readonly finds: readonly Find[];
  /** What lies on a tile, however far out. */
  readonly findAt: (hex: Axial) => FindKind | undefined;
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
  if (!land) known.set(seed, land = makeLandOf(seed));
  return land;
}

/** Makes it anew. Ask `landOf`, which keeps it. */
export function makeLandOf(seed: number): Land {
  // Now and then a pool or a rift cuts tiles off. Or there is hardly any shore, or no room for a group far enough from the others.
  // Then it tries again.
  for (let attempt = 0; ; attempt++) {
    const land = makeLand(seed, createRng(mix32(mix32(seed) + attempt)));
    if (!land || LAND.filter((hex) => gatherable(land, hex).includes('clay')).length < MIN_SHORE) continue;
    const steps = reach(land, MIDDLE);
    if (LAND.every((hex) => !canWalk(land, hex) || steps.has(hexKey(hex)))) return land;
  }
}

/**
 * Every find has a direction of its own from the middle. Those that lie far out and those that lie near take turns, which keeps
 * them apart and the walks short. The pool keeps away from the Spire.
 */
function makeLand(seed: number, rng: Rng): Land | undefined {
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

  const first = new Map(finds.map((f) => [hexKey(f.hex), f.kind]));
  const cells = new Map<string, ReadonlyMap<string, FindKind>>();
  const findAt = (hex: Axial): FindKind | undefined => {
    if (distance(MIDDLE, hex) < FURTHER.from) return first.get(hexKey(hex));
    const cell = { q: Math.floor(hex.q / FURTHER.cell), r: Math.floor(hex.r / FURTHER.cell) };
    const key = hexKey(cell);
    let made = cells.get(key);
    if (!made) cells.set(key, made = new Map(makeGroup(seed, cell).map((f) => [hexKey(f.hex), f.kind])));
    return made.get(hexKey(hex));
  };
  return { finds, findAt };
}

/** How often each kind of find lies further out, and how many tiles it has at least. A pool has its size from how far it reaches. */
const GROUPS: readonly { readonly kind: FindKind; readonly weight: number; readonly tiles: number }[] = [
  ...PATCHES.map(({ kind, tiles }) => ({ kind, tiles, weight: kind === 'burrow' ? 2 : 3 })),
  { kind: 'rift', tiles: RIFT.tiles, weight: 2 },
  { kind: 'brine', tiles: 0, weight: 2 },
];
/** Keeps what lies further out apart from the rest of the seed. */
const OUTSIDE = 0x5eed;

/** The finds in one square of the land beyond, or none. They keep away from its border, and so from those next to it. */
function makeGroup(seed: number, cell: Axial): readonly Find[] {
  const rng = createRng(mix32(mix32(mix32(mix32(seed) ^ OUTSIDE) + cell.q) + cell.r));
  const { cell: size, margin } = FURTHER;
  const corner = times(cell, size);
  const isInside = ({ q, r }: Axial) => [q - corner.q, r - corner.r].every((n) => n >= margin && n < size - margin);
  const spot = (edge: number): Axial => add(corner, { q: edge + (rng.nextUint32() % (size - 2 * edge)), r: edge + (rng.nextUint32() % (size - 2 * edge)) });
  const far = distance(MIDDLE, add(corner, { q: size >> 1, r: size >> 1 }));
  if (rng.nextUint32() % 100 >= Math.max(FURTHER.least, FURTHER.chance - far)) return [];
  const { kind, tiles } = pick(rng, GROUPS.flatMap((g) => Array.from({ length: g.weight }, () => g)));
  const count = Math.min(FURTHER.most, tiles + Math.floor((tiles * far) / FURTHER.grows));
  const hexes: Axial[] = [];
  if (kind === 'brine') {
    const reaches = far < 2 * FURTHER.from ? POOL.reach : POOL.reach + 1;
    const middle = spot(margin + reaches);
    for (let q = -reaches; q <= reaches; q++) for (let r = -reaches; r <= reaches; r++) {
      const at = distance(MIDDLE, { q, r });
      if (at < reaches || (at === reaches && rng.nextUint32() % 3 > 0)) hexes.push(add(middle, { q, r }));
    }
  } else if (kind === 'rift') {
    const heading = pick(rng, DIRECTIONS);
    const bend = pick(rng, neighbors(heading).filter((h) => distance(MIDDLE, h) === 1));
    // It begins where all of it fits in, or as much of it as there is room for.
    for (let crack = spot(margin + 2), i = 0; i < count && isInside(crack); i++) {
      hexes.push(crack);
      crack = add(crack, i % 2 === 0 ? heading : bend);
    }
  } else {
    hexes.push(spot(margin + 2));
    while (hexes.length < count) {
      const next = pick(rng, neighbors(pick(rng, hexes)));
      if (isInside(next) && !hexes.some((h) => equals(h, next))) hexes.push(next);
    }
  }
  return hexes.some((h) => distance(MIDDLE, h) < FURTHER.from) ? [] : hexes.map((hex) => ({ hex, kind }));
}

export const canWalk = (land: Land, hex: Axial): boolean => {
  const kind = land.findAt(hex);
  return !isSpire(hex) && !(kind && FINDS[kind].blocks);
};

/** What a building of this kind would find on this tile: under it or beside it. */
export function placesAt(land: Land, hex: Axial, works: BuildingDef['works']): readonly Place[] {
  const beside = neighbors(hex).flatMap((n) => land.findAt(n) ?? []);
  if (works === 'beside') return [...new Set(beside)];
  const under = land.findAt(hex);
  return works !== 'on' ? [] : under ? [under] : beside.includes('brine') ? ['shore'] : [];
}

/** What Rocky can gather on a tile. */
export function gatherable(land: Land, hex: Axial): readonly GoodId[] {
  if (!canWalk(land, hex)) return [];
  const kind = land.findAt(hex);
  if (kind) return FINDS[kind].gives;
  return [...new Set(neighbors(hex).flatMap((n) => {
    const beside = land.findAt(n);
    const gives = beside && FINDS[beside].shoreGives;
    return gives ? [gives] : [];
  }))];
}

/** Steps to every tile of the first land that can be reached from here without leaving it. */
export function reach(land: Land, from: Axial): ReadonlyMap<string, number> {
  const steps = new Map([[hexKey(from), 0]]);
  const open = [from];
  for (const hex of open) {
    for (const next of neighbors(hex)) {
      if (steps.has(hexKey(next)) || !isOnLand(next) || !canWalk(land, next)) continue;
      steps.set(hexKey(next), steps.get(hexKey(hex))! + 1);
      open.push(next);
    }
  }
  return steps;
}

/** Keeps the place of the shell apart from the rest of the land. */
const SHELL = 77;
/** Where the second Rocky lies in its shell (D81): on bare ground near the edge, away from finds if that is possible. */
export function shellPlace(seed: number, isFree: (hex: Axial) => boolean = () => true): Axial {
  const land = landOf(seed);
  const open = LAND.filter((hex) => canWalk(land, hex) && !land.findAt(hex) && gatherable(land, hex).length === 0 && distance(MIDDLE, hex) >= 2 && isFree(hex));
  const apart = open.filter((hex) => neighbors(hex).every((n) => !land.findAt(n)));
  const far = apart.filter((hex) => distance(MIDDLE, hex) >= RADIUS - 1);
  return pick(createRng(mix32(mix32(seed) ^ SHELL)), [far, apart, open].find((tiles) => tiles.length > 0)!);
}

export const isSpire = (hex: Axial): boolean => distance(hex, SPIRE) <= 1;
