import { expect, test } from 'vitest';
import { createInitialState, deserialize, FIXED_STEP_MS, serialize, tick } from '../src/index.ts';
import type { SimState } from '../src/index.ts';

const TICKS = 10_000;
const SEED = 0xc0ffee;
const GOLDEN = 15435163;

function run(state: SimState, ticks: number, seed: number): SimState {
  for (let i = 0; i < ticks; i++) state = tick(state, FIXED_STEP_MS, seed);
  return state;
}

test('runs headless: no DOM globals exist here', () => {
  expect('document' in globalThis).toBe(false);
  expect('window' in globalThis).toBe(false);
});

test('10,000 ticks give byte-identical output for the same seed', () => {
  const a = run(createInitialState(), TICKS, SEED);
  const b = run(createInitialState(), TICKS, SEED);
  expect(serialize(a, SEED)).toBe(serialize(b, SEED));
  expect(a.tick).toBe(TICKS);
  expect(a.elapsedMs).toBe(TICKS * FIXED_STEP_MS);
});

test('10,000 ticks match the recorded result', () => {
  // Catches drift between versions and machines, which comparing two runs cannot.
  // Update it only when a change to sim behaviour is intended.
  expect(run(createInitialState(), TICKS, SEED).probe).toBe(GOLDEN);
});

test('a different seed gives a different result', () => {
  const a = run(createInitialState(), TICKS, SEED);
  const b = run(createInitialState(), TICKS, SEED + 1);
  expect(a.probe).not.toBe(b.probe);
});

test('saving and loading halfway does not change the result', () => {
  const half = run(createInitialState(), TICKS / 2, SEED);
  const loaded = deserialize(serialize(half, SEED));
  const resumed = run(loaded.state, TICKS / 2, loaded.seed);
  expect(resumed).toEqual(run(createInitialState(), TICKS, SEED));
});

test('tick does not change its input', () => {
  const state = Object.freeze(createInitialState());
  tick(state, FIXED_STEP_MS, SEED);
  expect(state).toEqual(createInitialState());
});

test.each([0, -100, 16.7, NaN, Infinity])('tick rejects dt = %s', (dt) => {
  expect(() => tick(createInitialState(), dt, SEED)).toThrow(RangeError);
});
