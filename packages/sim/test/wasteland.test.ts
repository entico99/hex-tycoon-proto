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
/** Where a building of any length can stand, nearest to a tile, with room at both ends. */
const siteNear = (state: w.State, kind: w.BuildingKind, near: Axial, place?: w.Place): { readonly hex: Axial; readonly facing: number } =>
  w.LAND.flatMap((hex) => (w.buildingDef(kind).isLong ? [0, 1, 2, 3, 4, 5] : [0]).map((facing) => ({ hex, facing })))
    .filter(({ hex, facing }) => !w.siteProblem(state, hex, kind, facing) && (!place || w.recipesAt(state.seed, kind, hex).some((r) => r.at === place))
      && (!w.buildingDef(kind).isLong || w.tilesOf({ kind, hex, facing }).every((h) => neighbors(h).filter((n) => !w.siteProblem(state, n, 'lab')).length >= 4)))
    .sort((a, b) => distance(a.hex, near) - distance(b.hex, near))[0]!;
const craft = (recipe: string): w.Order => ({ type: 'craft', recipe });
const gather = (good: w.GoodId, seed = 1): w.Order => ({ type: 'gather', hex: spot(seed, good), good });
const holding = (pack: w.Goods, more: Partial<w.State> = {}): w.State => {
  const state = w.newGame(1);
  return { ...state, rocky: { ...state.rocky, pack }, ...more };
};
const built = (kind: w.BuildingKind, pack: w.Goods = {}, stock: w.Goods = {}): w.State =>
  holding(pack, { nextId: 2, discoveries: ['kiln'], buildings: [{ id: 1, kind, hex: bare(w.newGame(1)), stock, recipe: w.recipesAt(1, kind, bare(w.newGame(1)))[0]?.id ?? null, workedMs: 0, heat: 0 }] });

describe('the first land', () => {
  test('has 271 tiles and every find, on every seed', () => {
    expect(w.LAND).toHaveLength(271);
    for (const seed of SEEDS) {
      const { finds, findAt } = w.landOf(seed);
      expect(new Set(finds.map((f) => hexKey(f.hex))).size, `seed ${seed}`).toBe(finds.length);
      expect(finds.every((f) => findAt(f.hex) === f.kind)).toBe(true);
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
      expect([HOME, ...neighbors(HOME)].every((h) => !land.findAt(h))).toBe(true);
    }
  });

  test('keeps four bare tiles or more between two groups of finds, and the start clear', () => {
    for (const seed of SEEDS) {
      const { finds } = w.landOf(seed);
      const between = Math.min(...finds.flatMap((a) => finds.filter((b) => b.kind !== a.kind).map((b) => distance(a.hex, b.hex) - 1)));
      expect(between, `seed ${seed}`).toBeGreaterThanOrEqual(4);
      expect(Math.min(...finds.map((f) => distance(f.hex, HOME))), `seed ${seed}`).toBeGreaterThanOrEqual(3);
    }
  });

  test('has the Spire right outside its border', () => {
    const near = [...Array(20).keys()].flatMap((q) => [...Array(41).keys()].map((r) => ({ q, r: r - 20 }))).filter(w.isSpire).map((h) => distance(h, HOME));
    expect([near.length, Math.min(...near)]).toEqual([7, w.LAND_SIDE]);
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
    const state = run(given(holding({ peat: 7 }), craft('cord')), 2100);
    expect(state.rocky.pack).toEqual({ peat: 5, cord: 1 });
    // It ends by itself once the goods are used up.
    const end = until(state, idle);
    expect([end.rocky.pack, end.notice]).toEqual([{ peat: 1, cord: 3 }, null]);
  });

  test('crafting uses only the pack, can be cancelled, and ends when there is no room', () => {
    expect(refusal(built('stockpile', {}, { peat: 50 }), craft('cord'))).toBe('Needs 2 Peat in the pack');
    const begun = run(given(holding({ peat: 20 }), craft('cord')), 4100);
    expect(given(begun, { type: 'cancel', job: begun.jobs[0]!.id })).toMatchObject({ jobs: [], rocky: { pack: { peat: 16, cord: 2 } } });
    expect(refusal(holding({ basalt: 120 }), craft('block'))).toBe('Rocky’s pack is full');
    const tight = given(holding({ basalt: 70, block: 15, quartz: 20 }), craft('block'));
    expect(until(tight, idle).rocky.pack).toEqual({ basalt: 65, block: 20, quartz: 20 });
  });

  test('a walk ends crafting for good, and leaves other orders and the other Rocky alone (D91)', () => {
    const begun = run(given(holding({ peat: 20 }), craft('cord'), gather('basalt'), craft('block')), 3000);
    const sent = given(begun, { type: 'walk', hex: { q: 0, r: 1 } });
    expect(sent.jobs.map((j) => j.type)).toEqual(['walk', 'gather']);
    // The piece that was not finished costs nothing.
    expect([sent.rocky.pack, sent.rocky.workMs]).toEqual([{ peat: 18, cord: 1 }, 0]);
    expect(until(sent, idle).rocky.pack).toEqual({ peat: 18, cord: 1, basalt: 20 });
    // A walk that is refused changes nothing.
    expect(refusal(begun, { type: 'walk', hex: { q: 99, r: 0 } })).toContain('too far');

    const two = { ...begun, other: { rocky: { ...begun.rocky, id: 2 as const }, jobs: begun.jobs } };
    expect(given(two, { type: 'walk', hex: { q: 0, r: 1 } }).other!.jobs).toEqual(begun.jobs);
  });

  test('orders count what earlier orders will bring', () => {
    expect(refusal(w.newGame(1), craft('block'))).toBe('Needs 1 Basalt in the pack');
    const planned = given(w.newGame(1), gather('basalt'), craft('block'));
    expect(w.forecast(planned)).toEqual({ block: 20 });
    expect(refusal(planned, craft('block'))).toBe('Needs 1 Basalt in the pack');
    expect(until(planned, idle).rocky.pack).toEqual({ block: 20 });
  });

  test('an order whose goods are gone is left out with a word, and the next one goes on', () => {
    const planned = given(w.newGame(1), gather('basalt'), craft('block'), gather('peat'));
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

  test('taking one down gives nothing back', () => {
    const state = built('kiln', {}, { clay: 4, brick: 3 });
    const gone = until(given(state, { type: 'remove', building: 1 }), idle);
    expect([gone.buildings, gone.rocky.pack, gone.heaps.map((h) => h.goods)]).toEqual([[], {}, [{ clay: 4, brick: 3 }]]);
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
    expect(w.forecast(changed)).toEqual({ clay: 2 }); // the Peat is its fuel now
  });
});

/** A straight track of 6 tiles between two buildings. */
function line(first: Partial<w.Building>, last: Partial<w.Building>, more: Partial<w.State> = {}): w.State {
  const state = holding({}, { discoveries: ['kiln', 'mites'] });
  const at = (q: number): Axial => ({ q, r: 0 });
  const base = { stock: {}, recipe: null, workedMs: 0, heat: 0 };
  const buildings: w.Building[] = [
    { ...base, id: 1, kind: 'stockpile', hex: at(0), ...first }, { ...base, id: 4, kind: 'stockpile', hex: at(7), ...last },
  ];
  const end = (building: number) => ({ building, waitMs: 0, served: 0 });
  const track: w.Track = { id: 5, hexes: [1, 2, 3, 4, 5, 6].map(at), from: end(1), to: end(4), under: [], out: [], back: [], food: 0, paste: 0, fedMs: 0, isOnPaste: false };
  return { ...state, nextId: 6, buildings, tracks: [track], ...more };
}
const withMites = (state: w.State, count: number, food = 0): w.State => ({ ...state, tracks: [{ ...w.putMites(state.tracks[0]!, count), food }] });
const stockOf = (state: w.State, id: number) => state.buildings.find((b) => b.id === id)!.stock;
/** All items of a kind: in buildings and on mites. */
const count = (state: w.State, good: w.GoodId) => state.buildings.reduce((sum, b) => sum + (b.stock[good] ?? 0), 0)
  + state.tracks.flatMap((t) => t.out).reduce((sum, m) => sum + (m.good === good ? m.load : 0), 0);

describe('machines on finds', () => {
  const ground = (kind: w.BuildingKind, place: w.Place, seed = 1) => {
    const state = w.newGame(seed);
    return w.LAND.find((h) => w.recipesAt(seed, kind, h).some((r) => r.at === place) && !w.siteProblem(state, h, kind));
  };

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

  test('a Loom spins twice as much cord as Rocky does by hand, from silk or peat', () => {
    for (const [recipe, needs] of [['loom-cord', { silk: 2 }], ['loom-cord-peat', { peat: 2 }]] as const) {
      const state = given(built('loom', {}, needs), { type: 'recipe', building: 1, recipe });
      expect(run(state, 4000).buildings[0]!.stock).toEqual({ cord: 2 });
    }
  });

  test('a Loom sews a saddlebag and puts it on a wild mite', () => {
    const sewn = run(built('loom', {}, { cord: 3, wild: 1 }), 6000);
    expect(sewn.buildings[0]!.stock).toEqual({ wild: 1, saddlebag: 1 });
    expect(run(given(sewn, { type: 'recipe', building: 1, recipe: 'harness' }), 6000).buildings[0]!.stock).toEqual({ worker: 1 });
  });
});

describe('tracks', () => {
  const pile = (id: number, hex: Axial): w.Building => ({ id, kind: 'stockpile', hex, stock: {}, recipe: null, workedMs: 0, heat: 0 });
  /** Two Stockpiles on free ground that a track can join. */
  const pair = (pack: w.Goods = {}) => {
    const state = holding(pack, { nextId: 9, discoveries: ['kiln', 'mites'] });
    for (const a of w.LAND) {
      for (const b of w.LAND) {
        if (distance(a, b) < 4 || w.siteProblem(state, a, 'lab') || w.siteProblem(state, b, 'lab')) continue;
        const hexes = w.trackWay(state, [a, b])?.hexes;
        if (hexes?.length === distance(a, b) - 1) return { a, b, hexes, state: { ...state, buildings: [pile(1, a), pile(2, b)] } };
      }
    }
    throw new Error('No place');
  };

  test('the line found has no gap, no sharp turn and nothing in its way', () => {
    const blocked = new Set(['2,0', '2,-1', '1,1']);
    const line = w.findLine([HOME, { q: 5, r: 0 }], (h) => distance(h, HOME) <= 6 && !blocked.has(hexKey(h)))!.hexes;
    expect(w.isLine(HOME, line, { q: 5, r: 0 })).toBe(true);
    expect(line.some((h) => blocked.has(hexKey(h)))).toBe(false);
    expect(w.isLine(HOME, [{ q: 1, r: 0 }, { q: 1, r: 1 }], { q: 0, r: 2 })).toBe(true);
    expect(w.isLine(HOME, [{ q: 1, r: 0 }], { q: 0, r: 1 })).toBe(false); // it would turn back by 120 degrees
    // Two buildings side by side are joined by a loop.
    expect(w.isLine(HOME, w.findLine([HOME, { q: 1, r: 0 }], () => true)!.hexes, { q: 1, r: 0 })).toBe(true);
  });

  test('a line goes through the points that the player chose', () => {
    const line = w.findLine([HOME, { q: 2, r: -3 }, { q: 5, r: 0 }], (h) => distance(h, HOME) <= 7)!.hexes;
    expect(line.some((h) => hexKey(h) === '2,-3')).toBe(true);
    expect(w.isLine(HOME, line, { q: 5, r: 0 })).toBe(true);
  });

  test('Rocky lays a tile in 2 seconds, for a Basalt Block each and 4 bricks', () => {
    const { a, b, hexes, state } = pair({ block: 20, brick: 4 });
    const order: w.Order = { type: 'track', from: a, to: b, hexes };
    expect(w.siteProblem(given(state, order), hexes[0]!, 'lab')).toContain('taken');
    const done = until(given(state, order), idle);
    expect(done.rocky.pack).toEqual({ block: 20 - hexes.length });
    expect(done.tracks).toMatchObject([{ hexes, from: { building: 1 }, to: { building: 2 } }]);
    expect(refusal(done, { type: 'track', from: a, to: b, hexes })).toContain('no way');
    const lifted = until(given(done, { type: 'lift', track: done.tracks[0]!.id }), idle);
    expect([lifted.tracks, lifted.rocky.pack, lifted.heaps]).toEqual([[], done.rocky.pack, []]); // its price is lost
  });

  test('a track can be ordered before its buildings stand, and a building can have several', () => {
    const { a, b, hexes, state } = pair({ block: 50, brick: 8 });
    const bareLand = { ...state, buildings: [] };
    expect(refusal(bareLand, { type: 'track', from: a, to: b, hexes })).toContain('one building with goods');
    const done = until(given(bareLand, { type: 'build', kind: 'stockpile', hex: a }, { type: 'build', kind: 'stockpile', hex: b }, { type: 'track', from: a, to: b, hexes }), idle);
    const second = w.trackWay(done, [b, a])!;
    const both = until(given(done, { type: 'track', from: b, to: a, ...second }), idle);
    expect(w.tracksOf(both, both.buildings[0]!.id)).toHaveLength(2);
  });

  test('a track has a direction that carries something, and turns round if only the other way does', () => {
    const { a, b, hexes, state } = pair({ block: 20, brick: 4 });
    const shore = w.LAND.find((h) => w.recipesAt(state.seed, 'rig', h).some((r) => r.id === 'dig-clay'))!;
    const withEnds = (from: w.BuildingKind, to: w.BuildingKind): w.State => ({ ...state, buildings: [{ ...state.buildings[0]!, kind: from }, { ...state.buildings[1]!, kind: to }] });
    const order: w.Order = { type: 'track', from: a, to: b, hexes };
    expect(w.isBackward(withEnds('lab', 'kiln'), a, b, 'track')).toBe(true);
    expect(refusal(withEnds('wheel', 'kiln'), order)).toContain('one building with goods');
    expect(refusal(withEnds('grinder', 'kiln'), order)).toBe('The Grinder makes nothing that the Kiln takes');
    const kiln = withEnds('kiln', 'stockpile');
    const { way: fromKiln, ...kilnEnds } = w.lineThrough(kiln, 'track', [a, b]);
    expect(given(kiln, { type: 'track', ...kilnEnds, ...fromKiln! }).jobs).toMatchObject([{ from: w.tilesOf(kiln.buildings[0]!)[1], to: b }]);
    const ends = (from: Axial, to: Axial): w.State => ({ ...state, buildings: [{ ...state.buildings[0]!, kind: 'rig', hex: from }, { ...state.buildings[1]!, kind: 'kiln', hex: to }] });
    const clay = ends(shore, a);
    expect([w.cargoBetween(clay, shore, a), w.cargoBetween(clay, a, shore), w.isBackward(clay, a, shore, 'track')]).toEqual([['clay'], [], true]);
    const way = w.lineThrough(clay, 'track', [a, shore]).way?.hexes;
    if (way) expect(given({ ...clay, rocky: { ...clay.rocky, pack: { block: 80, brick: 4 } } }, { type: 'track', from: a, to: shore, hexes: [...way].reverse() }).jobs).toMatchObject([{ from: shore, to: a, hexes: way }]);
    expect(way).toBeDefined();
  });

  test('a track can be turned, and no goods or mites are lost', () => {
    const before = run(withMites(line({ stock: { clay: 200 } }, {}), 6, 10), 20_000);
    const after = given(before, { type: 'reverse', track: 5 });
    const clay = (s: w.State) => s.buildings.reduce((sum, x) => sum + (x.stock.clay ?? 0), 0) + s.tracks[0]!.out.reduce((sum, m) => sum + m.load, 0);
    expect(after.tracks[0]).toMatchObject({ from: { building: 4 }, to: { building: 1 }, hexes: [...before.tracks[0]!.hexes].reverse() });
    expect([clay(after), w.mitesOn(after.tracks[0]!)]).toEqual([200, 6]);
    const end = run(after, 60_000);
    expect([clay(end), w.mitesOn(end.tracks[0]!)]).toEqual([200, 6]);
    expect(end.tracks[0]!.from.served + stockOf(end, 1).clay!).toBeGreaterThan(stockOf(after, 1).clay!);
    const grinder = line({ kind: 'grinder', recipe: 'grind' }, {});
    expect(refusal(grinder, { type: 'reverse', track: 5 })).toBeUndefined();
    expect(refusal(line({ kind: 'wheel', recipe: 'scoop' }, {}), { type: 'reverse', track: 5 })).toContain('nothing to carry');
  });

  test('mites come to a track and back with what they carry', () => {
    const { a, b, hexes, state } = pair({ block: 10, brick: 4, worker: 3, peat: 10 });
    const laid = until(given(state, { type: 'track', from: a, to: b, hexes }), idle);
    const track = laid.tracks[0]!.id;
    const busy = until(given(laid, { type: 'assign', track, amount: 3 }, { type: 'feed', track, good: 'peat', amount: 10 }), idle);
    expect([w.mitesOn(busy.tracks[0]!), busy.rocky.pack.worker]).toEqual([3, undefined]);
    expect(refusal(busy, { type: 'recall', track, amount: 4 })).toContain('not so many');
    expect(until(given(busy, { type: 'recall', track, amount: 2 }), idle).rocky.pack.worker).toBe(2);
    expect(until(given(busy, { type: 'lift', track }), idle).heaps).toEqual([{ hex: hexes[0], goods: { worker: 3, peat: 10 } }]);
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

  test('a wall serves one mite per second', () => {
    const end = run(withMites(line({ stock: { clay: 200 } }, {}), 30, 20), 10_000);
    expect(end.tracks[0]!.from.served).toBe(10);
  });

  test('a Kiln gets Clay and Peat over two tracks, and nothing clogs', () => {
    const start = line({ stock: { clay: 160 } }, { kind: 'kiln', recipe: 'brick' });
    const [track] = start.tracks;
    const pile: w.Building = { id: 7, kind: 'stockpile', hex: { q: 1, r: 4 }, stock: { peat: 100 }, recipe: null, workedMs: 0, heat: 0 };
    const second = { ...track!, id: 8, hexes: [{ q: 2, r: 4 }, { q: 3, r: 4 }], from: { ...track!.from, building: 7 } };
    const end = run({ ...start, buildings: [...start.buildings, pile], tracks: [w.putMites(track!, 8), w.putMites(second, 2)] }, 420_000);
    expect(stockOf(end, 4).brick).toBe(w.MACHINE_ROOM);
    expect(end.badges).toEqual(expect.arrayContaining(['clay', 'four']));
    expect(stockOf(end, 4).clay).toBeLessThanOrEqual(20);
    expect(end.tracks.flatMap((t) => t.out)).toEqual([]); // all wait empty until the Kiln has room
  });

  test('mites eat Peat, take what lies ready at either end, and crawl without it', () => {
    const fed = withMites(line({ stock: { clay: 200 } }, {}), 4, 1);
    expect([w.percentOf(fed.tracks[0]!), w.percentOf(run(fed, 40_000).tracks[0]!)]).toEqual([50, 25]);
    const pile = run(withMites(line({ kind: 'harvester', recipe: 'tap', stock: { resin: 40 } }, { stock: { peat: 50 } }), 4), 60_000);
    expect(stockOf(pile, 4).peat).toBe(49); // they wait, because a pile of Peat has no room for Resin
  });

  test('sealant takes 2 Resin each and one Peat for 10, by hand or over two tracks', () => {
    const kiln = { kind: 'kiln', recipe: 'sealant' } as const;
    const none = line({}, { ...kiln, stock: { resin: 20 } });
    expect([w.statusOf(none.buildings[1]!), w.missingIn(none.buildings[1]!)]).toEqual(['needs-goods', ['peat']]);
    const full = line({}, { ...kiln, stock: { resin: 20, peat: 2 } });
    expect(stockOf(run(full, 41_000), 4)).toEqual({ sealant: 10, peat: 1 });
    const pack = { ...none, rocky: { ...none.rocky, pack: { peat: 20, resin: 20 } } };
    expect(given({ ...pack, buildings: [{ ...none.buildings[1]!, stock: {} }] }, { type: 'fill', building: 4 }).jobs).toMatchObject([{ goods: { resin: 20, peat: 10 } }]);
    expect(given(pack, { type: 'fill', building: 4 }).jobs).toMatchObject([{ goods: { peat: 10 } }]);
    expect(refusal(line({}, { ...kiln, stock: { resin: 20, peat: 10 } }), { type: 'fill', building: 4 })).toBe('It is full');
    const [track] = none.tracks;
    const pile: w.Building = { id: 7, kind: 'stockpile', hex: { q: 1, r: 4 }, stock: { peat: 100 }, recipe: null, workedMs: 0, heat: 0 };
    const second = { ...track!, id: 8, hexes: [{ q: 2, r: 4 }, { q: 3, r: 4 }], from: { ...track!.from, building: 7 } };
    const two = line({ stock: { resin: 100 } }, kiln);
    const end = run({ ...two, buildings: [...two.buildings, pile], tracks: [w.putMites(track!, 8), w.putMites(second, 2)] }, 400_000);
    expect(stockOf(end, 4).sealant).toBe(w.MACHINE_ROOM);
  });

  test('mites never eat the Peat that a machine needs, and nothing while they wait', () => {
    const kiln = run(withMites(line({ stock: { clay: 200 } }, { kind: 'kiln', recipe: 'brick', stock: { peat: 3 } }), 4, 20), 600_000);
    expect(stockOf(kiln, 4)).toEqual({ clay: 20, brick: 6 });
    expect([w.statusOf(kiln.buildings[1]!), w.missingIn(kiln.buildings[1]!)]).toEqual(['needs-goods', ['peat']]);
    expect(run(kiln, 300_000).tracks).toEqual(kiln.tracks);
    const again = run({ ...kiln, buildings: kiln.buildings.map((b) => (b.id === 4 ? { ...b, stock: { ...b.stock, peat: 5 } } : b)) }, 60_000);
    expect(stockOf(again, 4).brick).toBe(16);
  });

});

describe('heaps', () => {
  test('a building gives nothing back, and what is inside drops on the ground, whatever the pack holds', () => {
    const full = { basalt: 100, quartz: 15 };
    const state = until(given(built('stockpile', full, { clay: 150 }), { type: 'remove', building: 1 }), idle);
    const { hex } = built('stockpile').buildings[0]!;
    expect([state.buildings, state.rocky.pack, state.heaps]).toEqual([[], full, [{ hex, goods: { clay: 150 } }]]);
    expect(w.siteProblem(state, hex, 'lab')).toBe('Pick up what lies here first');
    expect(w.owned(state).clay).toBeUndefined();
    const stuck = until(given(state, { type: 'collect', hex }), idle);
    expect([stuck.heaps, stuck.notice?.text]).toEqual([state.heaps, 'Rocky’s pack is full']);
    const some = until(given({ ...state, rocky: { ...state.rocky, pack: { basalt: 20 } } }, { type: 'collect', hex }), idle);
    expect([some.rocky.pack, some.heaps[0]!.goods]).toEqual([{ basalt: 20, clay: 100 }, { clay: 50 }]);
    const all = until(given({ ...some, rocky: { ...some.rocky, pack: {} } }, { type: 'collect', hex }), idle);
    expect([all.rocky.pack, all.heaps, w.siteProblem(all, hex, 'lab')]).toEqual([{ clay: 50 }, [], undefined]);
    expect(refusal(all, { type: 'collect', hex })).toBe('Nothing lies here');
  });

  test('a save from before them goes on', () => {
    const { heaps: _, ...old } = { ...w.newGame(3), version: 12 };
    expect(w.load(JSON.stringify(old))).toEqual(w.newGame(3));
  });
});

describe('loose ends', () => {
  /** Bare ground around a row, and where it begins. */
  const { s: SEED, o } = SEEDS.flatMap((s) => [-6, -5, -4, -3, -2].flatMap((q) => [-2, -1, 0, 1, 2, 3, 4].map((r) => ({ s, o: { q, r } }))))
    .find(({ s, o }) => [-1, 0, 1].every((r) => Array.from({ length: 11 }, (_, q) => ({ q: q - 1 + o.q, r: r + o.r })).every((h) => !w.landOf(s).findAt(h))) && !w.landOf(s).findAt({ q: o.q + 5, r: o.r - 2 }))!;
  const at = (q: number, r = 0): Axial => ({ q: q + o.q, r: r + o.r });
  const pile = (id: number, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind: 'stockpile', hex, stock, recipe: null, workedMs: 0, heat: 0 });
  const row = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => at(from + i));
  const land = (buildings: w.Building[], pack: w.Goods = { block: 40, brick: 20 }): w.State =>
    ({ ...holding(pack, { nextId: 30, discoveries: ['kiln', 'mites', 'fluids', 'capping'], buildings }), seed: SEED, shell: null });
  const draw = (state: w.State, points: readonly Axial[], grip?: w.Grip, line: w.LineKind = 'track'): w.Order => {
    const { way, ...ends } = w.lineThrough(state, line, points, grip);
    return grip ? { type: 'reroute', line: grip.line, ...way!, ...ends } : { type: line, ...way!, ...ends };
  };
  const laid = (state: w.State, ...args: Parameters<typeof draw> extends [unknown, ...infer R] ? R : never) => until(given(state, draw(state, ...args)), idle);
  const busy = (state: w.State, mites = 3): w.State => ({ ...state, tracks: [{ ...w.putMites(state.tracks[0]!, mites), food: 20 }, ...state.tracks.slice(1)] });

  test('a track can lie with no building at all, and is paid like any other', () => {
    const state = laid(land([]), [at(1), at(5)]);
    expect(state.tracks).toMatchObject([{ hexes: row(1, 5), from: { building: w.NOWHERE }, to: { building: w.NOWHERE } }]);
    expect(state.rocky.pack).toEqual({ block: 35, brick: 16 });
    expect(w.looseEndsOf(state.tracks[0]!)).toEqual([{ hex: at(1), atStart: true }, { hex: at(5), atStart: false }]);
    expect(w.endsOf(state, state.tracks[0]!)).toEqual([at(0), at(6)]);
    const waiting = busy(state);
    expect(run(waiting, 30_000).tracks).toEqual(waiting.tracks);
    expect(until(given(waiting, { type: 'lift', track: state.tracks[0]!.id }), idle).heaps).toEqual([{ hex: at(1), goods: { worker: 3, peat: 20 } }]);
    expect(refusal(land([]), { type: 'track', from: at(0), to: at(2), hexes: [at(1)], loose: 'both' })).toContain('two tiles');
  });

  test('buildings that are put at its ends are joined by themselves, and goods run', () => {
    let state = busy(laid(land([], { block: 60, brick: 30, cord: 10 }), [at(1), at(5)]));
    expect(w.wouldJoin(state, 'stockpile', at(6))).toEqual([at(5)]);
    expect(w.wouldJoin(state, 'stockpile', at(8))).toEqual([]);
    state = until(given(state, { type: 'build', kind: 'stockpile', hex: at(0) }, { type: 'build', kind: 'stockpile', hex: at(6) }), idle);
    const [a, b] = state.buildings as [w.Building, w.Building];
    expect(state.tracks[0]).toMatchObject({ from: { building: a.id }, to: { building: b.id } });
    const end = run({ ...state, buildings: [{ ...a, stock: { clay: 50 } }, b] }, 60_000);
    expect(stockOf(end, b.id).clay).toBeGreaterThan(10);
    expect(count(end, 'clay')).toBe(50);
  });

  test('it takes the direction in which goods can go', () => {
    const state = busy(laid(land([pile(1, at(0))]), [at(0), at(5)]));
    expect(state.tracks[0]).toMatchObject({ from: { building: 1 }, to: { building: w.NOWHERE } });
    // A Lab only takes, so a track that was drawn away from it runs the other way.
    const lab: w.Building = { ...pile(2, at(0)), kind: 'lab' };
    expect(laid(land([lab]), [at(0), at(4)]).tracks[0]).toMatchObject({ hexes: [...row(1, 4)].reverse(), from: { building: w.NOWHERE }, to: { building: 2 } });
    const open = busy(laid(land([]), [at(1), at(5)]));
    const ready = { ...open, buildings: [lab] };
    const order = draw(ready, [...[...row(1, 5)].reverse(), at(0)], { line: open.tracks[0]!.id, atStart: true });
    expect(order).toMatchObject({ isTurned: true, to: at(0) });
    expect(until(given(ready, order), idle).tracks[0]).toMatchObject({ hexes: [...row(1, 5)].reverse(), from: { building: w.NOWHERE }, to: { building: 2 } });
    expect(given(open, { type: 'reverse', track: open.tracks[0]!.id }).tracks[0]!.hexes).toEqual([...row(1, 5)].reverse());
  });

  test('a loose end goes on to a building or to bare ground, for the price of the new tiles', () => {
    const start = busy(run(laid(land([pile(1, at(0), { clay: 60 })]), [at(0), at(3)]), 100));
    const id = start.tracks[0]!.id;
    const further = laid(start, [...row(1, 3), at(5)], { line: id, atStart: false });
    expect([further.tracks[0]!.hexes, further.rocky.pack]).toEqual([row(1, 5), { block: 35, brick: 16 }]);
    const ready = { ...further, buildings: [...further.buildings, pile(2, at(7))] };
    const done = laid(ready, [...row(1, 5), at(7)], { line: id, atStart: false });
    expect(done.tracks[0]).toMatchObject({ hexes: row(1, 6), to: { building: 2 } });
    const end = run(done, 60_000);
    expect(stockOf(end, 2).clay).toBeGreaterThan(5);
    expect(count(end, 'clay')).toBe(60);
    // Back along its own tiles it gets shorter.
    const shorter = laid(further, row(1, 2), { line: id, atStart: false });
    expect([shorter.tracks[0]!.hexes, shorter.rocky.pack]).toEqual([row(1, 2), { block: 35, brick: 16 }]);
  });

  test('it can be begun towards a building, and goes on from its start too', () => {
    const state = laid(land([pile(2, at(7))]), [at(4), at(7)]);
    expect(state.tracks[0]).toMatchObject({ hexes: row(4, 6), from: { building: w.NOWHERE }, to: { building: 2 } });
    const ready = { ...state, buildings: [...state.buildings, pile(1, at(0), { clay: 60 })] };
    const done = laid(ready, [...row(4, 6)].reverse().concat(at(0)), { line: state.tracks[0]!.id, atStart: true });
    expect(done.tracks[0]).toMatchObject({ hexes: row(1, 6), from: { building: 1 }, to: { building: 2 } });
  });

  test('a building can be taken down while lines end at it, and built again', () => {
    const line = run(busy(laid(land([pile(1, at(0), { clay: 120 }), pile(2, at(6))], { block: 10, brick: 10 }), [at(0), at(6)])), 21_000);
    const gone = until(given(line, { type: 'remove', building: 2 }), idle);
    expect(gone.tracks[0]).toMatchObject({ hexes: row(1, 5), to: { building: w.NOWHERE } });
    const still = run(gone, 120_000);
    expect(still.tracks[0]!.out.every((m) => m.good === 'clay')).toBe(true);
    const clear = until(given(still, { type: 'collect', hex: at(6) }), idle);
    const again = until(given(clear, { type: 'build', kind: 'stockpile', hex: at(6) }), idle);
    expect(again.tracks[0]!.to.building).toBe(again.buildings.at(-1)!.id);
    const end = run(again, 30_000);
    expect(stockOf(end, again.buildings.at(-1)!.id).clay).toBeGreaterThan(3);
    expect(count(end, 'clay') + (end.rocky.pack.clay ?? 0)).toBe(120);
  });

  test('what the new building does not take goes back to the start', () => {
    const line = run(busy(laid(land([pile(1, at(0), { clay: 120 }), pile(2, at(6))]), [at(0), at(6)])), 21_000);
    const gone = { ...line, buildings: [line.buildings[0]!, { ...pile(3, at(7, 1)), kind: 'vat' as const, recipe: 'paste' }], tracks: line.tracks.map((t) => ({ ...t, to: { ...t.to, building: w.NOWHERE } })) };
    expect(gone.tracks[0]!.out.length).toBeGreaterThan(0);
    const order = draw({ ...gone, buildings: [pile(1, at(0), { peat: 5 }), gone.buildings[1]!] }, [...row(1, 5), at(7, 1)], { line: line.tracks[0]!.id, atStart: false });
    const done = until(given(gone, order), idle);
    expect(done.tracks[0]!.out).toEqual([]);
    expect([w.mitesOn(done.tracks[0]!), stockOf(done, 1).clay! + (stockOf(line, 2).clay ?? 0)]).toEqual([3, 120]);
  });

  test('turning a building lets go of a track, and turning it back joins it again', () => {
    const kiln: w.Building = { ...pile(2, at(6)), kind: 'kiln', facing: 0, recipe: 'brick', crew: { mites: 0, ...w.EMPTY_LARDER } };
    const state = laid(land([pile(1, at(0)), kiln]), [at(0), at(6)]);
    const swapped = given(state, { type: 'turn', building: 2 });
    expect(swapped.tracks[0]!.to.building).toBe(w.NOWHERE);
    expect(given(swapped, { type: 'turn', building: 2 }).tracks).toEqual(state.tracks);
    // Only the other end moves, so the track stays.
    expect(given(state, { type: 'turn', building: 2, facing: 1 }).tracks).toEqual(state.tracks);
  });

  test('a conduit can have a loose end, and a branch too', () => {
    const pipe = laid(land([]), [at(1), at(4)], undefined, 'conduit');
    expect(pipe.aqueducts).toMatchObject([{ kind: 'conduit', hexes: row(1, 4), from: w.NOWHERE, to: w.NOWHERE }]);
    expect(run(pipe, 10_000).aqueducts).toEqual(pipe.aqueducts);
    const main = busy(laid(land([pile(1, at(0), { clay: 90 }), pile(2, at(7))]), [at(0), at(7)]));
    const forked = laid(main, [at(3), at(4, -1)]);
    expect(forked.tracks[1]).toMatchObject({ trunk: { hex: at(3) }, hexes: [at(4, -1)], from: { building: 1 }, to: { building: w.NOWHERE } });
    expect(stockOf(run(forked, 60_000), 2).clay).toBeGreaterThan(5);
    const joined = until(given({ ...forked, rocky: { ...forked.rocky, pack: { ...forked.rocky.pack, block: 30 } } }, { type: 'build', kind: 'stockpile', hex: at(5, -2) }), idle);
    expect(joined.tracks[1]!.to.building).toBe(joined.buildings.at(-1)!.id);
    const gone = until(given(forked, { type: 'remove', building: 1 }), idle);
    expect(gone.tracks.map((t) => t.from.building)).toEqual([w.NOWHERE, w.NOWHERE]);
    expect(run(gone, 30_000).tracks).toHaveLength(2);
  });
});

describe('a plan', () => {
  /** Bare ground around a row, and where it begins. */
  const { s: SEED, o } = SEEDS.flatMap((s) => [-6, -5, -4, -3, -2].flatMap((q) => [-2, -1, 0, 1, 2, 3, 4].map((r) => ({ s, o: { q, r } }))))
    .find(({ s, o }) => [-1, 0, 1].every((r) => Array.from({ length: 11 }, (_, q) => ({ q: q - 1 + o.q, r: r + o.r })).every((h) => !w.landOf(s).findAt(h))))!;
  const at = (q: number, r = 0): Axial => ({ q: q + o.q, r: r + o.r });
  const row = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => at(from + i));
  const pile = (id: number, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind: 'stockpile', hex, stock, recipe: null, workedMs: 0, heat: 0 });
  const land = (buildings: readonly w.Building[], pack: w.Goods = { block: 40, brick: 20 }): w.State =>
    ({ ...w.newGame(SEED), nextId: 20, discoveries: ['kiln', 'mites'], buildings, rocky: { ...w.newGame(SEED).rocky, hex: at(0, 1), pack } });
  const site = (q: number, kind: w.BuildingKind = 'stockpile'): w.Order => ({ type: 'plan', order: { type: 'build', kind, hex: at(q) } });
  /** What the player draws in the plan, as the page does it. */
  const draw = (state: w.State, points: readonly Axial[], grip?: w.Grip): w.Order => {
    const { way, ...ends } = w.lineThrough(w.plannedWorld(state), 'track', points, grip);
    return { type: 'plan', order: grip ? { type: 'reroute', line: grip.line, ...ends, ...way! } : { type: 'track', ...ends, ...way! } };
  };
  const planned = (state: w.State, ...orders: readonly (w.Order | ((s: w.State) => w.Order))[]) => orders.reduce<w.State>((s, o) => given(s, typeof o === 'function' ? o(s) : o), state);
  const all = (state: w.State): w.Order => ({ type: 'realize', ghosts: state.plan.map((g) => g.id) });
  const isOver = (state: w.State) => state.jobs.length === 0;

  test('it is free, needs no goods, and blocks nobody', () => {
    const state = planned(land([], {}), site(1), site(6), (s) => draw(s, [at(1), at(6)]));
    expect([state.rocky.pack, state.jobs, state.buildings, state.tracks]).toEqual([{}, [], [], []]);
    expect(state.plan.map((g) => g.type)).toEqual(['build', 'build', 'track']);
    expect(w.plannedWorld(state).tracks[0]).toMatchObject({ hexes: row(2, 5), from: { building: 20 }, to: { building: 21 } });
    expect(w.signalOf(state)).toEqual(w.signalOf(land([])));
    expect(w.plannedLines(state)).toMatchObject([{ from: at(1), to: at(6), hexes: row(2, 5) }]);
    expect(until(given(state, { type: 'walk', hex: at(3) }), isOver).rocky.hex).toEqual(at(3));
    expect(w.load(JSON.stringify(state))).toEqual(state);
  });

  test('the same rules hold as for what is real', () => {
    const state = planned(land([]), site(1));
    expect(refusal(state, site(1))).toBe('This tile is taken');
    expect(refusal(state, site(2, 'nursery'))).toContain('Needs the discovery');
    expect(refusal(land([{ ...pile(1, at(3)) }]), site(3))).toBe('This tile is taken');
    const grinder: w.Building = { ...pile(2, at(3)), kind: 'grinder' };
    const lab: w.Building = { ...pile(3, at(6)), kind: 'lab' };
    expect(refusal(land([grinder, lab]), { type: 'plan', order: { type: 'track', from: at(6), to: at(3), hexes: row(4, 5).reverse() } })).toBeUndefined();
  });

  test('plans go further than the signal, but are built only where there is some', () => {
    const state = land([]);
    const { seen, clear } = w.signalOf(state);
    const hex = seen.slice(clear).find((h) => w.siteProblem(w.plannedWorld(state), h, 'stockpile') === undefined)!;
    expect(refusal(state, { type: 'build', kind: 'stockpile', hex })).toContain('no signal');
    const plan = planned(state, { type: 'plan', order: { type: 'build', kind: 'stockpile', hex } });
    expect(refusal(plan, all(plan))).toContain('no signal');
  });

  test('something real goes over it only when asked to, and the same thing builds it', () => {
    const state = planned(land([]), site(1), site(4));
    const lab = { type: 'build', kind: 'lab', hex: at(1) } as const;
    expect(w.order(state, lab)).toMatchObject({ ok: false, isPlanned: true });
    expect(given(state, { ...lab, replaces: true }).plan).toHaveLength(1);
    expect(given(state, { ...lab, kind: 'stockpile' })).toMatchObject({ plan: [{ hex: at(4) }], jobs: [{ type: 'build' }] });
    expect(w.order(state, { type: 'track', from: at(2), to: at(6), hexes: row(3, 5), loose: 'both' })).toMatchObject({ isPlanned: true });
    expect(given(state, { type: 'unplan', ghosts: [20] }).plan).toMatchObject([{ id: 21 }]);
  });

  test('Rocky builds all of it with what is in the pack, and it is the same as drawn', () => {
    const plan = planned(land([]), site(1), site(6), (s) => draw(s, [at(1), at(6)]), (s) => draw(s, [at(4), at(5, 1)]));
    expect(w.planPrice(plan, plan.plan.map((g) => g.id))).toEqual({ block: 16, brick: 6 });
    const world = w.plannedWorld(plan);
    const end = until(given(plan, all(plan)), isOver);
    expect([end.plan, end.rocky.pack]).toEqual([[], { block: 24, brick: 14 }]);
    expect(end.buildings.map((b) => b.hex)).toEqual(expect.arrayContaining([at(1), at(6)]));
    const ways = (s: w.State) => s.tracks.map((t) => [t.hexes, s.buildings.find((b) => b.id === t.from.building)?.hex, s.buildings.find((b) => b.id === t.to.building)?.hex]);
    expect(ways(end)).toEqual(ways(world));
  });

  test('it ends where the goods end, never fetches any, and goes on later', () => {
    const plan = planned(land([pile(1, at(0), { block: 100 }), pile(2, at(9))], { block: 3, brick: 4 }), (s) => draw(s, [at(0), at(9)]));
    const half = until(given(plan, all(plan)), isOver);
    expect(half.tracks).toMatchObject([{ hexes: row(1, 3), from: { building: 1 }, to: { building: w.NOWHERE } }]);
    expect(half.buildings[0]!.stock).toEqual({ block: 100 });
    expect(half.plan).toMatchObject([{ id: 20, on: at(3), hexes: row(4, 8) }]);
    expect(half.notice?.text).toBe('Needs 1 Basalt Block more in the pack. The rest stays planned');
    expect(w.plannedLines(half)).toMatchObject([{ hexes: row(4, 8), to: at(9), isOn: true }]);
    expect(w.plannedWorld(half).tracks).toMatchObject([{ hexes: row(1, 8), to: { building: 2 } }]);
    expect(w.planPrice(half, [20])).toEqual({ block: 5 });
    const more = { ...half, rocky: { ...half.rocky, pack: { block: 20 } } };
    const end = until(given(more, all(more)), isOver);
    expect([end.tracks[0]!.hexes, end.tracks[0]!.to.building, end.plan, end.rocky.pack]).toEqual([row(1, 8), 2, [], { block: 15 }]);
  });

  test('it begins at the nearer end, and the direction stays', () => {
    const start = land([pile(1, at(0)), pile(2, at(9))], { block: 3, brick: 4 });
    const plan = planned({ ...start, rocky: { ...start.rocky, hex: at(8, 1) } }, (s) => draw(s, [at(0), at(9)]));
    const half = until(given(plan, all(plan)), isOver);
    expect(half.tracks).toMatchObject([{ hexes: row(6, 8), from: { building: w.NOWHERE }, to: { building: 2 } }]);
    const more = { ...half, rocky: { ...half.rocky, pack: { block: 20 } } };
    expect(until(given(more, all(more)), isOver)).toMatchObject({ plan: [], tracks: [{ hexes: row(1, 8), from: { building: 1 }, to: { building: 2 } }] });
  });

  test('a building needs its whole price, and is left out without it', () => {
    const plan = planned(land([], { block: 7 }), site(1, 'lab'), site(4));
    const end = until(given(plan, all(plan)), isOver);
    expect([end.buildings.map((b) => b.kind), end.plan]).toMatchObject([['stockpile'], [{ kind: 'lab' }]]);
    expect(refusal(end, all(end))).toBe('Needs 8 Basalt Block more in the pack');
  });

  test('an order that is given up is a plan again', () => {
    const plan = planned(land([pile(1, at(0)), pile(2, at(9))], { block: 3, brick: 4 }), (s) => draw(s, [at(0), at(9)]));
    const busy = run(given(plan, all(plan)), 3000);
    expect(busy.jobs.map((j) => j.type)).toEqual(['track', 'realize']);
    const left = given(busy, { type: 'cancel', job: busy.jobs[0]!.id });
    expect([left.jobs, left.plan, left.rocky.pack]).toEqual([[], plan.plan, plan.rocky.pack]);
  });

  test('a loose end can go on in the plan, and a planned line be drawn further or shorter', () => {
    const real = until(given(land([pile(1, at(0))]), { type: 'track', from: at(0), to: at(3), hexes: row(1, 2), loose: 'to' }), isOver);
    const id = real.tracks[0]!.id;
    const grip = { line: id, atStart: false };
    const plan = planned(real, (s) => draw(s, [...row(1, 2), at(5)], grip));
    expect(plan.plan).toMatchObject([{ on: at(2), hexes: row(3, 5), loose: 'to' }]);
    const further = planned(plan, (s) => draw(s, [...row(1, 5), at(7)], grip));
    expect(further.plan).toMatchObject([{ on: at(2), hexes: row(3, 7) }]);
    expect(planned(further, (s) => draw(s, row(1, 3), grip)).plan).toMatchObject([{ hexes: [at(3)] }]);
    expect(until(given(further, all(further)), isOver)).toMatchObject({ plan: [], tracks: [{ id, hexes: row(1, 7), to: { building: w.NOWHERE } }] });
    const alone = planned(land([]), (s) => draw(s, [at(1), at(4)]), site(5));
    expect(w.plannedWorld(alone).tracks[0]!.to.building).not.toBe(w.NOWHERE);
  });

  test('two Rockies build a part each', () => {
    const plan = planned(land([]), site(1), site(8));
    const two: w.State = { ...plan, other: { rocky: { ...plan.rocky, id: 2, hex: at(8, 1) }, jobs: [] } };
    const sent = given(two, { type: 'realize', ghosts: [20] }, { type: 'switch' }, { type: 'realize', ghosts: [21] });
    const end = until(sent, (s) => s.jobs.length === 0 && s.other!.jobs.length === 0);
    expect([end.buildings.length, end.plan, end.rocky.pack, end.other!.rocky.pack]).toEqual([2, [], { block: 35, brick: 20 }, { block: 35, brick: 20 }]);
  });
});

describe('forks', () => {
  const at = (q: number, r = 0): Axial => ({ q, r });
  /** A seed with bare ground all around the track of `line`. */
  const SEED = SEEDS.find((s) => w.LAND.filter((h) => h.q >= -1 && h.q <= 9 && Math.abs(h.r) <= 4 && Math.abs(h.q + h.r) <= 9).every((h) => !w.landOf(s).findAt(h) || h.r === 4 || h.q > 8))
    ?? SEEDS.find((s) => [1, 2, 3, 4, 5, 6].every((q) => [-3, -2, -1, 0].every((r) => !w.landOf(s).findAt(at(q, r)))))!;
  const pile = (id: number, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind: 'stockpile', hex, stock, recipe: null, workedMs: 0, heat: 0 });
  /** The track from (0, 0) to (7, 0), and a Stockpile at (6, -3) for a branch that leaves it at (3, 0). */
  const ready = (stock: w.Goods = { clay: 200 }, pack: w.Goods = { block: 20, brick: 20 }): w.State => {
    const start = line({ stock }, {});
    return { ...start, seed: SEED, nextId: 30, buildings: [...start.buildings, pile(20, at(6, -3))], rocky: { ...start.rocky, pack } };
  };
  const branch = (state: w.State, from = at(3), to = at(6, -3)): w.Order => {
    const { way, ...ends } = w.lineThrough(state, 'track', [from, to]);
    return { type: 'track', ...ends, ...way! };
  };
  const forked = (stock?: w.Goods, mites = 4) => {
    const state = until(given(ready(stock), branch(ready(stock))), idle);
    return { ...state, tracks: [{ ...w.putMites(state.tracks[0]!, mites), food: 20 }, ...state.tracks.slice(1)] };
  };
  const all = (state: w.State) => state.tracks.reduce((sum, t) => sum + w.mitesOn(t), 0);

  test('a track can begin at a tile of another one, for a block each tile and one hopper', () => {
    const state = ready();
    const asked = branch(state) as w.Order & w.Way;
    expect(asked).toMatchObject({ from: at(3), hexes: [at(4, -1), at(5, -2)] });
    const laid = until(given(state, asked), idle);
    expect(laid.rocky.pack).toEqual({ block: 18, brick: 18 });
    expect(laid.tracks[1]).toMatchObject({ trunk: { track: 5, hex: at(3) }, from: { building: 1 }, to: { building: 20 }, hexes: asked.hexes });
    expect(w.fullWay(laid.tracks, laid.tracks[1]!)!.hexes).toEqual([at(1), at(2), at(3), ...asked.hexes]);
    expect(refusal(laid, { type: 'track', from: at(3), to: at(3, 3), hexes: [] })).toBe('This tile is a fork already');
    expect(w.isLineStart(laid, at(3), 'track')).toBe(false);
    expect(w.isLineStart(laid, at(2), 'track')).toBe(true);
    expect(refusal(state, { type: 'track', from: at(3), to: at(0), hexes: asked.hexes })).toBe('It cannot end where it begins');
  });

  test('it turns by 60 degrees at most, seen from where the mites come', () => {
    const state = ready();
    // Straight back from (3, 0) lies (2, 1), a turn of 120 degrees.
    expect(refusal({ ...state, buildings: [...state.buildings, pile(21, at(1, 2))] }, { type: 'track', from: at(3), to: at(1, 2), hexes: [at(2, 1)] })).toBe('There is no way for a track here');
  });

  test('a building right beside a track needs no tile of its own', () => {
    const state = { ...ready(), buildings: [...ready().buildings, pile(21, at(4, -1))] };
    const asked = branch(state, at(3), at(4, -1)) as w.Order & w.Way;
    expect(asked.hexes).toEqual([]);
    const laid = until(given(state, asked), idle);
    expect(laid.rocky.pack).toEqual({ block: 20, brick: 18 });
    const fed = { ...laid, tracks: [{ ...w.putMites(laid.tracks[0]!, 2), paste: 20 }, ...laid.tracks.slice(1)] };
    expect(stockOf(run(fed, 60_000), 21).clay).toBeGreaterThan(5);
    expect(until(given(w.load(JSON.stringify(laid))!, { type: 'lift', track: laid.tracks[1]!.id }), idle)).toMatchObject({ rocky: { pack: { block: 20, brick: 18 } }, tracks: [{ id: 5 }] });
  });

  test('its ends take turns, and nothing is lost', () => {
    const end = run(forked(), 180_000);
    const [a, b] = [stockOf(end, 4).clay!, stockOf(end, 20).clay!];
    expect(a + b).toBeGreaterThan(40);
    expect(Math.abs(a - b)).toBeLessThanOrEqual(6);
    expect([count(end, 'clay'), all(end)]).toEqual([200, 4]);
  });

  test('mites go where something is needed, and only there', () => {
    const start = forked({ peat: 200 });
    const kiln = (id: number, hex: Axial): w.Building => ({ ...pile(id, hex), kind: 'kiln', recipe: 'brick' });
    const state = { ...start, buildings: [start.buildings[0]!, kiln(4, at(7)), pile(20, at(6, -3), { resin: 5 })] };
    const end = run(state, 120_000);
    expect([stockOf(end, 4).peat, stockOf(end, 20)]).toEqual([10, { resin: 5 }]);
    expect(end.tracks.flatMap((t) => t.out)).toEqual([]);
    const open = run({ ...end, buildings: end.buildings.map((b) => (b.id === 20 ? pile(20, b.hex) : b)) }, 60_000);
    expect(stockOf(open, 20).peat).toBeGreaterThan(5);
  });

  test('a branch can fork again', () => {
    const start = forked();
    const state = { ...start, buildings: [...start.buildings, pile(21, at(4, -3))] };
    const fork = start.tracks[1]!.hexes[0]!;
    const laid = until(given(state, branch(state, fork, at(4, -3))), idle);
    expect(w.teamAt(laid, laid.tracks[2]!).map((t) => t.to.building)).toEqual([4, 20, 21]);
    const end = run(laid, 180_000);
    expect(Math.min(...[4, 20, 21].map((id) => stockOf(end, id).clay ?? 0))).toBeGreaterThan(10);
    expect([count(end, 'clay'), all(end)]).toEqual([200, 4]);
  });

  test('taking one up leaves the others running, with all the mites', () => {
    const busy = run(forked(), 23_000);
    const [trunk, side] = busy.tracks as [w.Track, w.Track];
    for (const [gone, left] of [[side, 4], [trunk, 20]] as const) {
      const state = until(given(busy, { type: 'lift', track: gone.id }), idle);
      expect(state.tracks).toHaveLength(1);
      const [kept] = state.tracks as [w.Track];
      expect([kept.to.building, kept.trunk, kept.food > 0, w.mitesOn(kept)]).toEqual([left, undefined, true, 4]);
      expect(state.rocky.pack).toEqual(busy.rocky.pack);
      // What its mites carried lies where it began.
      expect(count(state, 'clay') + (state.heaps[0]?.goods.clay ?? 0)).toBe(200);
      const end = run(state, 60_000);
      expect(stockOf(end, left).clay).toBeGreaterThan((stockOf(state, left).clay ?? 0) + 5);
      const other = left === 4 ? 20 : 4;
      expect(stockOf(end, other).clay).toBe(stockOf(state, other).clay);
      const none = until(given(end, { type: 'lift', track: kept.id }), idle);
      expect([none.tracks, none.heaps.some((h) => h.goods.worker === 4)]).toEqual([[], true]);
    }
  });

  test('mites and food are for all of it, whichever part was clicked', () => {
    const start = { ...forked({}, 0), discoveries: ['kiln', 'mites', 'pannier'] as const };
    const branchId = start.tracks[1]!.id;
    const state = { ...start, rocky: { ...start.rocky, pack: { worker: 5, peat: 0, pannier: 2 } } };
    const staffed = until(given(state, { type: 'assign', track: branchId, amount: 5 }), idle);
    const on = until(given(staffed, { type: 'equip', track: branchId, amount: 2 }), idle);
    expect([w.mitesOn(on.tracks[0]!), w.mitesOn(on.tracks[1]!), w.panniersOn(w.wholeTrack(on, on.tracks[1]!))]).toEqual([5, 0, 2]);
    expect(refusal(on, { type: 'recall', track: branchId, amount: 6 })).toContain('not so many');
    expect(until(given(run(on, 9000), { type: 'recall', track: 5, amount: 5 }), idle).rocky.pack).toMatchObject({ worker: 5, pannier: 2 });
    expect(refusal(on, { type: 'reverse', track: 5 })).toBe('A track with branches cannot be turned');
  });

  test('another way keeps the forks, and a branch can get one too', () => {
    const busy = run(forked(), 20_000);
    const [trunk, side] = busy.tracks as [w.Track, w.Track];
    const loop = [at(1), at(2), at(3), at(4), at(5), at(5, 1), at(6, 1)];
    if (w.isLine(at(0), loop, at(7))) {
      const moved = until(given(busy, { type: 'reroute', line: trunk.id, hexes: loop, under: [] }), idle);
      expect([all(moved), count(moved, 'clay')]).toEqual([4, 200]);
    }
    expect(refusal(busy, { type: 'reroute', line: trunk.id, hexes: [at(1), at(2, -1), at(3, -1), at(4, -1), at(5, -1), at(6, -1)], under: [] })).toBe('Its branches have to keep their forks');
    const bent = w.bendWay(busy, side.id, side, 1, at(5, -3));
    expect(bent).toBeDefined();
    const moved = until(given(busy, { type: 'reroute', line: side.id, ...bent! }), idle);
    expect(moved.tracks[1]).toMatchObject({ trunk: { track: 5, hex: at(3) }, hexes: bent!.hexes });
    expect([all(moved), count(moved, 'clay')]).toEqual([4, 200]);
    for (let index = 0; index < trunk.hexes.length; index++) {
      const way = w.bendWay(busy, trunk.id, trunk, index, at(index + 1, 1));
      if (way) expect(way.hexes).toContainEqual(at(3));
    }
  });
});

describe('underpasses', () => {
  const at = (q: number, r = 0): Axial => ({ q, r });
  const row = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => at(from + i));
  /** A strip of land from -5 to 9, one tile high, where some tiles are taken. */
  const strip = (...taken: number[]) => [(h: Axial) => h.r === 0 && h.q >= -5 && h.q <= 9 && !taken.includes(h.q), (h: Axial) => h.r === 0 && h.q >= -5 && h.q <= 9] as const;

  test('a line goes under up to three tiles in a row, and no more', () => {
    expect(w.findLine([HOME, at(8)], ...strip(3, 4, 5))).toEqual({ hexes: row(1, 7), under: row(3, 5) });
    expect(w.findLine([HOME, at(8)], ...strip(3, 4, 5, 6))).toBeUndefined();
    // Nothing is between the building and what is in the way, so there is no room for the entrance.
    expect(w.findLine([HOME, at(8)], ...strip(1))).toBeUndefined();
  });

  test('one line can have several, with an end and a beginning between them', () => {
    const way = w.findLine([HOME, at(8)], ...strip(2, 5))!;
    expect([way.under, w.tunnelsOf(way)]).toEqual([[at(2), at(5)], 2]);
    expect(w.findLine([HOME, at(8)], ...strip(2, 3, 4, 6))).toBeUndefined(); // tile 5 cannot be both
  });

  test('a short way around is better, a long one is not', () => {
    const land = (h: Axial) => distance(h, at(4)) <= 5;
    const around = w.findLine([HOME, at(8)], (h) => land(h) && !equal(h, at(4)), land)!;
    expect(around.under).toEqual([]);
    const wall = w.findLine([HOME, at(8)], (h) => land(h) && h.q !== 4, land)!;
    expect([wall.hexes.length, wall.under]).toEqual([7, [at(4)]]);
    // A point on something that is in the way takes the line under it.
    expect(w.findLine([HOME, at(4), at(8)], (h) => land(h) && !equal(h, at(4)), land)!.under).toEqual([at(4)]);
  });
  const equal = (a: Axial, b: Axial) => hexKey(a) === hexKey(b);

  test('an underpass is straight and has an end on both sides', () => {
    expect(w.isLine(HOME, row(1, 5), at(6), row(2, 4))).toBe(true);
    expect(w.isLine(HOME, row(1, 4), at(5), row(2, 4))).toBe(false); // no exit
    expect(w.isLine(HOME, row(1, 6), at(7), row(2, 5))).toBe(false); // too long
    expect(w.isLine(HOME, [at(1), at(2), at(2, 1), at(2, 2)], at(2, 3), [at(2)])).toBe(false); // a turn underground
    expect(w.isLine(HOME, [at(1), at(2), at(3), at(4), at(5)], at(6), [at(2), at(4)])).toBe(false);
  });

  /** A track of 6 tiles from 0 to 7, as in `line`, which another one crosses. */
  const crossed = (): w.State => {
    const start = line({ stock: { clay: 100 } }, {});
    const pile = (id: number, hex: Axial): w.Building => ({ id, kind: 'stockpile', hex, stock: id === 20 ? { peat: 60 } : {}, recipe: null, workedMs: 0, heat: 0 });
    const state = { ...start, nextId: 30, buildings: [...start.buildings, pile(20, at(3, -3)), pile(21, at(3, 3))], rocky: { ...start.rocky, pack: { block: 20, brick: 20 } } };
    const seed = SEEDS.find((s) => !w.landOf(s).findAt(at(3)) && w.trackWay({ ...state, seed: s }, [at(3, -3), at(3), at(3, 3)])?.hexes.length === 5);
    expect(seed).toBeDefined();
    return { ...state, seed: seed! };
  };

  test('a track passes under another for 6 bricks, and mites keep their speed', () => {
    const state = crossed();
    const { from, to, way } = w.lineThrough(state, 'track', [at(3, -3), at(3), at(3, 3)]);
    expect(way!.under).toEqual([at(3)]);
    expect(refusal(state, { type: 'track', from, to, hexes: way!.hexes })).toContain('no way');
    const laid = until(given(state, { type: 'track', from, to, ...way! }), idle);
    expect(laid.rocky.pack).toEqual({ block: 16, brick: 10 }) // 4 tiles above, 4 bricks for the hoppers
    expect([w.trackAt(laid, at(3))!.id, w.tunnelAt(laid, at(3))!.id]).toEqual([5, laid.tracks[1]!.id]);
    const second = { ...laid, tracks: [laid.tracks[0]!, { ...w.putMites(laid.tracks[1]!, 2), paste: 5 }] };
    expect(stockOf(run(second, 60_000), 21).peat).toBeGreaterThan(20);
    // Turned round it lies where it did, and all of it comes back.
    const turned = given(laid, { type: 'reverse', track: laid.tracks[1]!.id });
    expect(turned.tracks[1]!.under).toEqual([at(3)]);
  });

  test('a tile holds one tunnel, and buildings can stand on it', () => {
    const state = crossed();
    const { from, to, way } = w.lineThrough(state, 'track', [at(3, -3), at(3), at(3, 3)]);
    const laid = until(given(state, { type: 'track', from, to, ...way! }), idle);
    const gone = until(given(laid, { type: 'lift', track: 5 }), idle);
    expect(w.siteProblem(gone, at(3), 'lab')).toBeUndefined();
    expect(w.trackWay(gone, [at(0), at(3), at(7)])?.under).not.toContainEqual(at(3));
    const built = { ...gone, buildings: [...gone.buildings, { ...gone.buildings[0]!, id: 50, hex: at(3) }] };
    // The tile is taken above and below.
    expect(w.trackWay(built, [at(0), at(3), at(7)])).toBeUndefined();
  });

});

describe('machines that need a worker', () => {
  /** A Kiln or a Loom as Rocky builds it, in the middle. */
  const made = (kind: w.BuildingKind, pack: w.Goods, stock: w.Goods = {}, crew: Partial<w.Crew> = {}): w.State =>
    holding(pack, { nextId: 2, discoveries: ['kiln', 'mites'], buildings: [{ id: 1, kind, hex: HOME, facing: 0, stock, recipe: w.recipesAt(1, kind, HOME)[0]!.id, workedMs: 0, heat: 0, crew: { mites: 0, ...w.EMPTY_LARDER, ...crew } }] });
  const first = (state: w.State) => state.buildings[0]!;

  test('a Kiln covers two free tiles, and is found on both', () => {
    const state = given(holding({ block: 20, cord: 10 }, { discoveries: ['kiln'] }), { type: 'build', kind: 'kiln', hex: HOME, facing: 1 });
    const second = { q: 1, r: -1 };
    expect(w.siteProblem(state, second, 'lab')).toBe('This tile is taken');
    const done = until(state, idle);
    expect([w.buildingAt(done, HOME)?.kind, w.buildingAt(done, second)?.kind]).toEqual(['kiln', 'kiln']);
    expect(w.siteProblem(done, { q: 0, r: 1 }, 'kiln', 2)).toBe('This tile is taken');
    expect(w.siteProblem(done, { q: 0, r: 1 }, 'kiln', 3)).toBeUndefined();
  });

  test('without a worker it stands still, and says so', () => {
    const end = run(made('kiln', {}, { clay: 20, peat: 10 }), 60_000);
    expect([first(end).stock, w.statusOf(first(end))]).toEqual([{ clay: 20, peat: 10 }, 'needs-worker']);
  });

  test('Rocky works it at full speed, stays until the batch is done, and brings what it needs', () => {
    const state = given(made('kiln', { clay: 10, peat: 10 }), { type: 'work', building: 1, count: 3 });
    expect(w.forecast(state)).toEqual({ clay: 4, peat: 7, brick: 6 });
    const end = until(state, idle, 20_000);
    expect([end.rocky.pack, first(end).stock]).toEqual([{ clay: 4, peat: 7 }, { brick: 6 }]);
    expect(end.tick * FIXED_STEP_MS).toBeLessThanOrEqual(19_000);
    expect(refusal(made('kiln', { clay: 10 }), { type: 'work', building: 1, count: 3 })).toBe('Needs 3 Peat more');
    expect(refusal(made('kiln', {}, { brick: 40 }), { type: 'work', building: 1, count: 1 })).toBe('It is full');
  });

  test('a batch of sealant takes its fuel along', () => {
    const state = given(made('kiln', { resin: 20, peat: 1 }), { type: 'recipe', building: 1, recipe: 'sealant' }, { type: 'work', building: 1, count: 10 });
    expect(until(state, idle).buildings[0]!.stock).toEqual({ sealant: 10 });
  });

  test('a walk in between stops the work, and the round goes on after it', () => {
    const half = run(given(made('kiln', { clay: 2, peat: 1 }), { type: 'work', building: 1, count: 1 }), 4000);
    const away = until(given(half, { type: 'walk', hex: { q: 0, r: 1 } }), (s) => s.jobs[0]?.type !== 'walk');
    expect(w.statusOf(first(away))).toBe('needs-worker');
    expect(until(away, idle).buildings[0]!.stock).toEqual({ brick: 2 });
  });

  test('the first Worker Mites are made by Rocky alone', () => {
    const sewn = until(given(made('loom', { cord: 3, wild: 1 }), { type: 'work', building: 1, count: 1 }), idle);
    const end = until(given(sewn, { type: 'recipe', building: 1, recipe: 'harness' }, { type: 'work', building: 1, count: 1 }), idle);
    expect(w.owned(end)).toEqual({ worker: 1 });
  });

  test('work can be ordered for any recipe ahead, and the machine changes when Rocky begins', () => {
    const state = made('loom', { cord: 3, wild: 1 });
    expect(refusal(state, { type: 'work', building: 1, recipe: 'harness', count: 1 })).toBe('Needs 1 Fiber Saddlebag more');
    const planned = given(state, { type: 'work', building: 1, recipe: 'sew', count: 1 }, { type: 'work', building: 1, recipe: 'harness', count: 1 });
    expect([first(planned).recipe, w.forecast(planned)]).toEqual(['sew', { worker: 1 }]);
    const end = until(planned, idle);
    expect([first(end).recipe, w.owned(end)]).toEqual(['harness', { worker: 1 }]);
    expect(refusal(state, { type: 'work', building: 1, recipe: 'harness-tamed', count: 1 })).toContain('Fluid Trenching');
    expect(refusal(state, { type: 'work', building: 1, recipe: 'brick', count: 1 })).toBe('Rocky cannot work here');
  });

  test('one mite gives half speed, two give all of it, and food counts as on a track', () => {
    const bricks = (crew: Partial<w.Crew>) => first(run(made('kiln', {}, { clay: 20, peat: 10 }, crew), 60_000)).stock.brick;
    expect([bricks({ mites: 2, paste: 20 }), bricks({ mites: 1, paste: 20 }), bricks({ mites: 2, food: 20 }), bricks({ mites: 2 })]).toEqual([20, 10, 10, 4]);
  });

  test('mites and food come to it and back', () => {
    const state = made('kiln', { worker: 3, peat: 10 });
    expect(refusal(state, { type: 'staff', building: 1, amount: 3 })).toBe('It has 2 places for mites');
    const busy = until(given(state, { type: 'staff', building: 1, amount: 2 }, { type: 'serve', building: 1, good: 'peat', amount: 5 }), idle);
    expect([first(busy).crew, busy.rocky.pack]).toEqual([{ mites: 2, ...w.EMPTY_LARDER, food: 5 }, { worker: 1, peat: 5 }]);
    expect(busy.badges).toContain('crew');
    expect(refusal(busy, { type: 'dismiss', building: 1, amount: 3 })).toContain('not so many');
    expect(until(given(busy, { type: 'dismiss', building: 1, amount: 1 }), idle).rocky.pack.worker).toBe(2);
    expect(until(given(busy, { type: 'remove', building: 1 }), idle).rocky.pack).toEqual(busy.rocky.pack);
    expect(until(given(busy, { type: 'remove', building: 1 }), idle).heaps).toMatchObject([{ goods: { worker: 2, peat: 5 } }]);
  });

  test('a track brings food for the crew once the machine has all it needs', () => {
    const state = made('kiln', {}, {}, { mites: 2 });
    const [near, far] = [{ q: -1, r: 0 }, { q: -4, r: 0 }];
    const pile: w.Building = { id: 7, kind: 'stockpile', hex: far, stock: { peat: 60 }, recipe: null, workedMs: 0, heat: 0 };
    const way = [{ q: -3, r: 0 }, { q: -2, r: 0 }, near];
    const end = (building: number) => ({ building, waitMs: 0, served: 0 });
    const track = w.putMites({ id: 8, hexes: way, under: [], from: end(7), to: end(1), out: [], back: [], ...w.EMPTY_LARDER }, 3);
    const fed = run({ ...state, buildings: [...state.buildings, pile], tracks: [track] }, 200_000);
    expect([first(fed).stock.peat, first(fed).crew!.food]).toEqual([10, w.LARDER]);
  });

  describe('Stockpiles that touch it', () => {
    const pile = (id: number, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind: 'stockpile', hex, stock, recipe: null, workedMs: 0, heat: 0 });
    // The machine lies on (0, 0) and (1, 0).
    const [west, northwest, north, east, northeast] = [{ q: -1, r: 0 }, { q: -1, r: 1 }, { q: 1, r: -1 }, { q: 2, r: 0 }, { q: 2, r: -1 }];
    const beside = (state: w.State, ...piles: w.Building[]): w.State => ({ ...state, nextId: 20, buildings: [...state.buildings, ...piles] });
    const stocks = (state: w.State) => state.buildings.slice(1).map((b) => b.stock);

    test('they supply it with one good each and take what it makes, through its crew', () => {
      const state = beside(made('kiln', {}, {}, { mites: 2, paste: 20 }), pile(2, west, { clay: 50 }), pile(3, northwest, { peat: 60 }), pile(4, east));
      const end = run(state, 60_000);
      expect(stocks(end)[2]).toEqual({ brick: 20 });
      expect(stocks(end)[0]).toEqual({ clay: 50 - 20 - (first(end).stock.clay ?? 0) });
      expect(first(end).crew!.food).toBe(w.LARDER);
      expect(w.joinsOf(end, first(end)).map(({ way, good }) => [way, good])).toEqual([['in', 'clay'], ['in', 'peat'], ['out', 'brick']]);
    });

    test('nothing moves without a worker', () => {
      const state = beside(made('kiln', {}, { brick: 4 }), pile(2, west, { clay: 40 }), pile(3, east));
      expect(run(state, 10_000).buildings).toEqual(state.buildings);
    });

    test('Rocky brings only what they lack, and leaves the bricks in them', () => {
      const state = beside(made('kiln', { peat: 10 }), pile(2, west, { clay: 20 }), pile(3, east));
      const begun = given(state, { type: 'work', building: 1, count: 10 });
      expect(begun.jobs).toMatchObject([{ goods: { peat: 10 }, beside: { clay: 20 } }]);
      expect(w.forecast(begun)).toEqual({ brick: 20 });
      expect(refusal(begun, { type: 'work', building: 1, count: 1 })).toContain('Needs');
      const end = until(begun, idle);
      expect([first(end).stock, ...stocks(end), end.rocky.pack]).toEqual([{}, {}, { brick: 20 }, {}]);
    });

    test('one that holds the good comes first, then an empty one that touches only the exit', () => {
      const crew = { mites: 2, paste: 20 };
      const load = { clay: 2, peat: 1 };
      const [held, free] = [beside(made('kiln', {}, load, crew), pile(2, east), pile(3, northeast, { brick: 5 })), beside(made('kiln', {}, load, crew), pile(2, north), pile(3, east))];
      expect(stocks(run(held, 7000))).toEqual([{}, { brick: 7 }]);
      expect(stocks(run(free, 7000))).toEqual([{}, { brick: 2 }]);
    });

    test('a full machine goes on once a Stockpile has room, and other goods stay out', () => {
      const state = beside(made('kiln', {}, { brick: w.MACHINE_ROOM, clay: 20, peat: 10 }, { mites: 2, paste: 20 }), pile(2, east, { basalt: 3 }));
      expect(w.statusOf(first(run(state, 1000)))).toBe('full');
      expect(w.joinsOf(state, first(state))).toMatchObject([{ way: 'out', good: null }]);
      const end = run(beside(state, pile(3, northeast)), 7000);
      expect(stocks(end)).toEqual([{ basalt: 3 }, { brick: w.MACHINE_ROOM + 2 }]);
    });

    test('what the old recipe left goes back to the Stockpile that holds it', () => {
      const state = beside(made('kiln', {}, { clay: 6 }, { mites: 1 }), pile(2, west, { clay: 10 }));
      const changed = run(given(state, { type: 'recipe', building: 1, recipe: 'sealant' }), 100);
      expect([first(changed).stock, stocks(changed)]).toEqual([{}, [{ clay: 16 }]]);
    });

    test('a saddlebag for a later order of Rocky stays in the Loom', () => {
      const state = beside(made('loom', { cord: 3, wild: 1 }), pile(2, east));
      const end = until(given(state, { type: 'work', building: 1, recipe: 'sew', count: 1 }, { type: 'work', building: 1, recipe: 'harness', count: 1 }), idle);
      expect(stocks(end)).toEqual([{ worker: 1 }]);
    });
  });

  test('a new machine waits for a recipe if it has a choice', () => {
    const state = until(given(holding({ block: 20, cord: 10, peat: 1, clay: 2 }, { discoveries: ['kiln', 'mites'] }), { type: 'build', kind: 'kiln', hex: HOME }), idle);
    expect([first(state).recipe, w.statusOf(first(state))]).toEqual([null, 'needs-recipe']);
    for (const type of ['fill', 'work'] as const) expect(refusal(state, { type, building: first(state).id, count: 1 })).toBe('Choose what it makes first');
    const ordered = until(given(state, { type: 'work', building: first(state).id, recipe: 'brick', count: 1 }), idle);
    expect(first(ordered)).toMatchObject({ recipe: 'brick', stock: { brick: 2 } });
    const vat = until(given(holding({ brick: 10, sealant: 4 }, { discoveries: ['kiln', 'mites', 'fluids'] }), { type: 'build', kind: 'vat', hex: HOME }), idle);
    expect(first(vat).recipe).toBe('paste');
  });

  test('a Grinder makes grit or blocks, and one in a saved game keeps its grit', () => {
    const grinder = { ...built('grinder', {}, { basalt: 2, quartz: 1 }) };
    expect(w.load(JSON.stringify(grinder))!.buildings[0]!.recipe).toBe('grind');
    const blocks = given(grinder, { type: 'recipe', building: 1, recipe: 'cut-block' });
    expect(run(blocks, 6000).buildings[0]!.stock).toEqual({ quartz: 1, block: 4 });
    expect(first(until(given(holding({ block: 10, cord: 2 }, { discoveries: ['kiln'] }), { type: 'build', kind: 'grinder', hex: HOME }), idle)).recipe).toBeNull();
  });

  test('tracks end at the end where goods go in and begin where they come out', () => {
    const state = made('kiln', { block: 40, brick: 8 });
    const pile: w.Building = { id: 7, kind: 'stockpile', hex: { q: 0, r: -4 }, stock: {}, recipe: null, workedMs: 0, heat: 0 };
    const both = { ...state, seed: SEEDS.find((seed) => w.lineThrough({ ...state, seed, buildings: [...state.buildings, pile] }, 'track', [pile.hex, HOME]).way)!, buildings: [...state.buildings, pile] };
    const into = w.lineThrough(both, 'track', [pile.hex, { q: 1, r: 0 }]);
    const out = w.lineThrough(both, 'track', [HOME, pile.hex]);
    expect([into.to, out.from]).toEqual([HOME, { q: 1, r: 0 }]);
    const laid = until(given(both, { type: 'track', from: into.from, to: into.to, ...into.way! }), idle);
    expect(refusal(laid, { type: 'reverse', track: laid.tracks[0]!.id })).toContain('only go in');
    expect(given(laid, { type: 'turn', building: 1 }).tracks[0]!.to.building).toBe(w.NOWHERE);
  });

  test('it turns round the end where goods go in, and keeps the tracks there', () => {
    const state = made('kiln', { block: 40, brick: 8 });
    expect(first(given(state, { type: 'turn', building: 1, facing: 2 }))).toMatchObject({ hex: HOME, facing: 2 });
    const taken = { ...state, buildings: [...state.buildings, { ...first(state), id: 2, kind: 'lab' as const, hex: { q: 0, r: -1 }, recipe: null }] };
    expect(refusal(taken, { type: 'turn', building: 1, facing: 2 })).toBe('This tile is taken');
    const end = (building: number) => ({ building, waitMs: 0, served: 0 });
    const track = (from: number, to: number): w.Track => ({ id: 8, hexes: [{ q: -1, r: 0 }], under: [], from: end(from), to: end(to), out: [], back: [], ...w.EMPTY_LARDER });
    expect(refusal({ ...state, tracks: [track(7, 1)] }, { type: 'turn', building: 1, facing: 3 })).toBe('This tile is taken');
    expect(refusal({ ...state, tracks: [track(7, 1)] }, { type: 'turn', building: 1, facing: 2 })).toBeUndefined();
    const out = { ...track(1, w.NOWHERE), hexes: [{ q: 2, r: 0 }] };
    expect(given({ ...state, tracks: [out] }, { type: 'turn', building: 1, facing: 2 }).tracks[0]!.from.building).toBe(w.NOWHERE);
    expect(refusal(built('lab'), { type: 'turn', building: 1, facing: 2 })).toBe('It has no direction');
  });

  test('it can be turned end for end', () => {
    const turned = given(made('kiln', {}), { type: 'turn', building: 1 });
    expect(first(turned)).toMatchObject({ hex: { q: 1, r: 0 }, facing: 3 });
    expect(w.tilesOf(first(turned))).toEqual([{ q: 1, r: 0 }, HOME]);
  });
});

describe('a route by hand', () => {
  const at = (q: number, r = 0): Axial => ({ q, r });
  const pile = (id: number, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind: 'stockpile', hex, stock, recipe: null, workedMs: 0, heat: 0 });
  const seed = Array.from({ length: 3000 }, (_, i) => i).find((s) => w.LAND.filter((h) => h.r <= 0 && h.r >= -2 && h.q >= -3 && h.q <= 3 && distance(h, HOME) <= 3).every((h) => !w.landOf(s).findAt(h) && w.canWalk(w.landOf(s), h)));
  const piles = (pack: w.Goods = {}): w.State => ({ ...holding(pack, { nextId: 20, discoveries: ['kiln', 'mites', 'fluids'] }), seed: seed!, buildings: [pile(1, at(-3), { clay: 200 }), pile(2, at(3))] });
  const laid = (pack: w.Goods = {}, more: Partial<w.Track> = {}): w.State => {
    const end = (building: number) => ({ building, waitMs: 0, served: 0 });
    return { ...piles(pack), tracks: [{ id: 9, hexes: [-2, -1, 0, 1, 2].map((q) => at(q)), under: [], from: end(1), to: end(2), out: [], back: [], ...w.EMPTY_LARDER, ...more }] };
  };
  const line = (state: w.State) => state.tracks[0]!;

  test('tiles that were laid side by side stay as they are', () => {
    const hand = [at(-3), at(-2, -1), at(-1, -2), at(0, -2), at(1, -2), at(2, -2), at(3, -2)];
    const state = piles();
    expect(w.trackWay(state, hand)).toEqual({ hexes: hand.slice(1, -1), under: [] });
    const rest = w.trackWay(state, [...hand, at(3)])!;
    expect(rest.hexes.slice(0, 6)).toEqual(hand.slice(1, 7));
    expect(w.isLine(at(-3), rest.hexes, at(3), rest.under)).toBe(true);
    const back = w.trackWay(state, [at(3), ...[...hand].reverse()])!;
    expect(back.hexes).toEqual([...rest.hexes].reverse());
  });

  test('a tile of a finished track can be pulled elsewhere', () => {
    const state = laid();
    const bent = w.bendWay(state, 9, line(state), 2, at(0, -1))!;
    expect(bent.hexes).toContainEqual(at(0, -1));
    expect(w.isLine(at(-3), bent.hexes, at(3), bent.under)).toBe(true);
    expect(w.bendWay(state, 9, line(state), 2, at(3))).toBeUndefined();
    const again = w.bendWay(state, 9, bent, bent.hexes.findIndex((h) => hexKey(h) === hexKey(at(0, -1))), at(0, -2))!;
    expect(again.hexes).toContainEqual(at(0, -2));
  });

  test('Rocky lays only what is new, and mites go on meanwhile', () => {
    const before = laid({ block: 10 });
    const mites = { ...before, tracks: [w.putMites({ ...line(before), food: 20 }, 2)] };
    const bent = w.bendWay(mites, 9, line(mites), 2, at(0, -2))!;
    const more = w.newTiles(line(mites), bent).length;
    expect(more).toBeGreaterThan(0);
    const ordered = given(mites, { type: 'reroute', line: 9, ...bent });
    expect(w.forecast(ordered).block).toBe(10 - more);
    expect(refusal(ordered, { type: 'reroute', line: 9, ...bent })).toContain('still has work');
    expect(refusal(ordered, { type: 'lift', track: 9 })).toContain('still has work');
    expect(w.siteProblem(ordered, at(0, -2), 'stockpile')).toBe('This tile is taken');
    expect(line(run(ordered, 1000)).hexes).toEqual(line(mites).hexes);
    const end = until(ordered, idle);
    expect([line(end).hexes, w.mitesOn(line(end)), end.rocky.pack]).toEqual([bent.hexes, 2, { block: 10 - more }]);
    expect(run(end, 60_000).buildings[1]!.stock.clay).toBeGreaterThan(0);
    // Tiles that were given up are lost, so the old way is paid again.
    const straight = until(given(end, { type: 'reroute', line: 9, hexes: line(mites).hexes, under: [] }), idle);
    expect(straight.rocky.pack.block ?? 0).toBe(10 - more - w.newTiles(bent, line(mites)).length);
  });

  test('another way is refused without the goods, or if it is the same', () => {
    const state = laid();
    const bent = w.bendWay(state, 9, line(state), 2, at(0, -2))!;
    expect(refusal({ ...state }, { type: 'reroute', line: 9, ...bent })).toContain('Basalt Block');
    expect(refusal(state, { type: 'reroute', line: 9, hexes: line(state).hexes, under: [] })).toBe('It lies like this already');
    expect(refusal(state, { type: 'reroute', line: 9, hexes: [at(-2), at(2)], under: [] })).toContain('no way');
  });

  test('an aqueduct gets another way too', () => {
    const state = { ...piles({ brick: 20 }), aqueducts: [{ id: 9, from: 1, to: 2, hexes: line(laid()).hexes, under: [] }] };
    const bent = w.bendWay(state, 9, state.aqueducts[0]!, 2, at(0, -2))!;
    expect(until(given(state, { type: 'reroute', line: 9, ...bent }), idle).aqueducts[0]!.hexes).toEqual(bent.hexes);
  });
});

describe('a Rig or a Harvester needs a worker', () => {
  const shore = w.LAND.find((h) => w.recipesAt(1, 'rig', h).some((r) => r.id === 'dig-clay'))!;
  const grove = w.LAND.find((h) => w.recipesAt(1, 'rig', h).some((r) => r.id === 'dig-peat'))!;
  const rig = (hex: Axial, stock: w.Goods, crew: Partial<w.Crew> = {}): w.Building =>
    ({ id: 1, kind: 'rig', hex, stock, recipe: w.recipesAt(1, 'rig', hex)[0]!.id, workedMs: 0, heat: 0, crew: { mites: 0, ...w.EMPTY_LARDER, ...crew } });
  const beside = (hex: Axial) => neighbors(hex).find((h) => w.isOnLand(h) && w.canWalk(w.landOf(1), h))!;
  const pile = (hex: Axial, stock: w.Goods = {}): w.Building => ({ id: 2, kind: 'stockpile', hex, stock, recipe: null, workedMs: 0, heat: 0 });
  const land = (pack: w.Goods, ...buildings: w.Building[]) => holding(pack, { nextId: 20, discoveries: ['kiln', 'mites'], buildings });

  test('it stands still alone, one mite gives full speed, and Rocky works a batch', () => {
    const state = land({ worker: 2, paste: 5, peat: 2 }, rig(shore, { peat: 5 }));
    expect(run(state, 9000).buildings).toEqual(state.buildings);
    expect(refusal(state, { type: 'staff', building: 1, amount: 2 })).toBe('It has one place for a mite');
    expect(run(land({}, rig(shore, { peat: 5 }, { mites: 1, paste: 5 })), 30_000).buildings[0]!.stock.clay).toBe(10);
    expect(until(given(state, { type: 'work', building: 1, count: 5 }), idle).buildings[0]!.stock.clay).toBe(5);
  });

  test('one that digs Peat feeds its own crew, and a Stockpile beside it takes the rest', () => {
    const end = run(land({}, rig(grove, {}, { mites: 1 }), pile(beside(grove))), 120_000);
    expect(end.buildings[0]!.crew).toMatchObject({ mites: 1, isOnPaste: false });
    expect(end.buildings[1]!.stock.peat).toBeGreaterThan(15);
    expect(w.joinsOf(end, end.buildings[0]!)).toMatchObject([{ way: 'out', good: 'peat' }]);
  });

  test('a Stockpile of Peat beside a clay Rig gives it fuel and food', () => {
    const end = run(land({}, rig(shore, {}, { mites: 1 }), pile(beside(shore), { peat: 60 })), 60_000);
    expect(end.buildings[0]!.stock.clay).toBe(10);
    expect(w.joinsOf(end, end.buildings[0]!)).toMatchObject([{ way: 'in', good: 'peat' }]);
  });

});

test('50 stored bricks are a goal', () => {
  const state = { ...built('stockpile', {}, { brick: 50 }), discoveries: ['kiln', 'mites'] as const };
  expect(run(state, 100).badges).toEqual(['store']);
  expect(run({ ...state, buildings: [{ ...state.buildings[0]!, stock: { brick: 49 } }] }, 100).badges).toEqual([]);
});

/** Each step goes on where the one before ended, so none is played twice. */
function once<T>(playing: (seed: number) => T): (seed: number) => T {
  const played = new Map<number, T>();
  return (seed) => {
    if (!played.has(seed)) played.set(seed, playing(seed));
    return played.get(seed)!;
  };
}

/** Makes so many by hand, and then stops. */
function crafted(state: w.State, recipe: string, count: number): w.State {
  const begun = given(state, craft(recipe));
  const end = until(begun, (s) => idle(s) || s.jobs[0]!.done >= count);
  return idle(end) ? end : given(end, { type: 'cancel', job: end.jobs[0]!.id });
}

/** All orders of the first step, one after the other, as a player who never stops to think would give them. */
const play = once((seed: number) => {
  const marks: Record<string, number> = {};
  let state = given(w.newGame(seed), gather('basalt', seed), craft('block'));
  const go = (...orders: w.Order[]) => (state = until(given(state, ...orders), idle));
  const make = (recipe: string, count: number) => (state = crafted(state, recipe, count));
  go({ type: 'build', kind: 'lab', hex: bare(state) }, gather('peat', seed), { type: 'research', discovery: 'kiln' }, { type: 'deliver' });
  state = until(state, (s) => s.discoveries.includes('kiln'));
  marks.discovered = state.tick * FIXED_STEP_MS;
  go(gather('basalt', seed));
  make('block', 10);
  make('cord', 5);
  go({ type: 'build', kind: 'kiln', ...siteNear(state, 'kiln', HOME) }, gather('clay', seed), gather('peat', seed), gather('peat', seed));
  go({ type: 'work', building: state.buildings.at(-1)!.id, recipe: 'brick', count: 10 });
  make('cord', 10);
  const { price } = w.discoveryDef('mites');
  state = until(state, (s) => w.goodsIn(w.lacks(w.forecast(s), price)).length === 0);
  marks.priced = state.tick * FIXED_STEP_MS;
  return { state, marks };
});

test('the first step can be played through on every seed, and has the planned length', () => {
  const all = SEEDS.slice(0, 40).map((seed) => play(seed).marks);
  if (process.env['OUT1']) writeFileSync(process.env['OUT1'], JSON.stringify(all));
  for (const { discovered, priced } of all) {
    expect(discovered! / 60_000).toBeGreaterThan(2.5);
    expect(discovered! / 60_000).toBeLessThan(4.5);
    expect(priced! / 60_000).toBeLessThan(10);
  }
}, 20_000);

/** The second step: from the price of Mite Husbandry to the first track that brings Clay to the Kiln. */
const playMites = once((seed: number) => {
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
  const byHand = (recipe: string, count: number) => (state = crafted(state, recipe, count));
  const site = (kind: w.BuildingKind, place?: w.Place) => siteNear(state, kind, of('kiln').hex, place);
  const bricks = (n: number) => {
    while ((w.owned(state).brick ?? 0) < n) {
      fetch('clay', 20);
      fetch('peat', 10);
      go({ type: 'work', building: of('kiln').id, count: Math.min(10, Math.floor(((w.owned(state).clay ?? 0) + (of('kiln').stock.clay ?? 0)) / 2)) });
    }
  };
  go({ type: 'research', discovery: 'mites' }, { type: 'deliver' });
  go({ type: 'discard', good: 'basalt' });
  bricks(6);
  fetch('peat', 18);
  byHand('cord', 9);
  state = until(state, (s) => s.discoveries.includes('mites'));
  go({ type: 'build', kind: 'harvester', ...site('harvester', 'burrow') });
  go({ type: 'work', building: of('harvester').id, recipe: 'catch', count: 2 });
  go({ type: 'take', building: of('harvester').id, good: 'wild' });
  bricks(10);
  go({ type: 'build', kind: 'loom', ...site('loom') });
  fetch('peat', 16);
  byHand('cord', 8);
  go(dig('quartz'));
  byHand('grit', 4);
  go({ type: 'discard', good: 'quartz' });
  bricks(8);
  go({ type: 'build', kind: 'rig', ...site('rig', 'shore') });
  bricks(4);
  go({ type: 'discard', good: 'clay' }, dig('basalt'), craft('block'));
  fetch('peat', 10);
  go({ type: 'fill', building: of('rig').id });
  fetch('peat', 12);
  byHand('cord', 6);
  go({ type: 'work', building: of('loom').id, recipe: 'sew', count: 2 });
  const { from, to, way } = w.lineThrough(state, 'track', [of('rig').hex, of('kiln').hex]);
  go({ type: 'track', from, to, ...way! });
  go({ type: 'recipe', building: of('loom').id, recipe: 'harness' }, { type: 'work', building: of('loom').id, count: 2 });
  go({ type: 'assign', track: state.tracks[0]!.id, amount: 1 }, { type: 'staff', building: of('rig').id, amount: 1 });
  fetch('peat', 5);
  go({ type: 'serve', building: of('rig').id, good: 'peat', amount: 5 });
  state = until(state, (s) => s.badges.includes('clay'));
  return { state, minutes: ((state.tick - begun) * FIXED_STEP_MS) / 60_000, tiles: way!.hexes.length };
});

test('the second step can be played through on every seed', () => {
  const all = SEEDS.slice(0, 20).map(playMites);
  for (const { minutes } of all) expect(minutes).toBeLessThan(20);
  if (process.env['OUT']) writeFileSync(process.env['OUT'], JSON.stringify(all));
});

describe('brine, paste and breeding', () => {
  const shore = w.LAND.filter((h) => w.recipesAt(1, 'wheel', h).length > 0);
  const building = (id: number, kind: w.BuildingKind, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind, hex, stock, recipe: w.recipesAt(1, kind, hex)[0]?.id ?? null, workedMs: 0, heat: 0 });
  const land = (pack: w.Goods, buildings: w.Building[]) => holding(pack, { nextId: 20, discoveries: ['kiln', 'mites', 'fluids'], buildings });
  const far = w.LAND.find((h) => distance(h, shore[0]!) === 4 && !w.siteProblem(w.newGame(1), h, 'lab') && w.trackWay(w.newGame(1), [shore[0]!, h]) !== undefined)!;
  const wheelAndVat = (pack: w.Goods = {}) => land(pack, [building(1, 'wheel', shore[0]!), building(2, 'vat', far, { peat: 10 })]);
  const lay = (state: w.State, from = shore[0]!, to = far) => ({ type: 'aqueduct' as const, from, to, ...w.trackWay(state, [from, to])! });

  test('a Scoop-Wheel stands on the shore, and nobody carries its brine', () => {
    expect(w.siteProblem(w.newGame(1), HOME, 'wheel')).toBe('The Brine Scoop-Wheel stands on the shore of the brine pool');
    const state = run(wheelAndVat(), 30_500);
    expect([stockOf(state, 1).brine, stockOf(state, 2).paste]).toEqual([10, undefined]);
    expect(refusal(state, { type: 'take', building: 1, good: 'brine' })).toContain('needs an aqueduct');
    expect(w.cargoBetween(state, shore[0]!, far)).toEqual([]);
  });

  test('an aqueduct brings it to the Vat for a brick each tile, whichever end was clicked first', () => {
    const start = wheelAndVat({ brick: 20 });
    const wrong = lay(start, far, shore[0]!);
    const laid = until(given(start, wrong), idle);
    expect(laid.aqueducts).toMatchObject([{ from: 1, to: 2, hexes: [...wrong.hexes].reverse() }]);
    expect(laid.rocky.pack.brick).toBe(20 - wrong.hexes.length);
    const wet = run(laid, 60_000);
    expect(stockOf(wet, 2).paste).toBeGreaterThanOrEqual(16);
    expect(w.siteProblem(wet, wrong.hexes[0]!, 'lab')).toBe('This tile is taken');
    const back = until(given(wet, { type: 'drain', aqueduct: wet.aqueducts[0]!.id }), idle);
    expect([back.aqueducts, back.rocky.pack.brick]).toEqual([[], wet.rocky.pack.brick]);
    // The brine in the Vat does not come back.
    expect(until(given(back, { type: 'remove', building: 2 }), idle).heaps[0]?.goods.brine).toBeUndefined();
    expect(refusal(start, { type: 'aqueduct', from: HOME, to: far, hexes: [] })).toContain('from a Brine Scoop-Wheel');
  });

  test('side by side it needs no aqueduct, and two Vats share', () => {
    const [a, b] = neighbors(shore[0]!).filter((h) => w.isOnLand(h) && !w.landOf(1).findAt(h));
    const state = run(land({}, [building(1, 'wheel', shore[0]!), building(2, 'vat', a!, { peat: 10 }), building(3, 'vat', b!, { peat: 10 })]), 63_000);
    expect(Math.abs((stockOf(state, 2).paste ?? 0) - (stockOf(state, 3).paste ?? 0))).toBeLessThanOrEqual(2);
    expect((stockOf(state, 2).paste ?? 0) + (stockOf(state, 3).paste ?? 0)).toBeGreaterThanOrEqual(34);
  });

  test('paste lets mites walk at full speed, comes before Peat, and is fetched from either end', () => {
    const fed = { ...line({ stock: { clay: 200 } }, {}), discoveries: ['kiln', 'mites', 'fluids'] as const, rocky: { ...w.newGame(1).rocky, pack: { paste: 5 } } };
    const hungry = withMites(fed, 2, 5);
    const state = until(given(hungry, { type: 'feed', track: 5, good: 'paste', amount: 5 }), idle);
    expect(w.percentOf(run(state, 20_000).tracks[0]!)).toBe(100);
    expect(run(state, 20_000).badges).toContain('paste');
    expect(refusal(state, { type: 'feed', track: 5, good: 'paste', amount: 21 })).toContain('20 Nutrient Paste at most');
    const own = run(withMites(line({ kind: 'vat', recipe: 'paste', stock: { paste: 30 } }, {}), 2), 30_000);
    expect(w.percentOf(own.tracks[0]!)).toBe(100);
    expect(stockOf(own, 4).paste).toBeGreaterThan(0);
  });

  test('the Nursery makes three tamed mites of one, and the Loom takes them', () => {
    const state = run(land({}, [building(1, 'nursery', far, { wild: 2, paste: 6 })]), 31_000);
    expect([stockOf(state, 1), state.badges]).toEqual([{ tamed: 6 }, ['bred']]);
    const loom = land({}, [building(1, 'loom', far, { tamed: 1, saddlebag: 1 })]);
    const changed = given(loom, { type: 'recipe', building: 1, recipe: 'harness-tamed' });
    expect(stockOf(run(changed, 7000), 1)).toEqual({ worker: 1 });
    expect(refusal({ ...loom, discoveries: ['kiln', 'mites'] }, { type: 'recipe', building: 1, recipe: 'harness-tamed' })).toContain('Fluid Trenching');
  });

  test('discoveries come in order', () => {
    const lab = { ...built('lab', { brick: 20, sealant: 10 }), discoveries: ['kiln'] as const };
    expect(refusal(lab, { type: 'research', discovery: 'fluids' })).toBe('Needs the discovery Mite Husbandry & Extraction');
    expect(given({ ...lab, discoveries: ['kiln', 'mites'] }, { type: 'research', discovery: 'fluids' }, { type: 'deliver' }).jobs).toHaveLength(1);
  });
});

/** The third step: from the first track to tamed mites, and paste on that track. All by hand but the Clay. */
const playFluids = once((seed: number) => {
  let { state } = playMites(seed);
  const begun = state.tick;
  const go = (...orders: w.Order[]) => (state = until(given(state, ...orders), idle));
  const of = (kind: w.BuildingKind) => state.buildings.find((b) => b.kind === kind)!;
  const room = () => {
    for (const good of ['basalt', 'block', 'grit', 'cord', 'clay', 'silk', 'quartz'] as const) if (state.rocky.pack[good]) go({ type: 'discard', good });
  };
  const dig = (good: w.GoodId, n: number) => {
    for (let i = 0; (state.rocky.pack[good] ?? 0) < n; i++) {
      if (i > 5) throw new Error(`No room for ${good}: ${JSON.stringify(state.rocky.pack)}`);
      go({ type: 'gather', good, hex: [...w.LAND].sort((a, b) => distance(a, state.rocky.hex) - distance(b, state.rocky.hex))
        .find((h) => !w.buildingAt(state, h) && !w.trackAt(state, h) && !w.aqueductAt(state, h) && w.gatherable(w.landOf(seed), h).includes(good))! });
    }
  };
  const make = (recipe: 'brick' | 'sealant', n: number) => {
    const kiln = () => of('kiln');
    if (kiln().recipe !== recipe) go({ type: 'recipe', building: kiln().id, recipe });
    for (let i = 0; (w.owned(state)[recipe] ?? 0) < n; i++) {
      if (i > 20) throw new Error(`No ${recipe}: ${JSON.stringify([state.rocky, kiln()])}`);
      room();
      if (w.statusOf(kiln(), true) === 'full') go({ type: 'take', building: kiln().id, good: recipe });
      dig('peat', 10);
      if (recipe === 'sealant') dig('resin', 20);
      const count = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].find((c) => w.order(state, { type: 'work', building: kiln().id, count: c }).ok);
      if (count) go({ type: 'work', building: kiln().id, count });
    }
  };
  const site = (kind: w.BuildingKind, near: Axial) => w.LAND.filter((h) => !w.siteProblem(state, h, kind)).sort((a, b) => distance(a, near) - distance(b, near));
  make('sealant', 22);
  make('brick', 20);
  go({ type: 'research', discovery: 'fluids' }, { type: 'deliver' });
  make('brick', 40);
  state = until(state, (s) => s.discoveries.includes('fluids'));
  const wheels = site('wheel', of('kiln').hex);
  const pair = wheels.flatMap((a) => site('vat', of('kiln').hex).filter((b) => distance(a, b) > 1 && distance(a, b) <= 5).map((b) => ({ a, b, way: w.trackWay(state, [a, b]) })))
    .filter((p) => p.way && p.way.hexes.length <= 4).sort((x, y) => distance(x.b, HOME) - distance(y.b, HOME))[0]!;
  go({ type: 'build', kind: 'wheel', hex: pair.a }, { type: 'build', kind: 'vat', hex: pair.b });
  go({ type: 'aqueduct', from: pair.a, to: pair.b, ...w.trackWay(state, [pair.a, pair.b])! });
  make('brick', 10);
  go({ type: 'build', kind: 'nursery', hex: site('nursery', of('vat').hex)[0]! });
  room();
  dig('peat', 20);
  go({ type: 'fill', building: of('vat').id });
  state = until(state, (s) => (w.owned(s).paste ?? 0) >= 8);
  go({ type: 'work', building: of('harvester').id, recipe: 'catch', count: 1 });
  go({ type: 'feed', track: state.tracks[0]!.id, good: 'paste', amount: 5 }, { type: 'fill', building: of('nursery').id });
  state = until(state, (s) => s.badges.includes('bred') && s.badges.includes('paste'));
  return { state, minutes: ((state.tick - begun) * FIXED_STEP_MS) / 60_000 };
});

test('the third step can be played through on every seed', () => {
  const all = SEEDS.slice(0, 20).map(playFluids);
  for (const { minutes } of all) expect(minutes).toBeLessThan(30);
  if (process.env['OUT3']) writeFileSync(process.env['OUT3'], JSON.stringify(all));
}, 30_000);

/** The fourth step: to the second Rocky, and one building that both make. */
function playRevival(seed: number) {
  let { state } = playFluids(seed);
  const begun = state.tick;
  const go = (...orders: w.Order[]) => (state = until(given(state, ...orders), idle));
  const of = (kind: w.BuildingKind) => state.buildings.find((b) => b.kind === kind)!;
  const have = (good: w.GoodId) => w.owned(state)[good] ?? 0;
  const dig = (good: w.GoodId, n: number) => {
    for (let i = 0; (state.rocky.pack[good] ?? 0) < n; i++) {
      if (i > 5) throw new Error(`No room for ${good}: ${JSON.stringify(state.rocky.pack)}`);
      go({ type: 'gather', good, hex: [...w.LAND].sort((a, b) => distance(a, state.rocky.hex) - distance(b, state.rocky.hex))
        .find((h) => !w.buildingAt(state, h) && !w.trackAt(state, h) && !w.aqueductAt(state, h) && w.gatherable(w.landOf(seed), h).includes(good))! });
    }
  };
  const clear = (...keep: w.GoodId[]) => {
    for (const { id } of w.GOODS) if (state.rocky.pack[id] && !keep.includes(id)) go({ type: 'discard', good: id });
  };
  const make = (recipe: 'brick' | 'sealant', n: number) => {
    const kiln = () => of('kiln');
    if (kiln().recipe !== recipe) go({ type: 'recipe', building: kiln().id, recipe });
    for (let i = 0; have(recipe) < n; i++) {
      if (i > 20) throw new Error(`No ${recipe}: ${JSON.stringify([state.rocky, kiln()])}`);
      clear('brick', 'sealant', 'grit', 'paste', 'peat', recipe === 'sealant' ? 'resin' : 'clay');
      if (w.statusOf(kiln(), true) === 'full') go({ type: 'take', building: kiln().id, good: recipe });
      dig('peat', 10);
      if (recipe === 'sealant') dig('resin', 20);
      const count = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].find((c) => w.order(state, { type: 'work', building: kiln().id, count: c }).ok);
      if (count) go({ type: 'work', building: kiln().id, count });
    }
  };
  const paste = (n: number) => {
    while (have('paste') < n) {
      dig('peat', 10);
      if (w.order(state, { type: 'fill', building: of('vat').id }).ok) go({ type: 'fill', building: of('vat').id });
      const before = have('paste');
      state = until(state, (s) => (w.owned(s).paste ?? 0) > before);
    }
  };
  clear('paste', 'brick', 'sealant');
  dig('quartz', 15);
  state = crafted(state, 'grit', 15);
  make('sealant', 4);
  paste(10);
  make('brick', 25);
  go({ type: 'research', discovery: 'revival' }, { type: 'deliver' });
  const priced = state.tick;
  make('sealant', 4);
  clear('paste', 'sealant', 'brick', 'peat');
  paste(5);
  state = until(state, (s) => s.discoveries.includes('revival'));
  go({ type: 'recipe', building: of('vat').id, recipe: 'solvent' }, { type: 'fill', building: of('vat').id });
  state = until(state, (s) => !!w.owned(s).solvent);
  go({ type: 'revive' });
  return { state, minutes: ((state.tick - begun) * FIXED_STEP_MS) / 60_000, priced: ((priced - begun) * FIXED_STEP_MS) / 60_000 };
}

test('the fourth step can be played through on every seed', () => {
  const all = SEEDS.slice(0, 20).map(playRevival);
  for (const { state, minutes } of all) {
    expect(minutes).toBeLessThan(20);
    expect([state.shell, state.other?.rocky.id, state.badges.includes('freed')]).toEqual([null, 2, true]);
    // The Vat goes back to paste.
    expect(state.buildings.find((b) => b.kind === 'vat')!.recipe).toBe('paste');
  }
  if (process.env['OUT4']) writeFileSync(process.env['OUT4'], JSON.stringify(all));
}, 60_000);

describe('two Rockies', () => {
  const two = (pack: w.Goods = {}, his: w.Goods = {}, more: Partial<w.State> = {}): w.State => {
    const state = holding(pack, { shell: null, discoveries: ['kiln', 'mites', 'fluids', 'revival'], nextId: 30, ...more });
    return { ...state, other: { rocky: { ...state.rocky, id: 2, pack: his }, jobs: [] } };
  };
  const idlers = (s: w.State) => w.allJobs(s).length === 0;
  const pile = (stock: w.Goods): w.Building => ({ id: 1, kind: 'stockpile', hex: bare(w.newGame(1)), stock, recipe: null, workedMs: 0, heat: 0 });
  const sites = (state: w.State) => w.LAND.filter((h) => !w.siteProblem(state, h, 'lab')).sort((a, b) => distance(a, HOME) - distance(b, HOME));

  test('one lies in its shell on bare ground, apart from finds, where nothing can be built', () => {
    for (const seed of SEEDS) {
      const state = w.newGame(seed);
      expect(state.shell, `seed ${seed}`).not.toBeNull();
      expect(w.siteProblem({ ...state, shell: null }, state.shell!, 'lab'), `seed ${seed}`).toBeUndefined();
      expect(w.gatherable(w.landOf(seed), state.shell!)).toEqual([]);
    }
    const state = w.newGame(1);
    expect(w.siteProblem(state, state.shell!, 'lab')).toBe('This tile is taken');
    expect(refusal(state, { type: 'switch' })).toBe('There is only one Rocky yet');
    expect(refusal(state, { type: 'revive' })).toBe('Needs the discovery Carapace Revival');
    expect(refusal({ ...state, discoveries: ['kiln', 'mites', 'fluids', 'revival'] }, { type: 'revive' })).toBe('Needs 1 Revival Solvent more');
  });

  test('a Vat takes goods for one solvent, and has no such choice once it has done its work', () => {
    const vat: w.Building = { ...pile({}), kind: 'vat', recipe: 'solvent' };
    const state = { ...two({ paste: 20, sealant: 20 }, {}, { buildings: [vat] }), other: null, shell: w.newGame(1).shell };
    const filled = until(given(state, { type: 'fill', building: 1 }), idle);
    expect(filled.rocky.pack).toEqual({ paste: 15, sealant: 16 });
    const made = until(filled, (s) => w.owned(s).solvent === 1);
    const freed = until(given(made, { type: 'revive' }), idle);
    expect([freed.other!.rocky.hex, freed.buildings[0]!.recipe, freed.rocky.pack.solvent]).toEqual([state.shell, 'paste', undefined]);
    expect(refusal(freed, { type: 'recipe', building: 1, recipe: 'solvent' })).toBe('The second Rocky is free already');
    expect(w.choicesAt(freed, 'vat', vat.hex).map((r) => r.id)).toEqual(['paste']);
  });

  test('each has its own pack and orders, and both work at once', () => {
    let state = given(two(), gather('basalt'), { type: 'switch' }, gather('peat'), { type: 'switch' });
    expect([state.rocky.id, state.jobs.length, state.other!.jobs.length]).toEqual([1, 1, 1]);
    state = until(state, idlers);
    expect([state.rocky.pack, state.other!.rocky.pack]).toEqual([{ basalt: 20 }, { peat: 20 }]);
    expect(refusal(state, craft('cord'))).toBe('Needs 2 Peat in the pack');
    expect(given(state, { type: 'switch' }, craft('cord')).jobs).toHaveLength(1);
  });

  test('goods in a Stockpile are promised only once', () => {
    const state = two({}, {}, { buildings: [pile({ block: 10 })] });
    const [a, b] = sites(state);
    const first = given(state, { type: 'build', kind: 'lab', hex: a! }, { type: 'switch' });
    expect(refusal(first, { type: 'build', kind: 'stockpile', hex: b! })).toBe('Needs 5 Basalt Block more');
    expect(refusal(first, { type: 'build', kind: 'stockpile', hex: a! })).toBe('This tile is taken');
  });

  test('one without orders close by makes building twice as fast', () => {
    const start = two({ block: 10 });
    const order: w.Order = { type: 'build', kind: 'lab', hex: sites(start)[0]! };
    const time = (state: w.State) => until(state, (s) => s.buildings.length > 0).tick;
    const alone = { ...given(start, order), other: null };
    const far = given(start, order, { type: 'switch' }, gather('basalt'), { type: 'switch' });
    expect(time(far)).toBe(time(alone));
    expect(time(alone) - time(given(start, order))).toBe(w.buildingDef('lab').buildMs / 2 / FIXED_STEP_MS);
    expect(until(given(start, order), idle).badges).toContain('pair');
    expect(until(far, idlers).badges).not.toContain('pair');
  });

  test('a track waits until the other one has built where it ends', () => {
    const state = two({ block: 40, brick: 20 }, { block: 5 }, { buildings: [pile({ clay: 5 })] });
    const to = sites(state).find((h) => distance(h, bare(w.newGame(1))) === 3 && w.lineThrough(state, 'track', [bare(w.newGame(1)), h]).way)!;
    const planned = given(state, { type: 'switch' }, gather('basalt'), gather('peat'), { type: 'build', kind: 'stockpile', hex: to }, { type: 'switch' });
    const { from, way } = w.lineThrough(planned, 'track', [bare(w.newGame(1)), to]);
    expect(until(given(planned, { type: 'track', from, to, ...way! }), idlers).tracks).toHaveLength(1);
  });

  test('two machines are worked at once, but never one by both', () => {
    const grind = (id: number, hex: Axial): w.Building => ({ id, kind: 'kiln', hex, facing: 0, crew: { mites: 0, ...w.EMPTY_LARDER }, stock: { clay: 10, peat: 5 }, recipe: 'brick', workedMs: 0, heat: 0 });
    const a = siteNear(two(), 'kiln', HOME);
    const one = two({}, {}, { buildings: [{ ...grind(1, a.hex), facing: a.facing }] });
    const b = siteNear(one, 'kiln', HOME);
    const state = { ...one, buildings: [...one.buildings, { ...grind(2, b.hex), facing: b.facing }] };
    const begun = given(state, { type: 'work', building: 1, count: 5 }, { type: 'switch' });
    expect(refusal(begun, { type: 'work', building: 1, count: 1 })).toBe('The other Rocky works it');
    const both = given(begun, { type: 'work', building: 2, count: 5 });
    const done = until(both, idlers, 45_000);
    expect(done.buildings.map((m) => m.stock.brick)).toEqual([10, 10]);
  });

  test('a save with two goes on', () => {
    const state = run(given(two(), gather('basalt'), { type: 'switch' }, gather('peat')), 20_000);
    expect(run(w.load(JSON.stringify(state))!, 20_000)).toEqual(run(state, 20_000));
  });
});

describe('production starts by itself', () => {
  const machine = (kind: w.BuildingKind, recipe: string, more: Partial<w.Building> = {}): w.State => {
    const state = holding({ clay: 20, peat: 20 }, { discoveries: ['kiln', 'mites'], nextId: 30 });
    const site = siteNear(state, kind, HOME, kind === 'rig' ? 'shore' : undefined);
    const { isLong } = w.buildingDef(kind);
    return { ...state, buildings: [{ id: 1, kind, hex: site.hex, ...(isLong ? { facing: site.facing } : {}), crew: { mites: 0, ...w.EMPTY_LARDER }, stock: {}, recipe, workedMs: 0, heat: 0, ...more }] };
  };
  const filled = (state: w.State) => until(given(state, { type: 'fill', building: 1 }), (s) => (s.buildings[0]!.stock.peat ?? 0) > 0);

  test('Rocky works what it brought, and then does the next order', () => {
    const state = until(given(machine('kiln', 'brick'), { type: 'fill', building: 1 }, gather('basalt')), (s) => s.jobs[0]?.type === 'work');
    expect(state.jobs).toMatchObject([{ type: 'work', count: 10, goods: {} }, { type: 'gather' }]);
    const end = until(state, idle);
    expect([end.buildings[0]!.stock, end.rocky.pack.basalt]).toEqual([{ brick: 20 }, 20]);
  });

  test('it works only whole rounds, at most ten, and as many as there is room for', () => {
    const few = machine('kiln', 'brick');
    expect(filled({ ...few, rocky: { ...few.rocky, pack: { clay: 7, peat: 20 } } }).jobs).toMatchObject([{ type: 'work', count: 3 }]);
    expect(filled(machine('rig', 'dig-clay')).jobs).toMatchObject([{ type: 'work', count: 10 }]);
    expect(filled(machine('kiln', 'brick', { stock: { brick: 36 } })).jobs).toMatchObject([{ type: 'work', count: 2 }]);
    expect(filled(machine('kiln', 'brick', { stock: { brick: 40 } })).jobs).toEqual([]);
  });

  test('a crew does it alone, and an order to work is not doubled', () => {
    const crewed = filled(machine('kiln', 'brick', { crew: { mites: 1, ...w.EMPTY_LARDER, food: 5 } }));
    expect(crewed.jobs).toEqual([]);
    expect(until(crewed, (s) => !!s.buildings[0]!.stock.brick).buildings[0]!.stock.brick).toBe(2);
    const both = given(machine('kiln', 'brick'), { type: 'fill', building: 1 }, { type: 'work', building: 1, count: 2 });
    expect(until(both, (s) => s.jobs.length < 2).jobs).toMatchObject([{ type: 'work', count: 2 }]);
    expect(given(filled(machine('kiln', 'brick')), { type: 'cancel', job: filled(machine('kiln', 'brick')).jobs[0]!.id }).jobs).toEqual([]);
  });
});

test('a save goes on exactly as the game did', () => {
  const state = run(given(w.newGame(3), gather('basalt', 3), craft('block')), 31_700);
  const loaded = w.load(JSON.stringify(state))!;
  expect(run(loaded, 20_000)).toEqual(run(state, 20_000));
  expect([w.load('{'), w.load('{}'), w.load(JSON.stringify({ ...state, version: 11 }))]).toEqual([null, null, null]); // the land of older games was smaller
});

describe('research', () => {
  const [a, b] = w.LAND.filter((h) => !w.siteProblem(w.newGame(1), h, 'lab')).filter((h, _, all) => all.some((o) => distance(o, h) === 1)) as [Axial, Axial];
  const at = (id: number, kind: w.BuildingKind, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind, hex, stock, recipe: null, workedMs: 0, heat: 0 });
  const base = (pack: w.Goods, buildings = [at(1, 'lab', a)], more: Partial<w.State> = {}) => holding(pack, { nextId: 20, discoveries: ['kiln', 'mites'], buildings, ...more });
  const fluids: w.Order = { type: 'research', discovery: 'fluids' };
  const beside = neighbors(a).find((h) => !w.siteProblem(w.newGame(1), h, 'lab'))!;

  test('can be chosen without a Lab, and begins by itself once all goods are in', () => {
    const chosen = given(base({}, []), fluids);
    expect(chosen.research).toEqual(['fluids']);
    expect(refusal(chosen, { type: 'deliver' })).toBe('Needs a Research Lab');
    const part = until(given(base({ brick: 20 }), fluids, { type: 'deliver' }), idle);
    expect([part.studies, part.rocky.pack, w.isResearching(part)]).toEqual([{ fluids: { paid: { brick: 20 }, ms: 0 } }, {}, false]);
    expect(refusal(part, { type: 'deliver' })).toBe('Needs 10 Resin Sealant more');
    const all = until(given({ ...part, rocky: { ...part.rocky, pack: { sealant: 12 } } }, { type: 'deliver' }), idle);
    expect([all.rocky.pack, w.isResearching(all)]).toEqual([{ sealant: 2 }, true]);
    expect(until(all, (s) => s.discoveries.includes('fluids'))).toMatchObject({ research: [], studies: {} });
  });

  test('keeps what came in when the player changes to another one, and goes on with the next in the line', () => {
    const state = base({}, [at(1, 'lab', a)], { discoveries: ['kiln'], research: ['mites'], studies: { mites: { paid: { brick: 5 }, ms: 0 } } });
    expect(refusal(state, { type: 'line-up', discovery: 'mites' })).toBe('It is in the line already');
    expect(refusal(state, { type: 'line-up', discovery: 'revival' })).toBe('Needs the discovery Fluid Trenching & Breeding');
    const lined = given(state, { type: 'line-up', discovery: 'fluids' }, { type: 'line-up', discovery: 'revival' });
    expect(lined.research).toEqual(['mites', 'fluids', 'revival']);
    expect(refusal(lined, fluids)).toBe('Needs the discovery Mite Husbandry & Extraction');
    expect(given(lined, { type: 'drop', discovery: 'fluids' }).research).toEqual(['mites']);
    expect(given(lined, { type: 'drop', discovery: 'mites' })).toMatchObject({ research: [], studies: { mites: { paid: { brick: 5 } } } });
    const full = { ...lined, studies: { mites: { paid: w.discoveryDef('mites').price, ms: 59_900 } } };
    expect(run(full, 100)).toMatchObject({ discoveries: ['kiln', 'mites'], research: ['fluids', 'revival'] });
  });

  test('is twice as fast with two Labs, and stands still without one', () => {
    const paid = (...buildings: w.Building[]) => base({}, buildings, { research: ['fluids'], studies: { fluids: { paid: w.discoveryDef('fluids').price, ms: 0 } } });
    const spent = (state: w.State) => w.studyOf(run(state, 1000), 'fluids').ms;
    expect([spent(paid(at(1, 'lab', a), at(2, 'lab', b))), spent(paid(at(1, 'lab', a))), spent(paid())]).toEqual([2000, 1000, 0]);
  });

  test('takes what it lacks out of a Stockpile that touches a Lab', () => {
    const state = run(base({}, [at(1, 'lab', a), at(2, 'stockpile', beside, { brick: 50 })], { research: ['fluids'] }), 100);
    expect([w.studyOf(state, 'fluids').paid, state.buildings[1]!.stock]).toEqual([{ brick: 20 }, { brick: 30 }]);
    expect(run({ ...state, research: [] }, 1000).buildings[1]!.stock).toEqual({ brick: 30 });
  });

  test('takes goods from tracks of several Labs, and never leaves a mite waiting with the last load', () => {
    const spots = w.LAND.filter((h) => !w.siteProblem(w.newGame(1), h, 'lab'));
    const ends = spots.flatMap((lab) => spots.filter((p) => distance(p, lab) === 4).map((pile) => ({ lab, pile, way: w.trackWay(w.newGame(1), [pile, lab]) }))).find(({ way }) => way && way.under.length === 0)!;
    const track = (id: number): w.Track => ({ id, ...ends.way!, from: { building: 2, waitMs: 0, served: 0 }, to: { building: 1, waitMs: 0, served: 0 }, out: [], back: [], food: 0, paste: 20, fedMs: 0, isOnPaste: false });
    const buildings = [at(1, 'lab', ends.lab), at(2, 'stockpile', ends.pile, { brick: 200 })];
    const loaded = until(base({}, buildings, { research: ['fluids'], tracks: [w.putMites(track(3), 1)] }), (s) => !!s.tracks[0]!.out[0]?.good);
    // Only one brick is missing by the time the load arrives.
    const late = run({ ...loaded, studies: { fluids: { paid: { brick: 19 }, ms: 0 } } }, 20_000);
    expect([w.studyOf(late, 'fluids').paid, late.buildings[0]!.stock, late.tracks[0]!.out.some((m) => m.good)]).toEqual([{ brick: 20 }, { brick: loaded.tracks[0]!.out[0]!.load - 1 }, false]);
    const done = run(base({}, buildings, { research: ['fluids'], tracks: [w.putMites(track(3), 3)] }), 120_000);
    expect([w.studyOf(done, 'fluids').paid, done.buildings.map((x) => x.stock)]).toEqual([{ brick: 20 }, [{}, { brick: 180 }]]);
  });

  test('Rocky keeps what is no longer needed when it arrives', () => {
    const state = given(base({ brick: 20, sealant: 10 }), fluids, { type: 'deliver' });
    expect(until({ ...state, studies: { fluids: { paid: { brick: 15, sealant: 10 }, ms: 0 } } }, idle).rocky.pack).toEqual({ brick: 15, sealant: 10 });
    expect(until({ ...state, discoveries: ['kiln', 'mites', 'fluids'], research: [] }, idle).rocky.pack).toEqual({ brick: 20, sealant: 10 });
  });

  test('each of the two ways can be paid for without the other', () => {
    const needed = (id: w.DiscoveryId): readonly w.DiscoveryId[] => w.discoveryDef(id).needs.flatMap((n) => [n, ...needed(n)]);
    /** What can be made once some things are discovered. */
    const makeable = (found: readonly w.DiscoveryId[]) => {
      const goods = new Set<w.GoodId>(Object.values(w.FINDS).flatMap((f) => [...f.gives, ...(f.shoreGives ? [f.shoreGives] : [])]));
      const can = (r: w.Recipe) => (r.madeIn === 'hand' || !w.buildingDef(r.madeIn).after || found.includes(w.buildingDef(r.madeIn).after!)) && (!r.after || found.includes(r.after)) && w.usesOf(r).every((g) => goods.has(g));
      for (let i = 0; i < 20; i++) for (const r of w.RECIPES.filter(can)) for (const [g] of w.goodsIn(r.gives)) goods.add(g);
      return goods;
    };
    for (const { id, price, branch } of w.DISCOVERIES) {
      const before = needed(id);
      expect(w.goodsIn(price).map(([g]) => g).filter((g) => !makeable(before).has(g)), id).toEqual([]);
      if (branch) expect(before.every((n) => !w.discoveryDef(n).branch || w.discoveryDef(n).branch === branch), id).toBe(true);
      expect(before.some((n) => w.discoveryDef(n).isOptional), id).toBe(false);
    }
    expect(new Set(needed('routing'))).toEqual(new Set(['kiln', 'mites', 'fluids', 'revival', 'capping', 'glass']));
  });
});

describe('steam, glass and the two optional discoveries', () => {
  const heat = ['kiln', 'mites', 'capping', 'glass'] as const;
  const rifts = (seed: number) => w.LAND.filter((h) => w.landOf(seed).findAt(h) === 'rift');
  const make = (id: number, kind: w.BuildingKind, hex: Axial, recipe: string | null, stock: w.Goods = {}, more: Partial<w.Building> = {}): w.Building =>
    ({ id, kind, hex, stock, recipe, workedMs: 0, heat: 0, ...(w.buildingDef(kind).isLong ? { facing: 0 } : {}), ...(w.buildingDef(kind).places ? { crew: { mites: w.buildingDef(kind).places!, food: 0, paste: 20, fedMs: 0, isOnPaste: false } } : {}), ...more });
  const base = (pack: w.Goods, buildings: w.Building[], more: Partial<w.State> = {}) => holding(pack, { nextId: 50, discoveries: heat, buildings, ...more });
  const only = (state: w.State, id: number) => state.buildings.find((b) => b.id === id)!;

  test('a cap stands on the rift only, and Rocky builds it from beside, on every seed', () => {
    for (const seed of SEEDS.slice(0, 30)) {
      const state: w.State = { ...base({ brick: 12, sealant: 6 }, []), ...{ seed, shell: null } };
      const built = rifts(seed).map((hex) => w.order(state, { type: 'build', kind: 'cap', hex }));
      expect(built.length, `seed ${seed}`).toBeGreaterThan(0);
      expect(built.every((o) => o.ok), `seed ${seed}`).toBe(true);
      const done = until(given(state, { type: 'build', kind: 'cap', hex: rifts(seed)[0]! }), idle);
      expect(done.buildings, `seed ${seed}`).toMatchObject([{ kind: 'cap', recipe: 'vent' }]);
      expect(w.canWalk(w.landOf(seed), done.rocky.hex)).toBe(true);
    }
    const bareGround = bare(w.newGame(1));
    expect(w.siteProblem(w.newGame(1), bareGround, 'cap')).toContain('on the geo-rift');
    expect(w.siteProblem(w.newGame(1), rifts(1)[0]!, 'lab')).toBe('Nothing can be built here');
  });

  const cap = make(1, 'cap', rifts(1)[0]!, 'vent');
  /** A cap, a machine, and the conduit between them. */
  const joined = (kind: w.BuildingKind, recipe: string, stock: w.Goods, more: Partial<w.Building> = {}, pack: w.Goods = { brick: 20 }) => {
    const empty = base(pack, [cap]);
    for (const hex of [...w.LAND].sort((a, b) => distance(a, cap.hex) - distance(b, cap.hex))) {
      if (distance(hex, cap.hex) < 3 || w.siteProblem(empty, hex, kind)) continue;
      const state = base(pack, [cap, make(2, kind, hex, recipe, stock, more)]);
      const { from, to, way } = w.lineThrough(state, 'conduit', [cap.hex, hex]);
      if (way && way.under.length === 0) return until(given(state, { type: 'conduit', from, to, ...way }), (s) => s.aqueducts.length > 0);
    }
    throw new Error('No place');
  };

  test('steam heats a Kiln instead of Peat', () => {
    const state = joined('kiln', 'brick', { clay: 20 });
    expect(state.aqueducts).toMatchObject([{ kind: 'conduit' }]);
    expect([w.isSteamed(state, only(state, 2)), w.lineFor('steam'), w.cargoBetween(state, cap.hex, only(state, 2).hex, 'aqueduct')]).toEqual([true, 'conduit', []]);
    const end = run(state, 70_000);
    expect(only(end, 2).stock).toMatchObject({ brick: 20 });
    expect(only(end, 2).stock.clay).toBeUndefined();
    expect(end.badges).toContain('steam');
    // It burns Peat until the conduit lies there, and what is left stays in it.
    const warm = joined('kiln', 'brick', { clay: 20, peat: 3 });
    const { peat } = only(warm, 2).stock;
    expect(peat).toBeLessThan(3);
    expect(only(run(warm, 70_000), 2).stock).toMatchObject({ peat, brick: 20 });
    const sealing = run(joined('kiln', 'sealant', { resin: 20 }), 50_000);
    expect(only(sealing, 2).stock.sealant).toBe(10);
  });

  test('Rocky brings no Peat to a machine on steam, and waits for more steam', () => {
    const state = joined('kiln', 'brick', {}, { crew: { mites: 0, ...w.EMPTY_LARDER } }, { brick: 20, clay: 20 });
    const asked = given(state, { type: 'work', building: 2, count: 10 });
    expect(asked.jobs.at(-1)).toMatchObject({ goods: { clay: 20 } });
    const end = until(asked, idle);
    expect(only(end, 2).stock.brick).toBe(20);
    const filled = given(state, { type: 'fill', building: 2 });
    expect(filled.jobs.at(-1)).toMatchObject({ goods: { clay: 20 } });
    expect(only(until(filled, idle), 2).stock.brick).toBe(20);
  });

  test('a round on steam gives no Peat back when the recipe changes', () => {
    const state = until(joined('kiln', 'brick', { clay: 20 }), (s) => only(s, 2).workedMs > 0 && !!only(s, 2).isOnSteam);
    const changed = only(given(state, { type: 'recipe', building: 2, recipe: 'sealant' }), 2);
    expect(changed.stock.peat).toBeUndefined();
  });

  test('one cap is enough for four Kilns', () => {
    const { ms } = w.recipeDef('vent')!;
    expect(w.recipeDef('brick')!.ms / ms).toBe(4);
  });

  test('the furnace blows ampoules with Peat or steam, and only while somebody works it', () => {
    const hex = bare(w.newGame(1));
    const end = run(base({}, [make(2, 'furnace', hex, 'blow', { grit: 20, peat: 1 })]), 62_000);
    expect([only(end, 2).stock, end.badges]).toEqual([{ ampoule: 10 }, ['glass']]);
    expect(only(run(joined('furnace', 'blow', { grit: 20 }), 62_000), 2).stock.ampoule).toBe(10);
    expect(only(run(base({}, [make(2, 'furnace', hex, 'blow', { grit: 20, peat: 1 }, { crew: { mites: 0, ...w.EMPTY_LARDER } })]), 10_000), 2).stock.ampoule).toBeUndefined();
  });

  test('a Cistern fills ampoules with brine, and another one empties them for a Vat', () => {
    const shore = w.LAND.find((h) => w.recipesAt(1, 'wheel', h).length > 0 && neighbors(h).some((n) => !w.siteProblem(w.newGame(1), n, 'cistern')))!;
    const beside = neighbors(shore).find((n) => !w.siteProblem(w.newGame(1), n, 'cistern'))!;
    const full = run(base({}, [make(1, 'wheel', shore, 'scoop'), make(2, 'cistern', beside, 'fill-ampoule', { ampoule: 3 })]), 60_000);
    expect(only(full, 2).stock).toMatchObject({ flask: 3 });
    const [a, b] = w.LAND.flatMap((h) => neighbors(h).map((n) => [h, n] as const)).find((pair) => pair.every((h) => !w.siteProblem(w.newGame(1), h, 'vat')))!;
    const grown = run(base({}, [make(1, 'cistern', a, 'empty-ampoule', { flask: 1 }), make(2, 'vat', b, 'paste', { peat: 4 })]), 30_000);
    expect([only(grown, 1).stock, only(grown, 2).stock]).toEqual([{ ampoule: 1 }, { paste: 8 }]);
  });

  test('a Stockpile gets deeper, keeps its goods, and gives the bricks back', () => {
    const pile = make(1, 'stockpile', bare(w.newGame(1)), null, { clay: 200 });
    const state = base({ brick: 5 }, [pile], { discoveries: ['kiln', 'deep'] });
    expect(refusal({ ...state, discoveries: ['kiln'] }, { type: 'deepen', building: 1 })).toBe('Needs the discovery Deep Stockpile');
    const deep = until(given(state, { type: 'deepen', building: 1 }), idle);
    expect([deep.rocky.pack, only(deep, 1).stock, w.stockpileRoom(only(deep, 1), 'clay')]).toEqual([{}, { clay: 200 }, 200]);
    expect(refusal(deep, { type: 'deepen', building: 1 })).toBe('This cannot be made deeper');
    const empty = { ...deep, buildings: [{ ...only(deep, 1), stock: {} }] };
    expect(until(given(empty, { type: 'remove', building: 1 }), idle).rocky.pack).toEqual(empty.rocky.pack);
  });

  test('a mite with a pannier carries 5, and the pannier comes back with it', () => {
    const spots = w.LAND.filter((h) => !w.siteProblem(w.newGame(1), h, 'lab'));
    const ends = spots.flatMap((x) => spots.filter((p) => distance(p, x) === 4).map((y) => ({ x, y, way: w.trackWay(w.newGame(1), [y, x]) }))).find(({ way }) => way && way.under.length === 0)!;
    const track: w.Track = { id: 3, ...ends.way!, from: { building: 2, waitMs: 0, served: 0 }, to: { building: 1, waitMs: 0, served: 0 }, out: [], back: [], food: 0, paste: 20, fedMs: 0, isOnPaste: false };
    const state = base({ pannier: 2 }, [make(1, 'stockpile', ends.x, null), make(2, 'stockpile', ends.y, null, { brick: 200 })], { tracks: [w.putMites(track, 2)] });
    const before = w.flowOf(state.tracks[0]!);
    const dressed = until(given(state, { type: 'equip', track: 3, amount: 1 }), idle);
    expect([dressed.rocky.pack, w.panniersOn(dressed.tracks[0]!), w.flowOf(dressed.tracks[0]!) / before]).toEqual([{ pannier: 1 }, 1, 7 / 4]);
    expect(refusal(dressed, { type: 'equip', track: 3, amount: 2 })).toBe('All of its mites have one');
    const later = run(dressed, 60_000);
    expect(w.panniersOn(later.tracks[0]!)).toBe(1);
    expect([...later.tracks[0]!.out, ...until(later, (s) => s.tracks[0]!.out.some((m) => m.load === 5)).tracks[0]!.out].some((m) => m.load === 5)).toBe(true);
    const back = until(given({ ...dressed, tracks: [{ ...dressed.tracks[0]!, out: [], back: dressed.tracks[0]!.back.concat(dressed.tracks[0]!.out).map((m) => ({ ...m, good: null, load: 0 })) }] }, { type: 'recall', track: 3, amount: 2 }), idle);
    expect(back.rocky.pack).toMatchObject({ worker: 2, pannier: 2 });
  });
});

describe('the signal and the land without an edge', () => {
  const at = (q: number, r = 0): Axial => ({ q, r });
  const pile = (id: number, hex: Axial, stock: w.Goods = {}): w.Building => ({ id, kind: 'stockpile', hex, stock, recipe: null, workedMs: 0, heat: 0 });
  /** Open tiles in a row out from the start, on a seed where nothing lies in the way. */
  const seed = SEEDS.find((s) => Array.from({ length: 46 }, (_, q) => q).every((q) => !w.landOf(s).findAt(at(-q)) && !w.landOf(s).findAt(at(-q, 1))))!;
  const base = (buildings: w.Building[], more: Partial<w.State> = {}): w.State => ({ ...w.newGame(seed), nextId: 90, buildings, ...more });
  const stand = (state: w.State, hex: Axial): w.State => ({ ...state, rocky: { ...state.rocky, hex } });

  test('land further out is the same for the same seed, in whatever order it is looked at', () => {
    const tiles = Array.from({ length: 3000 }, (_, i) => at((i % 60) + 20, Math.floor(i / 60) - 25));
    const look = (hexes: readonly Axial[]) => {
      const land = w.makeLandOf(7);
      return new Map(hexes.map((h) => [hexKey(h), land.findAt(h)]));
    };
    const [one, other] = [look(tiles), look([...tiles].reverse())];
    expect([...one.values()].filter(Boolean).length).toBeGreaterThan(30);
    for (const [key, kind] of one) expect(other.get(key)).toBe(kind);
  });

  test('further groups have room around them, grow, and get rarer', () => {
    const groups = { near: [] as number[], far: [] as number[] };
    for (const s of SEEDS.slice(0, 12)) {
      const land = w.landOf(s);
      for (const [name, middle] of [['near', at(-40)], ['far', at(-200)]] as const) {
        const finds = Array.from({ length: 61 * 61 }, (_, i) => at(middle.q + (i % 61) - 30, Math.floor(i / 61) - 30)).filter((h) => distance(h, HOME) > 8 && land.findAt(h));
        const left = new Map(finds.map((h) => [hexKey(h), h]));
        while (left.size > 0) {
          const group = [[...left.values()][0]!];
          left.delete(hexKey(group[0]!));
          const kind = land.findAt(group[0]!);
          // What lies four tiles away or less belongs to the same group, and so is of one kind.
          for (const h of group) for (const [key, o] of left) if (distance(h, o) <= 4) {
            expect(land.findAt(o), `seed ${s}`).toBe(kind);
            group.push(o);
            left.delete(key);
          }
          if (kind !== 'brine') groups[name].push(group.length);
        }
      }
    }
    const mean = (all: number[]) => all.reduce((a, b) => a + b, 0) / all.length;
    expect(groups.far.length).toBeLessThan(groups.near.length * 0.8);
    expect(mean(groups.far)).toBeGreaterThan(mean(groups.near) * 1.5);
  });

  test('reaches 10 tiles from the start and from everything that is joined to it', () => {
    const signal = (...hexes: Axial[]) => (h: Axial) => w.hasSignal(base(hexes.map((hex, i) => pile(i + 1, hex))), h);
    expect([signal()(at(-10)), signal()(at(-11))]).toEqual([true, false]);
    expect([signal(at(-10))(at(-20)), signal(at(-10))(at(-21))]).toEqual([true, false]);
    // One that is too far from the others counts for nothing, until something joins it, also by a detour.
    expect(signal(at(-20))(at(-20))).toBe(false);
    expect(signal(at(-20), at(-10))(at(-30))).toBe(true);
  });

  test('a track carries it too', () => {
    const hexes = [at(-9), at(-10), at(-11), at(-12)];
    const track: w.Track = { id: 5, hexes, under: [], from: { building: 1, waitMs: 0, served: 0 }, to: { building: 2, waitMs: 0, served: 0 }, out: [], back: [], ...w.EMPTY_LARDER };
    expect(w.hasSignal(base([], { tracks: [track] }), at(-22))).toBe(true);
    expect(w.hasSignal(base([], { aqueducts: [{ id: 5, hexes, under: [], from: 1, to: 2 }] }), at(-22))).toBe(true);
  });

  test('Rocky goes five tiles beyond, slower with each, and no further', () => {
    const state = base([]);
    expect(refusal(state, { type: 'walk', hex: at(-16) })).toContain('too far from the signal');
    const times = [-10, -11, -12, -13, -14, -15].map((q) => w.stepTime(w.signalOf(state), at(q)));
    expect(times).toEqual([600, 840, 1080, 1320, 1560, 1800]);
    const before = stand(state, at(-10));
    const end = until(given(before, { type: 'walk', hex: at(-15) }), idle);
    expect(end.rocky.hex).toEqual(at(-15));
    // 6.6 seconds instead of 3, and a tick here and there.
    expect(Math.abs(end.tick * FIXED_STEP_MS - 6600)).toBeLessThanOrEqual(500);
  });

  test('nothing is built without signal, and a new building opens more land', () => {
    const state = { ...base([]), rocky: { ...w.newGame(seed).rocky, hex: at(-8), pack: { block: 10 } } };
    expect(refusal(state, { type: 'build', kind: 'stockpile', hex: at(-11) })).toContain('There is no signal here');
    const built = until(given(state, { type: 'build', kind: 'stockpile', hex: at(-10) }), idle);
    expect(refusal(built, { type: 'build', kind: 'stockpile', hex: at(-20) })).toBeUndefined();
  });

  test('a part that is cut off goes on, and Rocky walks back from there, slowly', () => {
    const machine: w.Building = { id: 2, kind: 'grinder', hex: at(-20), stock: { quartz: 10 }, recipe: 'grind', workedMs: 0, heat: 0 };
    const whole = base([pile(1, at(-10)), { ...machine, recipe: w.recipesAt(seed, 'grinder', at(-20)).find((r) => r.needs.quartz)!.id }]);
    const cut = stand({ ...whole, buildings: whole.buildings.slice(1) }, at(-20, 1));
    expect([w.hasSignal(whole, at(-20)), w.isInReach(cut, at(-20)), w.owned(cut).quartz]).toEqual([true, false, undefined]);
    expect(refusal(cut, { type: 'remove', building: 2 })).toContain('too far from the signal');
    expect(run(cut, 30_000).buildings[0]!.stock.grit).toBeGreaterThan(0);
    expect(until(given(cut, { type: 'walk', hex: HOME }), idle).rocky.hex).toEqual(HOME);
    // An order from before is left out with a word.
    const ordered = given(stand(whole, at(-12)), { type: 'walk', hex: at(-22) });
    expect(until({ ...ordered, buildings: whole.buildings.slice(1) }, idle).notice?.text).toContain('no signal there any more');
  });

  test('nobody gets away by taking the last Stockpile along', () => {
    let state: w.State = { ...base([]), rocky: { ...w.newGame(seed).rocky, pack: { block: 20 } } };
    state = until(given(state, { type: 'build', kind: 'stockpile', hex: at(-10) }, { type: 'build', kind: 'stockpile', hex: at(-9) }), idle);
    state = until(given(state, { type: 'remove', building: state.buildings[1]!.id }, { type: 'walk', hex: at(-19) }), idle);
    state = until(given(state, { type: 'build', kind: 'stockpile', hex: at(-20) }), idle);
    state = until(given(state, { type: 'remove', building: state.buildings[0]!.id }), idle);
    expect(refusal(state, { type: 'build', kind: 'stockpile', hex: at(-21) })).toContain('no signal');
  });

  test('a large base is quick enough, and a long track finds its way', () => {
    const many = Array.from({ length: 400 }, (_, i) => pile(i + 1, at(-(i % 40) * 3, Math.floor(i / 40) * 4 + 2)));
    const start = process.hrtime.bigint();
    const signal = w.makeSignal(many.map((b) => b.hex));
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    expect(signal.far).toBeGreaterThan(100);
    expect(ms).toBeLessThan(500);
    const state = base([pile(1, at(-8)), pile(2, at(-18)), pile(3, at(-28)), pile(4, at(-38))]);
    expect(w.trackWay(state, [at(-8), at(-38)])).toBeDefined();
  });

  test('a cap also goes on a rift further out', () => {
    const land = w.landOf(seed);
    const rift = Array.from({ length: 81 * 81 }, (_, i) => at((i % 81) - 40, Math.floor(i / 81) - 40)).find((h) => distance(h, HOME) > 19 && land.findAt(h) === 'rift' && neighbors(h).some((n) => !land.findAt(n)))!;
    const beside = neighbors(rift).find((n) => w.canWalk(land, n))!;
    const chain: w.Building[] = [1, 2, 3, 4, 5, 6].map((i) => pile(i, at(Math.round((rift.q * i) / 7), Math.round((rift.r * i) / 7))));
    const state = { ...base([...chain], { discoveries: ['kiln', 'mites', 'capping'] }), rocky: { ...w.newGame(seed).rocky, hex: beside, pack: { brick: 12, sealant: 6 } } };
    expect(until(given(state, { type: 'build', kind: 'cap', hex: rift }), idle).buildings.at(-1)).toMatchObject({ kind: 'cap', recipe: 'vent' });
  });
});
