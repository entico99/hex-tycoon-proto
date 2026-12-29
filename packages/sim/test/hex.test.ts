import { expect, test } from 'vitest';
import {
  add,
  CHANNELS,
  chunkHexes,
  chunkKey,
  chunkOf,
  DIRECTIONS,
  distance,
  hexKey,
  localIndex,
  neighbors,
} from '../src/index.ts';

const ORIGIN = { q: 0, r: 0 };

test('a hex has six distinct neighbours, each one step away', () => {
  const hex = { q: -3, r: 5 };
  const around = neighbors(hex);
  expect(new Set(around.map(hexKey)).size).toBe(6);
  for (const n of around) expect(distance(hex, n)).toBe(1);
});

test('direction i + 3 is the opposite edge, and consecutive directions touch', () => {
  DIRECTIONS.forEach((d, i) => {
    expect(add(add(ORIGIN, d), DIRECTIONS[(i + 3) % 6]!)).toEqual(ORIGIN);
    expect(distance(d, DIRECTIONS[(i + 1) % 6]!)).toBe(1);
  });
});

test('distance', () => {
  expect(distance(ORIGIN, ORIGIN)).toBe(0);
  expect(distance(ORIGIN, { q: 3, r: -1 })).toBe(3);
  expect(distance(ORIGIN, { q: 2, r: 2 })).toBe(4);
  expect(distance({ q: -2, r: -2 }, { q: 2, r: 2 })).toBe(8);
});

test('chunkOf handles negative coordinates', () => {
  expect(chunkOf({ q: 7, r: 8 }, 8)).toEqual({ cq: 0, cr: 1 });
  expect(chunkOf({ q: -1, r: -8 }, 8)).toEqual({ cq: -1, cr: -1 });
  expect(chunkOf({ q: -9, r: 0 }, 8)).toEqual({ cq: -2, cr: 0 });
});

test('chunkHexes, chunkOf and localIndex agree', () => {
  const chunk = { cq: -2, cr: 1 };
  const hexes = chunkHexes(chunk, 8);
  expect(hexes).toHaveLength(64);
  hexes.forEach((hex, i) => {
    expect(chunkKey(chunkOf(hex, 8))).toBe(chunkKey(chunk));
    expect(localIndex(hex, 8)).toBe(i);
  });
});

test('there are five channels', () => {
  expect(CHANNELS.map((c) => c.id)).toEqual(['solids', 'fluids', 'power', 'waste', 'ecology']);
});
