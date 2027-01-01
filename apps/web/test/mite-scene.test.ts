import { FIXED_STEP_MS, hexKey, miteCount, throughputOf } from '@hex/sim';
import { hoppersOf } from '@hex/render';
import { expect, test } from 'vitest';
import { changeLine, crowdScene, deliveryOf, smallScene, stepScene, type Change, type Scene } from '../src/mite-scene.ts';

const run = (scene: Scene, seconds: number): Scene => {
  for (let i = 0; i < (seconds * 1000) / FIXED_STEP_MS; i++) scene = stepScene(scene, FIXED_STEP_MS);
  return scene;
};
const delivery = (scene: Scene, id: number) => deliveryOf(scene.lines.find((l) => l.track.id === id)!, FIXED_STEP_MS);

test('what the page measures is what a track should bring', () => {
  const scene = run(smallScene(), 90);
  for (const { track } of scene.lines) expect(Math.abs(delivery(scene, track.id)! - throughputOf(track))).toBeLessThanOrEqual(2);
  expect(delivery(smallScene(), 1)).toBeNull();
});

test.each([
  [{ mites: 20 }, 120], [{ mites: -99 }, 0], [{ supply: 20 }, 20], [{ supply: 0 }, 0], [{ isFull: true }, 0],
] as const satisfies readonly (readonly [Change, number])[])('after %o five mites on 6 tiles bring %i a minute', (change, expected) => {
  const scene = run(changeLine(smallScene(), 2, change), 120);
  expect(Math.abs(delivery(scene, 2)! - expected)).toBeLessThanOrEqual(2);
});

test.each([1000, 5000, 10_000])('a crowd has %i mites, and no two tracks share a tile', (mites) => {
  const { lines } = crowdScene(mites);
  expect(lines.reduce((sum, l) => sum + miteCount(l.track), 0)).toBe(mites);
  const tiles = lines.flatMap(({ track: { hexes } }) => [...hexes, ...hoppersOf(hexes)].map(hexKey));
  expect(new Set(tiles).size).toBe(tiles.length);
});
