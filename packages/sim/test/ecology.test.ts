import { expect, test } from 'vitest';
import {
  absorptionAt, createInitialState, driftOf, ECOLOGY, ecologyAt, hexesOf, newStructure, stepEcology,
  structureById, structureDef, WASTE_ABSORPTION, tick,
} from '../src/index.ts';
import type { EcologyField, SimState } from '../src/index.ts';
import { litBase as base, run, SEED, units, opened } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const SECOND = 10;
const still = { direction: 0, perMille: 0 };
const flat = (state: SimState, level: number): SimState => ({
  ...state, ecology: state.ecology.map((c) => c.map(() => level)),
});
const total = (field: EcologyField) => field.flat().reduce((sum, n) => sum + n, 0);
const working = (kind: Parameters<typeof newStructure>[1]) => ({ ...newStructure(1, kind, HOME), speed: 1000 });

test('every region starts neutral, and stays so while nothing works', () => {
  const start = opened(SEED);
  expect(start.ecology.flat()).toHaveLength(hexesOf(start.map).length);
  expect(run(start, 60 * SECOND).ecology).toEqual(start.ecology);
});

test('spreading alone neither creates nor loses ecology', () => {
  const { map } = opened(SEED);
  // Extremes on both sides of neutral that cancel out, so that recovery does too.
  let field: EcologyField = map.chunks.map((_, c) =>
    Array.from({ length: 64 }, (_, i) => ((c * 64 + i) % 2 ? 90_000 : 10_000)),
  );
  const before = total(field);
  for (let i = 0; i < 100; i++) field = stepEcology(map, field, [], still);
  expect(total(field)).toBe(before);
  expect(Math.max(...field.flat())).toBeLessThan(90_000);
});

test('ecology spreads evenly to all six sides, also across chunks', () => {
  const { map } = opened(SEED);
  const s = { map, ecology: opened(SEED).ecology };
  for (let i = 0; i < 60; i++) s.ecology = stepEcology(map, s.ecology, [working('smelter')], still);
  const around = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([q, r]) => ecologyAt(s, { q: q!, r: r! }));
  expect(new Set(around).size).toBe(1);
  expect(around[0]).toBeLessThan(ECOLOGY.neutral);
  expect(ecologyAt(s, HOME)).toBeLessThan(around[0]!);
});

test('the drift comes from the seed and carries dirt one way', () => {
  expect(driftOf(SEED)).toEqual(driftOf(SEED));
  const drifts = Array.from({ length: 200 }, (_, seed) => driftOf(seed));
  expect(new Set(drifts.map((d) => d.direction)).size).toBe(6);
  for (const { perMille } of drifts) {
    expect(perMille).toBeGreaterThanOrEqual(ECOLOGY.driftPerMille.min);
    expect(perMille).toBeLessThanOrEqual(ECOLOGY.driftPerMille.max);
  }
  const { map, ecology } = opened(SEED);
  let field = ecology;
  for (let i = 0; i < 120; i++) field = stepEcology(map, field, [working('smelter')], { direction: 0, perMille: 15 });
  expect(ecologyAt({ map, ecology: field }, { q: 1, r: 0 })).toBeLessThan(ecologyAt({ map, ecology: field }, { q: -1, r: 0 }));
});

test('levels stay between 0 and 100 points, and land recovers', () => {
  const { map, ecology } = opened(SEED);
  const crowd = (kind: 'smelter' | 'wetland') => Array.from({ length: 20 }, () => working(kind));
  for (const [kind, limit] of [['smelter', 0], ['wetland', ECOLOGY.max]] as const) {
    let field = ecology;
    for (let i = 0; i < 300; i++) field = stepEcology(map, field, crowd(kind), driftOf(SEED));
    expect(ecologyAt({ map, ecology: field }, HOME)).toBe(limit);
    expect(field.flat().every((n) => Number.isSafeInteger(n) && n >= 0 && n <= ECOLOGY.max)).toBe(true);
    for (let i = 0; i < 6000; i++) field = stepEcology(map, field, [], driftOf(SEED));
    expect(field).toEqual(ecology);
  }
});

test('only work changes ecology: stored waste and a stalled building do not', () => {
  const idle = run(base(['smelter', HOME, { slag: 30 }], ['wetland', { q: 1, r: 0 }]), 60 * SECOND);
  expect(idle.ecology).toEqual(base().ecology);
  const busy = run(base(['smelter', HOME, { scrap: 20 }]), 5 * SECOND);
  expect(ecologyAt(busy, HOME)).toBeLessThan(ECOLOGY.neutral);
});

test('a wetland raises ecology as long as it has water', () => {
  const s = run(base(['wetland', HOME, { water: 20 }]), 20 * SECOND);
  const wet = ecologyAt(s, HOME);
  expect(wet).toBeGreaterThan(ECOLOGY.neutral + 10_000);
  expect(ecologyAt(run(s, 60 * SECOND), HOME)).toBeLessThan(wet);
});

test('absorption follows ecology, with a floor above zero', () => {
  expect([0, 50_000, 100_000].map((level) => absorptionAt(WASTE_ABSORPTION, level))).toEqual([50, 100, 150]);
  for (const [level, left] of [[0, 29.5], [100_000, 28.5]] as const) {
    const s = run(flat(base(['smelter', HOME, { slag: 30 }]), level), 10 * SECOND);
    expect(units(s, 1, 'slag')).toBeCloseTo(left, 1);
  }
});

test('a full building clears by itself even on the dirtiest land', () => {
  let s = flat(base(['smelter', HOME, { slag: 30 }]), 0);
  // Holds the land at the bottom for the whole time.
  for (let i = 0; i < 600 * SECOND; i++) s = flat(tick(s, 100, SEED), 0);
  expect(units(s, 1, 'slag')).toBe(0);
});

test('even the best land never replaces recycling', () => {
  const best = absorptionAt(WASTE_ABSORPTION, ECOLOGY.max);
  expect(best * 3).toBeLessThan(structureDef('smelter').recipe!.produces.slag!);
});

test('ecology runs once per second of game time, whatever the step', () => {
  const start = base(['wetland', HOME, { water: 20 }]);
  const coarse = tick(tick(start, 1000, SEED), 1000, SEED);
  let fine = start;
  for (let i = 0; i < 20; i++) fine = tick(fine, 100, SEED);
  expect(coarse.ecology).toEqual(fine.ecology);
  expect(structureById(coarse, 1)!.stock).toEqual(structureById(fine, 1)!.stock);
});

test('only the chunks that something disturbs are worked on, however large the region is (D68)', () => {
  const { map, ecology } = createInitialState(SEED);
  expect(stepEcology(map, ecology, [], still)).toBe(ecology);
  let field = ecology;
  for (let i = 0; i < 200; i++) field = stepEcology(map, field, [working('smelter')], driftOf(SEED));
  const touched = field.filter((levels, c) => levels !== ecology[c]).length;
  expect(touched).toBeGreaterThan(1);
  expect(touched).toBeLessThan(20);
  // Once the Grinder is gone and all has recovered, nothing is left to do.
  for (let i = 0; i < 5000; i++) field = stepEcology(map, field, [], driftOf(SEED));
  expect(field.flat().every((n) => n === ECOLOGY.neutral)).toBe(true);
  expect(stepEcology(map, field, [], still)).toBe(field);
});
