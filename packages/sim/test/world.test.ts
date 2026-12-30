import { expect, test } from 'vitest';
import {
  createInitialState, depositAt, distance, hexesOf, neighbors, survey, isClaimed, isSeen, buildingAt, terrainAt, TERRAINS,
} from '../src/index.ts';

const ORIGIN = { q: 0, r: 0 };

test('terrain shares add up to 100 and codes are unique', () => {
  expect(TERRAINS.reduce((sum, t) => sum + t.share, 0)).toBe(100);
  expect(new Set(TERRAINS.map((t) => t.code)).size).toBe(TERRAINS.length);
});

test.each([0, 1, 7, 0xffffffff])('seed %s gives a full, playable region', (seed) => {
  const { map, structures } = createInitialState(seed);
  const codes = map.chunks.map((c) => c.terrain).join('');
  expect(codes).toHaveLength(9 * 64);
  for (const { code, share } of TERRAINS) {
    const percent = (100 * codes.split(code).length) / codes.length;
    expect(Math.abs(percent - share)).toBeLessThan(2);
  }
  expect(terrainAt(map, { q: 1, r: 0 })?.id).toBe('scrap');
  expect(structures.map((s) => s.kind)).toEqual([]); // the first yard comes from Scrap gathered by hand (D45)
});

test('every region has water in sight, with a dry place for a pump that the core powers', () => {
  for (let seed = 0; seed < 200; seed++) {
    const state = createInitialState(seed);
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
  for (const hex of [{ q: 1, r: 0 }, { q: 2, r: 0 }, { q: 3, r: 0 }, { q: 4, r: 0 }, { q: -3, r: -3 }]) {
    expect(isSeen(map, hex)).toBe(distance(ORIGIN, hex) <= 2);
    expect(isClaimed(map, hex)).toBe(distance(ORIGIN, hex) <= 1);
  }
});

test('hexes outside the region have no terrain, fog or owner', () => {
  const state = createInitialState(7);
  const outside = { q: 16, r: 0 };
  expect(terrainAt(state.map, outside)).toBeUndefined();
  expect(isSeen(state.map, outside)).toBe(false);
  expect(buildingAt(state, outside)).toBeUndefined();
});
