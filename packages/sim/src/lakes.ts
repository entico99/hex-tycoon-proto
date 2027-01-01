import { distance, hexKey, neighbors, type Axial } from './hex.ts';
import { mix32 } from './prng.ts';

/** Water lies in large lakes only (D70). Numbers are placeholders. How much there is in all is the `share` of the terrain. */
export const LAKES = {
  /** Hexes in one lake. */
  least: 20,
  most: 80,
  /** The first lake touches the first land, so that a pump always has a place. */
  first: { least: 24, most: 40 },
  /** Free hexes between two lakes, so that land always leads around them. */
  gap: 2,
  /** Free hexes between the first land and any other lake. */
  clear: 6,
  /** How ragged shores are: 0 gives round lakes. */
  ragged: 1800,
} as const;

/**
 * Every hex that is under water, by hexKey. Lakes have no islands, keep apart from each other and
 * never reach the edge of the region, so they cut no land off. `radius` is that of the first land.
 */
export function generateLakes(seed: number, hexes: readonly Axial[], origin: Axial, radius: number, percent: number): ReadonlySet<string> {
  const inside = new Set(hexes.map(hexKey));
  const orderOf = ({ q, r }: Axial) => mix32(mix32(mix32(seed ^ 0x1a4e5eed) + q) + r);
  /** Where no lake can go any more. */
  const taken = new Set<string>();
  const water = new Set<string>();

  const isFree = (hex: Axial, from: number) => {
    const key = hexKey(hex);
    return distance(origin, hex) >= from && inside.has(key) && !taken.has(key) && neighbors(hex).every((n) => inside.has(hexKey(n)));
  };

  /** A lake around a hex, or undefined if there is no room for one that is large enough. */
  const grow = (center: Axial, from: number, size: number): Map<string, Axial> | undefined => {
    const lake = new Map<string, Axial>();
    const shore = new Map([[hexKey(center), { hex: center, far: 0 }]]);
    const seen = new Set(shore.keys());
    while (lake.size < size && shore.size > 0) {
      let [next, best] = ['', Infinity];
      for (const [key, { far }] of shore) if (far < best) [next, best] = [key, far];
      const { hex } = shore.get(next)!;
      shore.delete(next);
      lake.set(next, hex);
      for (const n of neighbors(hex)) {
        const key = hexKey(n);
        if (seen.has(key) || !isFree(n, from)) continue;
        seen.add(key);
        shore.set(key, { hex: n, far: distance(center, n) * 1000 + (orderOf(n) % LAKES.ragged) });
      }
    }
    return lake.size < size ? undefined : fillHoles(lake, center);
  };

  const add = (lake: ReadonlyMap<string, Axial>) => {
    let around = [...lake.values()];
    for (const key of lake.keys()) water.add(key);
    for (const key of lake.keys()) taken.add(key);
    for (let i = 0; i < LAKES.gap; i++) {
      around = around.flatMap(neighbors).filter((n) => !taken.has(hexKey(n)) && taken.add(hexKey(n)));
    }
  };

  const queue = hexes.map((hex) => ({ hex, order: orderOf(hex), ring: distance(origin, hex) }))
    .sort((a, b) => a.order - b.order || a.hex.q - b.hex.q || a.hex.r - b.hex.r);
  const sizeOf = (order: number, { least, most }: { least: number; most: number }) => least + ((order >>> 4) % (most - least + 1));

  const border = radius + 1;
  for (const { hex, ring, order } of queue) {
    if (ring !== border + 1 || !isFree(hex, border)) continue;
    const lake = grow(hex, border, sizeOf(order, LAKES.first));
    if (!lake || ![...lake.values()].some((h) => distance(origin, h) === border)) continue;
    add(lake);
    break;
  }
  const wanted = Math.round((hexes.length * percent) / 100);
  for (const { hex, ring, order } of queue) {
    const left = wanted - water.size;
    if (left < LAKES.least) break;
    const from = radius + LAKES.clear + 1;
    if (ring < from || !isFree(hex, from)) continue;
    const lake = grow(hex, from, Math.min(left, sizeOf(order, LAKES)));
    if (lake) add(lake);
  }
  return water;
}

/** Land that a lake encloses goes under water too. */
function fillHoles(lake: Map<string, Axial>, center: Axial): Map<string, Axial> {
  const reach = Math.max(...[...lake.values()].map((h) => distance(center, h))) + 1;
  const start = { q: center.q + reach, r: center.r };
  const open = [start];
  const outside = new Set([hexKey(start)]);
  for (const hex of open) {
    for (const n of neighbors(hex)) {
      const key = hexKey(n);
      if (distance(center, n) > reach || outside.has(key) || lake.has(key)) continue;
      outside.add(key);
      open.push(n);
    }
  }
  for (let q = -reach; q <= reach; q++) {
    for (let r = Math.max(-reach, -q - reach); r <= Math.min(reach, -q + reach); r++) {
      const hex = { q: center.q + q, r: center.r + r };
      if (!outside.has(hexKey(hex))) lake.set(hexKey(hex), hex);
    }
  }
  return lake;
}
