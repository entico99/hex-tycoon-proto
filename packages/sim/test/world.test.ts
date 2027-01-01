import { expect, test } from 'vitest';
import {
  claimedHexes, claimHex, createInitialState, inMap, knownHexes, VOID, depositAt, distance, hexesOf, hexKey, LAND_RADIUS, neighbors, survey, type Axial, isClaimed, isSeen, buildingAt, terrainAt, TERRAINS,
} from '../src/index.ts';
import { regions } from './helpers.ts';

const ORIGIN = { q: 0, r: 0 };

test('terrain shares add up to 100 and codes are unique', () => {
  expect(TERRAINS.reduce((sum, t) => sum + t.share, 0)).toBe(100);
  expect(new Set(TERRAINS.map((t) => t.code)).size).toBe(TERRAINS.length);
});

test.each([0, 1, 7, 0xffffffff])('seed %s gives a full, playable region', (seed) => {
  const { map, structures } = createInitialState(seed);
  const codes = map.chunks.map((c) => c.terrain).join('').replaceAll(VOID, '');
  expect(codes).toHaveLength(3 * 60 * 59 + 1);
  for (const { code, share } of TERRAINS) {
    const percent = (100 * codes.split(code).length) / codes.length;
    expect(Math.abs(percent - share)).toBeLessThan(2);
  }
  expect(terrainAt(map, { q: 1, r: 0 })?.id).toBe('scrap');
  expect(structures.map((s) => s.kind)).toEqual([]); // the first yard comes from Scrap gathered by hand (D45)
});

test('every region has water in sight, with a dry place for a pump that the core powers', () => {
  for (const [, state] of regions(200)) {
    const { map } = state;
    const isWater = (h: { q: number; r: number }) => {
      const known = survey(map, h);
      return known.kind === 'known' && known.terrain.id === 'water';
    };
    const land = hexesOf(map).filter((h) => isClaimed(map, h));
    expect(land.some(isWater)).toBe(false);
    expect(land.some((h) => !buildingAt(state, h) && neighbors(h).some(isWater))).toBe(true);
    // Whatever is under water could never be reached.
    expect(hexesOf(map).some((h) => terrainAt(map, h)!.id === 'water' && depositAt(map, h))).toBe(false);
  }
});

test('the same seed gives the same region, another seed a different one', () => {
  expect(createInitialState(5)).toEqual(createInitialState(5));
  expect(createInitialState(5).map).not.toEqual(createInitialState(6).map);
});

test('fog covers everything beyond the opening', () => {
  const { map } = createInitialState(7);
  for (const hex of hexesOf(map)) {
    expect(isClaimed(map, hex)).toBe(distance(ORIGIN, hex) <= 5);
    // Of the water only the shore shows.
    if (terrainAt(map, hex)!.id !== 'water') expect(isSeen(map, hex)).toBe(distance(ORIGIN, hex) <= 6);
  }
});

test('hexes outside the region have no terrain, fog or owner', () => {
  const state = createInitialState(7);
  // The second lies in a chunk that the edge cuts through, the last has no chunk at all.
  for (const outside of [{ q: 60, r: 0 }, { q: 59, r: 1 }, { q: 999, r: 0 }]) {
    expect(terrainAt(state.map, outside)).toBeUndefined();
    expect(survey(state.map, outside)).toEqual({ kind: 'outside' });
    expect(inMap(state.map, outside)).toBe(false);
    expect(isSeen(state.map, outside)).toBe(false);
    expect(buildingAt(state, outside)).toBeUndefined();
  }
});

test('a region is a hexagon with 60 hexes along each side and the robot in the middle (D68)', () => {
  const { map, bots } = createInitialState(7);
  const hexes = hexesOf(map);
  expect(bots[0]!.hex).toEqual(ORIGIN);
  expect(hexes).toHaveLength(10_621);
  expect(Math.max(...hexes.map((h) => distance(ORIGIN, h)))).toBe(59);
  // Corner to corner along one edge.
  const edge = hexes.filter((h) => h.q === 59);
  expect(edge.map((h) => h.r).sort((a, b) => a - b)).toEqual(Array.from({ length: 60 }, (_, i) => i - 59));
  // No chunk is kept for nothing.
  expect(map.chunks.every((c) => /[^ ]/.test(c.terrain))).toBe(true);
});

test('the size of a region is one number', () => {
  for (const side of [1, 5, 20, 90]) expect(hexesOf(createInitialState(3, { chunkSize: 8, side }).map)).toHaveLength(3 * side * (side - 1) + 1);
  expect(() => createInitialState(3, { chunkSize: 8, side: 0 })).toThrow(RangeError);
});

test('lists of hexes follow every change of the map', () => {
  const { map } = createInitialState(7);
  expect(claimedHexes(map)).toHaveLength(91);
  expect(claimedHexes(map)).toEqual(hexesOf(map).filter((h) => isClaimed(map, h)));
  const more = claimHex(map, { q: 6, r: 0 }, []);
  expect(claimedHexes(more)).toHaveLength(92);
  expect(claimedHexes(map)).toHaveLength(91);
  expect(knownHexes(more)).toEqual(hexesOf(more).filter((h) => survey(more, h).kind === 'known'));
});

test('water lies in large lakes only, and one of them touches the first land (D70)', () => {
  for (const [name, { map }] of regions(150)) {
    const water = new Map(hexesOf(map).filter((h) => terrainAt(map, h)!.id === 'water').map((h) => [hexKey(h), h]));
    const lakes: Axial[][] = [];
    for (const [key, hex] of water) {
      water.delete(key);
      const lake = [hex];
      for (const h of lake) for (const n of neighbors(h)) if (water.delete(hexKey(n))) lake.push(n);
      lakes.push(lake);
    }
    expect(Math.min(...lakes.map((l) => l.length)), name).toBeGreaterThanOrEqual(20);
    const close = lakes.filter((l) => l.some((h) => distance(ORIGIN, h) === LAND_RADIUS + 1));
    expect(close, name).toHaveLength(1);
    expect(close[0]!.filter((h) => distance(ORIGIN, h) === LAND_RADIUS + 1).length, name).toBeGreaterThanOrEqual(3);
    // No lake reaches the edge of the region, where it could cut land off.
    for (const h of lakes.flat()) expect(neighbors(h).every((n) => inMap(map, n))).toBe(true);
  }
});
