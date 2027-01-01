import { expect, test } from 'vitest';
import { deserialize, FIXED_STEP_MS, mix32, serialize, buildingAt, tick, UNIT,
} from '../src/index.ts';
import type { SimState } from '../src/index.ts';
import { lit, play, run, via, opened, inFrom, outTo, takesAt } from './helpers.ts';

const TICKS = 10_000;
const SEED = 0xc0ffee;
const GOLDEN = 3758116487;

/** A small factory with work for every system: bot, production, corridors, claims. */
function scenario(seed: number): SimState {
  const yard = 1;
  const start = lit(opened(seed), { q: 2, r: -2 });
  const stock = { scrap: 200 * UNIT, metal: 45 * UNIT };
  let s = play(
    {
      ...start,
      expansion: { claims: 0, bankedEu: 400 * UNIT },
      structures: start.structures.map((x) => ({ ...x, stock: { ...x.stock, ...stock } })),
    },
    { type: 'build', kind: 'extractor', hex: { q: 1, r: 0 }, facing: outTo(3) },
    { type: 'build', kind: 'yard', hex: { q: -1, r: 1 } },
    { type: 'build', kind: 'smelter', hex: { q: 0, r: 0 }, facing: inFrom(0) },
    { type: 'build', kind: 'processor', hex: { q: -1, r: 0 }, facing: takesAt(0) },
  );
  s = run(s, 400, seed);
  const id = (q: number, r: number) => buildingAt(s, { q, r })!.id;
  const depot = { q: 1, r: -1 };
  return play(
    s,
    { type: 'link', from: id(1, 0), to: id(0, 0) },
    { type: 'link', from: id(0, 0), to: id(-1, 1) },
    { type: 'link', from: id(0, 0), to: id(-1, 0) },
    { type: 'build', kind: 'depot', hex: depot },
    { type: 'link', from: yard, to: s.nextId + 3 },
    { type: 'scout', hex: { q: 3, r: 0 } },
    { type: 'scout', hex: { q: -2, r: -1 } },
    { type: 'claim', hex: { q: 1, r: 1 } },
    { type: 'claim', hex: { q: 2, r: 0 } },
    { type: 'claim', hex: { q: 3, r: -1 } },
    via(id(-1, 1), [{ q: 0, r: 1 }, { q: 1, r: 1 }, { q: 2, r: 0 }, { q: 2, r: -1 }], depot),
    { type: 'relocate', structure: yard, hex: { q: 1, r: -2 } },
    { type: 'retool' },
  );
}

const fingerprint = (state: SimState): number => {
  let hash = 0;
  for (const char of serialize(state, 0)) hash = mix32(Math.imul(hash, 31) + char.charCodeAt(0));
  return hash;
};

test('runs headless: no DOM globals exist here', () => {
  expect('document' in globalThis).toBe(false);
  expect('window' in globalThis).toBe(false);
});

test('10,000 ticks give byte-identical output for the same seed', () => {
  const a = run(scenario(SEED), TICKS, SEED);
  const b = run(scenario(SEED), TICKS, SEED);
  expect(serialize(a, SEED)).toBe(serialize(b, SEED));
  expect(a.tick).toBe(TICKS + 400);
  expect(a.elapsedMs).toBe(a.tick * FIXED_STEP_MS);
  expect(a.structures.filter((x) => x.kind === 'yard').map((x) => x.stores)).toEqual(['scrap', 'metal']);
  expect(a.corridors.filter((c) => c.to === a.structures.at(-1)!.id)).toHaveLength(2);
  expect(a.corridors.find((c) => c.pieces.length === 4)).toBeDefined();
  expect(a.jobs).toEqual([]);
  expect(a.tooling).toBe(1);
  expect(a.expansion.claims).toBe(3);
  expect(a.expansion.bankedEu).toBeGreaterThan(0);
});

test('10,000 ticks match the recorded result', () => {
  // Catches drift between versions and machines, which comparing two runs cannot.
  // Update it only when a change to sim behaviour is intended.
  expect(fingerprint(run(scenario(SEED), TICKS, SEED))).toBe(GOLDEN);
});

test('a different seed gives a different result', () => {
  const a = run(scenario(SEED), TICKS, SEED);
  const b = run(scenario(SEED + 1), TICKS, SEED + 1);
  expect(fingerprint(a)).not.toBe(fingerprint(b));
});

test('saving and loading halfway does not change the result', () => {
  const half = run(scenario(SEED), TICKS / 2, SEED);
  const loaded = deserialize(serialize(half, SEED));
  const resumed = run(loaded.state, TICKS / 2, loaded.seed);
  expect(resumed).toEqual(run(scenario(SEED), TICKS, SEED));
});

test('tick does not change its input', () => {
  const state = scenario(SEED);
  const copy = structuredClone(state);
  tick(state, FIXED_STEP_MS, SEED);
  expect(state).toEqual(copy);
});

test.each([0, -100, 16.7, NaN, Infinity])('tick rejects dt = %s', (dt) => {
  expect(() => tick(opened(SEED), dt, SEED)).toThrow(RangeError);
});
