import { writeFileSync } from 'node:fs';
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
const bare = (state: w.State) => w.LAND.filter((h) => distance(h, HOME) > 0 && !w.siteProblem(state, h, 'lab') && w.gatherable(w.landOf(state.seed), h).length === 0)
  .sort((a, b) => distance(a, HOME) - distance(b, HOME))[0]!;
const gather = (good: w.GoodId, seed = 1): w.Order => ({ type: 'gather', hex: spot(seed, good), good });
const holding = (pack: w.Goods, more: Partial<w.State> = {}): w.State => {
  const state = w.newGame(1);
  return { ...state, rocky: { ...state.rocky, pack }, ...more };
};
const built = (kind: w.BuildingKind, pack: w.Goods = {}, stock: w.Goods = {}): w.State =>
  holding(pack, { nextId: 2, discoveries: ['kiln'], buildings: [{ id: 1, kind, hex: bare(w.newGame(1)), stock, recipe: w.recipesAt(1, kind, bare(w.newGame(1)))[0]?.id ?? null, workedMs: 0, heat: 0 }] });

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

/** A hopper at each end of a straight track on bare ground, with what stands beside them. */
function line(first: Partial<w.Building>, last: Partial<w.Building>, more: Partial<w.State> = {}): w.State {
  const state = holding({}, { discoveries: ['kiln', 'mites'] });
  const at = (q: number): Axial => ({ q, r: 0 });
  const base = { stock: {}, recipe: null, workedMs: 0, heat: 0 };
  const buildings: w.Building[] = [
    { ...base, id: 1, kind: 'stockpile', hex: at(0), ...first }, { ...base, id: 2, kind: 'hopper', hex: at(1) },
    { ...base, id: 3, kind: 'hopper', hex: at(8) }, { ...base, id: 4, kind: 'stockpile', hex: at(9), ...last },
  ];
  const end = (hopper: number) => ({ hopper, waitMs: 0, served: 0 });
  const track: w.Track = { id: 5, hexes: [2, 3, 4, 5, 6, 7].map(at), from: end(2), to: end(3), out: [], back: [], food: 0, fedMs: 0 };
  return { ...state, nextId: 6, buildings, tracks: [track], ...more };
}
const withMites = (state: w.State, count: number, food = 0): w.State => ({ ...state, tracks: [{ ...w.putMites(state.tracks[0]!, count), food }] });
const stockOf = (state: w.State, id: number) => state.buildings.find((b) => b.id === id)!.stock;
/** All items of a kind: in buildings and on mites. */
const count = (state: w.State, good: w.GoodId) => state.buildings.reduce((sum, b) => sum + (b.stock[good] ?? 0), 0)
  + state.tracks.flatMap((t) => t.out).reduce((sum, m) => sum + (m.good === good ? m.load : 0), 0);

describe('machines on finds', () => {
  const ground = (kind: w.BuildingKind, place: w.Place, seed = 1) =>
    w.LAND.find((h) => !w.siteProblem(w.newGame(seed), h, kind) && w.recipesAt(seed, kind, h).some((r) => r.at === place));

  test('there is a place for each of them on every seed', () => {
    for (const seed of SEEDS) {
      for (const place of ['basalt', 'quartz', 'grove', 'shore'] as const) expect(ground('rig', place, seed), `${place} on ${seed}`).toBeDefined();
      for (const place of ['burrow', 'grove'] as const) expect(ground('harvester', place, seed), `${place} on ${seed}`).toBeDefined();
    }
  });

  test('a Rig stands on a find, a Harvester beside one', () => {
    const state = holding({}, { discoveries: ['kiln', 'mites'] });
    expect(w.siteProblem(state, bare(state), 'rig')).toContain('stands on');
    expect(w.siteProblem(state, { q: 0, r: 0 }, 'harvester')).toContain('stands beside');
    expect(w.siteProblem(state, w.landOf(1).finds.find((f) => f.kind === 'burrow')!.hex, 'rig')).toContain('stands on');
  });

  test('a Rig digs 20 a minute, and one Peat lasts for 10', () => {
    const rig = { ...built('rig', {}, { peat: 2 }).buildings[0]!, recipe: 'dig-clay' };
    const state = { ...built('rig'), buildings: [rig] };
    expect(run(state, 59_000).buildings[0]!.stock).toEqual({ clay: 19 });
    const end = run(state, 90_000).buildings[0]!;
    expect(end.stock).toEqual({ clay: 20 });
    expect(w.statusOf(end)).toBe('needs-goods');
    expect(w.readyIn({ ...rig, stock: { clay: 4, peat: 3 } })).toEqual({ clay: 4 });
  });

  test('Rocky brings a Rig as much Peat as fits', () => {
    const rig = { ...built('rig').buildings[0]!, recipe: 'dig-clay' };
    const done = until(given({ ...built('rig', { peat: 16 }), buildings: [rig] }, { type: 'fill', building: 1 }), idle);
    expect(done.rocky.pack).toEqual({ peat: 6 });
  });

  test('a Loom sews a saddlebag and puts it on a wild mite', () => {
    const sewn = run(built('loom', {}, { cord: 3, wild: 1 }), 6000);
    expect(sewn.buildings[0]!.stock).toEqual({ wild: 1, saddlebag: 1 });
    expect(run(given(sewn, { type: 'recipe', building: 1, recipe: 'harness' }), 6000).buildings[0]!.stock).toEqual({ worker: 1 });
  });
});

describe('tracks', () => {
  const hopper = (id: number, hex: Axial): w.Building => ({ id, kind: 'hopper', hex, stock: {}, recipe: null, workedMs: 0, heat: 0 });
  /** Two hoppers on free ground that a track can join. */
  const pair = (pack: w.Goods = {}) => {
    const state = holding(pack, { nextId: 9, discoveries: ['kiln', 'mites'] });
    for (const a of w.LAND) {
      for (const b of w.LAND) {
        if (distance(a, b) < 4 || w.siteProblem(state, a, 'hopper') || w.siteProblem(state, b, 'hopper')) continue;
        const hexes = w.trackWay(state, [a, b]);
        if (hexes?.length === distance(a, b) - 1) return { a, b, hexes, state: { ...state, buildings: [hopper(1, a), hopper(2, b)] } };
      }
    }
    throw new Error('No place');
  };

  test('the line found has no gap, no sharp turn and nothing in its way', () => {
    const blocked = new Set(['2,0', '2,-1', '1,1']);
    const line = w.findLine([HOME, { q: 5, r: 0 }], (h) => distance(h, HOME) <= 6 && !blocked.has(hexKey(h)))!;
    expect(w.isLine(HOME, line, { q: 5, r: 0 })).toBe(true);
    expect(line.some((h) => blocked.has(hexKey(h)))).toBe(false);
    expect(w.isLine(HOME, [{ q: 1, r: 0 }, { q: 1, r: 1 }], { q: 0, r: 2 })).toBe(true);
    expect(w.isLine(HOME, [{ q: 1, r: 0 }], { q: 0, r: 1 })).toBe(false); // it would turn back by 120 degrees
    expect(w.findLine([HOME, { q: 1, r: 0 }], () => true)).toEqual([]);
  });

  test('a line goes through the points that the player chose', () => {
    const line = w.findLine([HOME, { q: 2, r: -3 }, { q: 5, r: 0 }], (h) => distance(h, HOME) <= 7)!;
    expect(line.some((h) => hexKey(h) === '2,-3')).toBe(true);
    expect(w.isLine(HOME, line, { q: 5, r: 0 })).toBe(true);
  });

  test('Rocky lays a tile in 2 seconds, for a Basalt Block each', () => {
    const { a, b, hexes, state } = pair({ block: 20 });
    const order: w.Order = { type: 'track', from: a, to: b, hexes };
    expect(w.siteProblem(given(state, order), hexes[0]!, 'lab')).toContain('taken');
    const done = until(given(state, order), idle);
    expect(done.rocky.pack).toEqual({ block: 20 - hexes.length });
    expect(done.tracks).toMatchObject([{ hexes, from: { hopper: 1 }, to: { hopper: 2 } }]);
    expect(refusal(done, { type: 'track', from: b, to: a, hexes })).toContain('free Track Hopper');
    expect(refusal(done, { type: 'remove', building: 1 })).toContain('track');
    const lifted = until(given(done, { type: 'lift', track: done.tracks[0]!.id }), idle);
    expect([lifted.tracks, lifted.rocky.pack]).toEqual([[], { block: 20 }]);
  });

  test('a track can be ordered before its hoppers stand', () => {
    const { a, b, hexes, state } = pair({ block: 20, brick: 4 });
    const bareLand = { ...state, buildings: [] };
    expect(refusal(bareLand, { type: 'track', from: a, to: b, hexes })).toContain('free Track Hopper');
    const done = until(given(bareLand, { type: 'build', kind: 'hopper', hex: a }, { type: 'build', kind: 'hopper', hex: b }, { type: 'track', from: a, to: b, hexes }), idle);
    expect(done.tracks).toHaveLength(1);
  });

  test('mites come to a track and back with what they carry', () => {
    const { a, b, hexes, state } = pair({ block: 10, worker: 3, peat: 10 });
    const laid = until(given(state, { type: 'track', from: a, to: b, hexes }), idle);
    const track = laid.tracks[0]!.id;
    const busy = until(given(laid, { type: 'assign', track, amount: 3 }, { type: 'feed', track, amount: 10 }), idle);
    expect([w.mitesOn(busy.tracks[0]!), busy.rocky.pack.worker]).toEqual([3, undefined]);
    expect(refusal(busy, { type: 'recall', track, amount: 4 })).toContain('not so many');
    expect(until(given(busy, { type: 'recall', track, amount: 2 }), idle).rocky.pack.worker).toBe(2);
    expect(until(given(busy, { type: 'lift', track }), idle).rocky.pack).toMatchObject({ worker: 3, block: 10 });
  });

  test('mites move goods at the planned rate, and nothing is lost', () => {
    const state = withMites(line({ stock: { clay: 200 } }, {}), 4, 20);
    expect(w.flowOf(state.tracks[0]!)).toBe(20);
    const warm = run(state, 60_000);
    const end = run(warm, 120_000);
    expect(stockOf(end, 4).clay! - stockOf(warm, 4).clay!).toBeGreaterThanOrEqual(36);
    expect(stockOf(end, 4).clay! - stockOf(warm, 4).clay!).toBeLessThanOrEqual(42);
    expect(count(end, 'clay')).toBe(200);
  });

  test('a hopper serves one mite per second', () => {
    const end = run(withMites(line({ stock: { clay: 200 } }, {}), 30, 20), 10_000);
    expect(end.tracks[0]!.from.served).toBe(10);
  });

  test('a Kiln gets Clay and Peat over one track in the right shares, and never clogs', () => {
    const pile = { id: 7, kind: 'stockpile' as const, hex: { q: 1, r: -1 }, stock: { peat: 100 }, recipe: null, workedMs: 0, heat: 0 };
    const start = line({ stock: { clay: 160 } }, { kind: 'kiln', recipe: 'brick' });
    const end = run(withMites({ ...start, buildings: [...start.buildings, pile] }, 12, 20), 360_000);
    expect(stockOf(end, 4).brick).toBe(w.MACHINE_ROOM);
    expect(end.badges).toContain('clay');
    expect(end.badges).toContain('four');
    expect(stockOf(end, 4).clay).toBeLessThanOrEqual(20);
    expect(end.tracks[0]!.out).toEqual([]); // all wait empty for the Kiln
  });

  test('mites eat Peat, take it from beside a hopper, and crawl without it', () => {
    const fed = withMites(line({ stock: { clay: 200 } }, {}), 4, 1);
    expect([w.percentOf(fed.tracks[0]!), w.percentOf(run(fed, 31_000).tracks[0]!)]).toEqual([50, 25]);
    const pile = { id: 7, kind: 'stockpile' as const, hex: { q: 8, r: 1 }, stock: { peat: 9 }, recipe: null, workedMs: 0, heat: 0 };
    const self = run({ ...fed, buildings: [...fed.buildings, pile] }, 121_000);
    expect(w.percentOf(self.tracks[0]!)).toBe(50);
    expect(stockOf(self, 7).peat).toBeLessThan(9);
  });
});

test('50 stored bricks are a goal', () => {
  const state = { ...built('stockpile', {}, { brick: 50 }), discoveries: ['kiln', 'mites'] as const };
  expect(run(state, 100).badges).toEqual(['store']);
  expect(run({ ...state, buildings: [{ ...state.buildings[0]!, stock: { brick: 49 } }] }, 100).badges).toEqual([]);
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
  const { price } = w.discoveryDef('mites');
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
});

/** The second step: from the price of Mite Husbandry to the first track that brings Clay to the Kiln. */
function playMites(seed: number) {
  let { state } = play(seed);
  const begun = state.tick;
  const go = (...orders: w.Order[]) => (state = until(given(state, ...orders), idle));
  const dig = (good: w.GoodId): w.Order => ({
    type: 'gather', good,
    hex: [...w.LAND].sort((a, b) => distance(a, HOME) - distance(b, HOME)).find((h) => !w.buildingAt(state, h) && !w.trackAt(state, h) && w.gatherable(w.landOf(seed), h).includes(good))!,
  });
  const fetch = (good: w.GoodId, n: number) => {
    if ((state.rocky.pack[good] ?? 0) < n) go(dig(good));
  };
  const of = (kind: w.BuildingKind) => state.buildings.find((b) => b.kind === kind)!;
  const craft = (recipe: string, count: number): w.Order => ({ type: 'craft', recipe, count });
  const site = (kind: w.BuildingKind, place?: w.Place) => w.LAND.filter((h) => !w.siteProblem(state, h, kind) && (!place || w.recipesAt(seed, kind, h).some((r) => r.at === place)))
    .sort((a, b) => distance(a, of('kiln').hex) - distance(b, of('kiln').hex))[0]!;
  const bricks = (n: number) => {
    while ((w.owned(state).brick ?? 0) < n) {
      fetch('clay', 20);
      fetch('peat', 10);
      go({ type: 'fill', building: of('kiln').id });
      state = until(state, (s) => w.statusOf(s.buildings.find((b) => b.kind === 'kiln')!) !== 'working');
    }
  };
  go({ type: 'research', discovery: 'mites' });
  go({ type: 'discard', good: 'basalt' });
  bricks(6);
  fetch('peat', 18);
  go(craft('cord', 9));
  state = until(state, (s) => s.discoveries.includes('mites'));
  go({ type: 'build', kind: 'harvester', hex: site('harvester', 'burrow') });
  bricks(10);
  go({ type: 'build', kind: 'loom', hex: site('loom') });
  fetch('peat', 16);
  go(craft('cord', 8), dig('quartz'), craft('grit', 4), { type: 'discard', good: 'quartz' });
  bricks(8);
  go({ type: 'build', kind: 'rig', hex: site('rig', 'shore') });
  bricks(4);
  go({ type: 'discard', good: 'clay' }, dig('basalt'), craft('block', 10));
  fetch('peat', 10);
  go({ type: 'fill', building: of('rig').id }, { type: 'fill', building: of('loom').id });
  const ends = (b: w.Building) => neighbors(b.hex).filter((h) => !w.siteProblem(state, h, 'hopper'));
  const ways = ends(of('rig')).flatMap((from) => ends(of('kiln')).flatMap((to) => {
    const hexes = hexKey(from) === hexKey(to) ? undefined : w.trackWay(state, [from, to]);
    return hexes?.length ? [{ from, to, hexes }] : [];
  })).sort((a, b) => a.hexes.length - b.hexes.length);
  const { from, to, hexes } = ways[0]!;
  go({ type: 'build', kind: 'hopper', hex: from }, { type: 'build', kind: 'hopper', hex: to }, { type: 'track', from, to, hexes });
  go({ type: 'recipe', building: of('loom').id, recipe: 'harness' }, { type: 'take', building: of('harvester').id, good: 'wild' });
  go({ type: 'fill', building: of('loom').id });
  state = until(state, (s) => (w.owned(s).worker ?? 0) >= 1);
  go({ type: 'assign', track: state.tracks[0]!.id, amount: 1 });
  state = until(state, (s) => s.badges.includes('clay'));
  return { state, minutes: ((state.tick - begun) * FIXED_STEP_MS) / 60_000, tiles: hexes.length };
}

test('the second step can be played through on every seed', () => {
  const all = SEEDS.slice(0, 20).map(playMites);
  for (const { minutes } of all) expect(minutes).toBeLessThan(20);
  if (process.env['OUT']) writeFileSync(process.env['OUT'], JSON.stringify(all));
});

test('a save goes on exactly as the game did', () => {
  const state = run(given(w.newGame(3), gather('basalt', 3), { type: 'craft', recipe: 'block', count: 9 }), 31_700);
  const loaded = w.load(JSON.stringify(state))!;
  expect(run(loaded, 20_000)).toEqual(run(state, 20_000));
  const { tracks, badges, ...first } = state;
  expect(w.load(JSON.stringify({ ...first, version: 1, buildings: [{ id: 99, kind: 'lab', hex: HOME, stock: {}, recipe: null, workedMs: 0 }] }))).toMatchObject({ version: 2, tracks, badges, buildings: [{ heat: 0 }] });
  expect([w.load('{'), w.load('{}'), w.load(JSON.stringify({ ...state, version: 0 }))]).toEqual([null, null, null]);
});
