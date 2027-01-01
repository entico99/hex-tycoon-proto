import { describe, expect, test } from 'vitest';
import { distance, FIXED_STEP_MS, hexKey, neighbors, wasteland as w, type Axial } from '../src/index.ts';

const HOME: Axial = { q: 0, r: 0 };
const SEEDS = Array.from({ length: 300 }, (_, i) => i);

function given(state: w.State, ...orders: w.Order[]): w.State {
  return orders.reduce((s, o) => {
    const result = w.order(s, o);
    if (!result.ok) throw new Error(`${o.type}: ${result.reason}`);
    return result.state;
  }, state);
}
const refusal = (state: w.State, asked: w.Order) => {
  const result = w.order(state, asked);
  return result.ok ? undefined : result.reason;
};
function run(state: w.State, ms: number): w.State {
  for (let t = 0; t < ms; t += FIXED_STEP_MS) state = w.tick(state, FIXED_STEP_MS);
  return state;
}
function until(state: w.State, isDone: (s: w.State) => boolean, mostMs = 1_200_000): w.State {
  for (let t = 0; !isDone(state); t += FIXED_STEP_MS) {
    if (t > mostMs) throw new Error(`Still not done: ${JSON.stringify(state)}`);
    state = w.tick(state, FIXED_STEP_MS);
  }
  return state;
}
const idle = (s: w.State) => s.jobs.length === 0;
const spot = (seed: number, good: w.GoodId) => {
  const land = w.landOf(seed);
  return [...w.LAND].sort((a, b) => distance(a, HOME) - distance(b, HOME)).find((h) => w.gatherable(land, h).includes(good))!;
};
const bare = (state: w.State) => w.LAND.filter((h) => distance(h, HOME) > 0 && !w.siteProblem(state, h) && w.gatherable(w.landOf(state.seed), h).length === 0)
  .sort((a, b) => distance(a, HOME) - distance(b, HOME))[0]!;
const gather = (good: w.GoodId, seed = 1): w.Order => ({ type: 'gather', hex: spot(seed, good), good });
const holding = (pack: w.Goods, more: Partial<w.State> = {}): w.State => {
  const state = w.newGame(1);
  return { ...state, rocky: { ...state.rocky, pack }, ...more };
};
const built = (kind: w.BuildingKind, pack: w.Goods = {}, stock: w.Goods = {}): w.State =>
  holding(pack, { nextId: 2, discoveries: ['kiln'], buildings: [{ id: 1, kind, hex: bare(w.newGame(1)), stock, recipe: w.recipesOf(kind)[0]?.id ?? null, workedMs: 0 }] });

describe('the first land', () => {
  test('has 91 tiles and every find, on every seed', () => {
    expect(w.LAND).toHaveLength(91);
    for (const seed of SEEDS) {
      const { finds, findAt } = w.landOf(seed);
      expect(findAt.size, `seed ${seed}`).toBe(finds.length);
      const count = (kind: w.FindKind) => finds.filter((f) => f.kind === kind).length;
      expect([count('basalt'), count('grove'), count('quartz'), count('burrow')], `seed ${seed}`).toEqual([4, 5, 3, 2]);
      expect(count('rift')).toBeGreaterThanOrEqual(3);
      expect(count('brine')).toBeGreaterThanOrEqual(20);
      expect(finds.filter((f) => f.kind !== 'brine').every((f) => w.isOnLand(f.hex))).toBe(true);
    }
  });

  test('lets Rocky reach every tile, and has clay and room around the start', () => {
    for (const seed of SEEDS) {
      const land = w.landOf(seed);
      const steps = w.reach(land, HOME);
      expect(w.LAND.filter((h) => w.canWalk(land, h) && !steps.has(hexKey(h))), `seed ${seed}`).toEqual([]);
      expect(w.LAND.filter((h) => w.gatherable(land, h).includes('clay')).length, `seed ${seed}`).toBeGreaterThanOrEqual(4);
      expect([HOME, ...neighbors(HOME)].every((h) => !land.findAt.has(hexKey(h)))).toBe(true);
    }
  });

  test('keeps the Spire clear', () => {
    for (const seed of SEEDS) expect(w.landOf(seed).finds.filter((f) => w.isSpire(f.hex)), `seed ${seed}`).toEqual([]);
  });
});

describe('by hand', () => {
  test('Rocky gathers 20 in 25 seconds, plus the walk', () => {
    const order = gather('basalt');
    const steps = w.reach(w.landOf(1), HOME).get(hexKey(spot(1, 'basalt')))!;
    const before = run(given(w.newGame(1), order), steps * w.STEP_MS + 24_900);
    expect(before.rocky.pack).toEqual({ basalt: 19 });
    expect(until(before, idle, 1000).rocky.pack).toEqual({ basalt: 20 });
  });

  test('crafting turns goods in the pack into others, one at a time', () => {
    const state = run(given(holding({ peat: 7 }), { type: 'craft', recipe: 'cord', count: 3 }), 2100);
    expect(state.rocky.pack).toEqual({ peat: 5, cord: 1 });
    expect(until(state, idle).rocky.pack).toEqual({ peat: 1, cord: 3 });
  });

  test('orders count what earlier orders will bring', () => {
    const craft: w.Order = { type: 'craft', recipe: 'block', count: 20 };
    expect(refusal(w.newGame(1), craft)).toBe('Needs 20 Basalt more');
    const planned = given(w.newGame(1), gather('basalt'), craft);
    expect(w.forecast(planned)).toEqual({ block: 20 });
    expect(refusal(planned, craft)).toBe('Needs 20 Basalt more');
    expect(until(planned, idle).rocky.pack).toEqual({ block: 20 });
  });

  test('an order whose goods are gone is left out with a word, and the next one goes on', () => {
    const planned = given(w.newGame(1), gather('basalt'), { type: 'craft', recipe: 'block', count: 5 }, gather('peat'));
    const done = until(given(planned, { type: 'cancel', job: planned.jobs[0]!.id }), idle);
    expect(done.rocky.pack).toEqual({ peat: 20 });
    expect(done.notice?.text).toContain('not enough Basalt');
  });

  test('a full pack stops gathering, and something can be thrown away', () => {
    const full = holding({ basalt: 100, quartz: 15 });
    const state = until(given(full, gather('quartz')), idle);
    expect(state.rocky.pack).toEqual({ basalt: 100, quartz: 20 });
    expect(state.notice?.text).toContain('full');
    expect(given(state, { type: 'discard', good: 'basalt' }).rocky.pack).toEqual({ quartz: 20 });
  });

  test('a walk goes first, and the work after it goes on', () => {
    const halfway = run(given(w.newGame(1), gather('basalt')), 10_000);
    const sent = given(halfway, { type: 'walk', hex: HOME });
    const back = until(sent, (s) => s.jobs[0]?.type !== 'walk');
    expect(back.rocky.hex).toEqual(HOME);
    expect(until(back, idle).rocky.pack).toEqual({ basalt: 20 });
  });
});

describe('buildings', () => {
  test('a building costs its goods and stands on bare ground only', () => {
    const state = holding({ block: 12 });
    expect(refusal(state, { type: 'build', kind: 'lab', hex: spot(1, 'basalt') })).toContain('bare ground');
    expect(refusal(state, { type: 'build', kind: 'kiln', hex: bare(state) })).toContain('Kiln Firing');
    const done = until(given(state, { type: 'build', kind: 'lab', hex: bare(state) }), idle);
    expect(done.rocky.pack).toEqual({ block: 2 });
    expect(done.buildings).toMatchObject([{ kind: 'lab', hex: bare(state) }]);
  });

  test('Rocky fetches what is missing from Stockpiles, and makes room for it', () => {
    const state = built('stockpile', { block: 4, clay: 100 }, { block: 100 });
    const done = until(given(state, { type: 'build', kind: 'stockpile', hex: bare(state) }), idle);
    expect(done.buildings).toHaveLength(2);
    expect(done.rocky.pack).toEqual({ clay: 100 });
    // Nothing fits, and there is no Stockpile for clay.
    const stuck = until(given(built('stockpile', { clay: 120 }, { block: 100 }), { type: 'build', kind: 'lab', hex: bare(state) }), idle);
    expect(stuck.notice?.text).toContain('full');
    expect(stuck.rocky.pack).toEqual({ clay: 120 });
  });

  test('a Stockpile holds 200 of one good', () => {
    const state = built('stockpile', { clay: 60, peat: 20 }, { clay: 170 });
    expect(refusal(state, { type: 'stow', building: 1, good: 'peat' })).toContain('no room');
    const done = until(given(state, { type: 'stow', building: 1, good: 'clay' }), idle);
    expect([done.rocky.pack.clay, done.buildings[0]!.stock.clay]).toEqual([30, 200]);
    expect(until(given(done, { type: 'take', building: 1, good: 'clay' }), idle).rocky.pack).toEqual({ clay: 100, peat: 20 });
  });

  test('taking one down gives everything back, or leaves it if the pack is too full', () => {
    const state = built('kiln', {}, { clay: 4, brick: 3 });
    expect(until(given(state, { type: 'remove', building: 1 }), (s) => s.buildings.length === 0).rocky.pack).toMatchObject({ block: 10, cord: 5 });
    const full = until(given(built('stockpile', {}, { clay: 200 }), { type: 'remove', building: 1 }), idle);
    expect(full.buildings).toHaveLength(1);
  });
});

describe('the kiln', () => {
  test('makes 2 bricks from 2 clay and 1 peat in 6 seconds', () => {
    const state = built('kiln', {}, { clay: 5, peat: 5 });
    expect(run(state, 5900).buildings[0]!.stock).toEqual({ clay: 3, peat: 4 });
    expect(run(state, 6000).buildings[0]!.stock).toEqual({ clay: 3, peat: 4, brick: 2 });
    const end = run(state, 60_000).buildings[0]!;
    expect(end.stock).toEqual({ clay: 1, peat: 3, brick: 4 });
    expect(w.statusOf(end)).toBe('needs-goods');
  });

  test('takes whole rounds, ten at most, and stops when it holds 40', () => {
    const filled = until(given(built('kiln', { clay: 31, peat: 20 }), { type: 'fill', building: 1 }), idle);
    expect(filled.rocky.pack).toEqual({ clay: 11, peat: 10 });
    expect(until(given(built('kiln', { clay: 7, peat: 20 }), { type: 'fill', building: 1 }), idle).rocky.pack).toEqual({ clay: 1, peat: 17 });
    expect(refusal(built('kiln', { clay: 7 }), { type: 'fill', building: 1 })).toBe('Needs 2 Clay and 1 Peat for each round');
    expect(w.statusOf(run(built('kiln', {}, { clay: 4, peat: 4, brick: 38 }), 20_000).buildings[0]!)).toBe('full');
  });

  test('bricks in it can be used without taking them out first', () => {
    expect(w.forecast(built('kiln', {}, { clay: 2, brick: 6 }))).toEqual({ brick: 6 });
  });

  test('a change of recipe loses nothing', () => {
    const begun = run(built('kiln', {}, { clay: 2, peat: 1 }), 1000);
    const changed = given(begun, { type: 'recipe', building: 1, recipe: 'sealant' });
    expect(changed.buildings[0]).toMatchObject({ recipe: 'sealant', workedMs: 0, stock: { clay: 2, peat: 1 } });
    expect(w.forecast(changed)).toEqual({ clay: 2, peat: 1 });
  });
});

/** All orders of the first step, one after the other, as a player who never stops to think would give them. */
function play(seed: number) {
  const marks: Record<string, number> = {};
  let state = given(w.newGame(seed), gather('basalt', seed), { type: 'craft', recipe: 'block', count: 20 });
  const go = (...orders: w.Order[]) => (state = until(given(state, ...orders), idle));
  go({ type: 'build', kind: 'lab', hex: bare(state) }, gather('peat', seed), { type: 'research', discovery: 'kiln' });
  state = until(state, (s) => s.discoveries.includes('kiln'));
  marks.discovered = state.tick * FIXED_STEP_MS;
  go(gather('basalt', seed), { type: 'craft', recipe: 'block', count: 10 }, { type: 'craft', recipe: 'cord', count: 5 });
  go({ type: 'build', kind: 'kiln', hex: bare(state) }, gather('clay', seed), gather('peat', seed), gather('peat', seed));
  go({ type: 'fill', building: state.buildings.at(-1)!.id }, { type: 'craft', recipe: 'cord', count: 10 });
  const price = w.discoveryDef('mites').price;
  state = until(state, (s) => w.goodsIn(w.lacks(w.forecast(s), price)).length === 0);
  marks.priced = state.tick * FIXED_STEP_MS;
  return { state, marks };
}

test('the first step can be played through on every seed, and has the planned length', () => {
  const all = SEEDS.slice(0, 40).map((seed) => play(seed).marks);
  for (const { discovered, priced } of all) {
    expect(discovered! / 60_000).toBeGreaterThan(2.5);
    expect(discovered! / 60_000).toBeLessThan(4.5);
    expect(priced! / 60_000).toBeLessThan(10);
  }
  if (process.env['SHOW']) console.log(all.slice(0, 8).map(({ discovered, priced }) => [discovered! / 60_000, priced! / 60_000]));
});

test('a save goes on exactly as the game did', () => {
  const state = run(given(w.newGame(3), gather('basalt', 3), { type: 'craft', recipe: 'block', count: 9 }), 31_700);
  const loaded = w.load(JSON.stringify(state))!;
  expect(run(loaded, 20_000)).toEqual(run(state, 20_000));
  expect([w.load('{'), w.load('{}'), w.load(JSON.stringify({ ...state, version: 0 }))]).toEqual([null, null, null]);
});
