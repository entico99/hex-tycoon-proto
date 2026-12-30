import { expect, test } from 'vitest';
import {
  CORE, EU_VALUES, isWired, powerGrids, reportPower, RESOURCES, sharedResources, STRUCTURES, structureById,
  structureDef, TECHS,
} from '../src/index.ts';
import type { SimState } from '../src/index.ts';
import { banked, base, link, networked, ownAll, play, reasonFor, run, settle, units } from './helpers.ts';

/** Far from the core, so that only pylons count. */
const HOME = { q: 8, r: 2 };
const near = (q: number, r: number) => ({ q: HOME.q + q, r: HOME.r + r });
const [EAST, WEST, SOUTH] = [near(1, 0), near(-1, 0), near(0, 1)];
const SECOND = 10;
const at = (s: SimState, id: number) => structureById(s, id)!;

/** A corridor on the channel that the two ends share. */
const pipe = (s: SimState, from: number, to: number, channel: 'fluids' | 'waste' | 'solids', tier = 1): SimState => {
  const linked = link(s, from, to, tier);
  return { ...linked, corridors: linked.corridors.map((c, i, all) => (i === all.length - 1 ? { ...c, channel } : c)) };
};

/** The grids that have a pylon. The one of the core is always there. */
const pylonGrids = (s: SimState) => powerGrids(s.structures).filter((g) => !g.hasCore);

test('a pylon serves the buildings within 2 hexes, and nothing beyond', () => {
  const s = base(['pylon', HOME], ['focus', near(2, 0)], ['pump', near(-2, 1)], ['pump', near(3, 0)], ['yard', EAST]);
  expect(pylonGrids(s).map((g) => g.members.map((m) => m.id))).toEqual([[2, 3]]);
  const later = run(s, 1);
  expect(at(later, 4)).toMatchObject({ status: 'off-grid', speed: 0 });
  expect(at(later, 3)).toMatchObject({ status: 'running', speed: 1000 });
  // A pump draws no water on a grid without a maker.
  const dark = run({ ...s, structures: s.structures.filter((x) => x.id !== 2) }, 10 * SECOND);
  expect(at(dark, 3)).toMatchObject({ status: 'short-power', speed: 0 });
  expect(units(dark, 3, 'water')).toBe(0);
});

test('pylons join by themselves when their rings can meet, also in a chain', () => {
  const pylons = (...qs: number[]) => base(...qs.map((q) => ['pylon', near(q, 0)] as ['pylon', typeof HOME]));
  const [a, b, c] = pylons(-3, 1, 6).structures.map(({ hex }) => ({ hex, range: 2 })) as [any, any, any];
  expect([isWired(a, b), isWired(b, c), isWired(a, a)]).toEqual([true, false, false]);
  expect(pylonGrids(pylons(-3, 1, 6)).map((g) => g.nodes.length)).toEqual([2, 1]);
  // Ids are out of order along the chain.
  expect(pylonGrids(pylons(-3, 5, 1)).map((g) => g.nodes.length)).toEqual([3]);
});

test('no hex lies in two grids, wherever pylons stand', () => {
  const s = base(['pylon', HOME], ['pylon', near(4, 0)], ['focus', near(2, 0)], ['pylon', near(-5, 0)], ['pylon', { q: 4, r: 0 }], ['pump', CORE.hex]);
  const seen = powerGrids(s.structures).flatMap((g) => g.members.map((m) => m.id));
  expect(seen).toHaveLength(2);
  expect(new Set(seen).size).toBe(seen.length);
});

test('a Crystal Focus needs no fuel, makes no waste and takes no corridors', () => {
  expect(structureDef('focus')).toMatchObject({ slots: [], recipe: { consumes: {}, produces: {} } });
  expect(structureDef('focus').ecology).toBeUndefined();
  const alone = run(base(['pylon', HOME], ['focus', EAST]), SECOND);
  expect(at(alone, 2)).toMatchObject({ status: 'spare-power', speed: 0 });
  const one = run(base(['pylon', HOME], ['focus', EAST], ['pump', WEST]), 5 * SECOND);
  expect(at(one, 2)).toMatchObject({ status: 'spare-power', speed: 500 });
  expect(units(one, 3, 'water')).toBe(10);
  const s = base(['extractor', { q: 1, r: 0 }], ['focus', CORE.hex]);
  expect(at(run(base(['focus', HOME]), 1), 1)).toMatchObject({ status: 'not-connected', speed: 0 });
  expect(reasonFor(s, { type: 'link', from: 1, to: 2 })).toBe('Crystal Focus takes nothing from here');
});

test('a shortage slows every user by the same share and breaks nothing', () => {
  const pumps = [WEST, SOUTH, near(0, -1), near(1, -1), near(-1, 1)];
  const s = run(base(['pylon', HOME], ['focus', EAST], ...pumps.map((h) => ['pump', h] as ['pump', typeof h])), 1);
  expect(at(s, 2)).toMatchObject({ status: 'running', speed: 1000 });
  for (const id of [3, 4, 5, 6, 7]) expect(at(s, id)).toMatchObject({ status: 'short-power', speed: 400 });
  expect(reportPower(pylonGrids(s)[0]!)).toEqual({ used: 2000, canMake: 2000, canUse: 5000 });
});

test('several makers share the load', () => {
  const s = run(base(['pylon', HOME], ['focus', EAST], ['focus', SOUTH], ['pump', WEST]), 1);
  expect([at(s, 2).speed, at(s, 3).speed]).toEqual([250, 250]);
  expect(at(s, 4).speed).toBe(1000);
});

// The core of the base

test('the core runs one pump and one recycler on the first land, without any pylon', () => {
  const site = { q: -1, r: 0 };
  let s = base(['pump', CORE.hex], ['recycler', site, { slag: 30 }], ['pump', { q: 2, r: 0 }]);
  s = run(pipe(s, 1, 2, 'fluids'), 5 * SECOND);
  expect(at(s, 1)).toMatchObject({ speed: 1000, status: 'running' });
  expect(at(s, 2)).toMatchObject({ speed: 1000, status: 'running' });
  expect(at(s, 3)).toMatchObject({ speed: 0, status: 'off-grid' });
  expect(reportPower(powerGrids(s.structures)[0]!)).toEqual({ used: 2000, canMake: 2000, canUse: 2000 });
});

test('the core stays where it is when the robot walks away, and a third user shares its power', () => {
  const users = [CORE.hex, { q: -1, r: 0 }, { q: -1, r: 1 }];
  const s = base(...users.map((h) => ['pump', h] as ['pump', typeof h]), ['yard', { q: 0, r: -1 }]);
  const away = run(play(s, { type: 'scout', hex: { q: 3, r: 0 } }), 3 * SECOND);
  expect(away.bots[0]!.hex).not.toEqual(CORE.hex);
  for (const id of [1, 2, 3]) expect(at(away, id)).toMatchObject({ status: 'short-power', speed: 660 });
});

test('a pylon whose ring meets that of the core joins it, one further out does not', () => {
  const grid = (q: number) => powerGrids(base(['pylon', { q, r: 0 }], ['focus', { q: q + 1, r: 0 }]).structures);
  expect(grid(3)).toHaveLength(1);
  expect(reportPower(grid(3)[0]!).canMake).toBe(4000);
  expect(grid(4)).toHaveLength(2);
});

// The discovery

test('the Power Network is found with the fifth claim, and only then Focus and pylon can be built', () => {
  const { claims } = TECHS.find((t) => t.id === 'power-network')! as { claims: number };
  let s = banked(base(['yard', { q: 0, r: -1 }, { metal: 200 }]), 5000);
  const orders = (['focus', 'pylon'] as const).map((kind) => ({ type: 'build', kind, hex: CORE.hex } as const));
  for (const [i, hex] of [{ q: 2, r: 0 }, { q: 2, r: -1 }, { q: 1, r: 1 }, { q: 0, r: 2 }, { q: -1, r: 2 }].entries()) {
    const left = claims - i;
    for (const order of orders) {
      expect(reasonFor(s, order)).toBe(`Needs Power Network: claim ${left} more ${left === 1 ? 'hex' : 'hexes'}`);
      expect(reasonFor(s, { ...order, staged: true })).toMatch(/^Needs Power Network/);
    }
    expect(s.techs).toEqual([]);
    s = settle(play(s, { type: 'claim', hex }));
  }
  expect(s.techs).toEqual(['power-network']);
  for (const order of orders) play(s, order);
  // Pump, Recycler and Wetland run from the core, so they never wait for it.
  for (const kind of ['pump', 'recycler', 'wetland'] as const) expect(structureDef(kind).tech).toBeUndefined();
});

const plant = (power = true): SimState => {
  let s = base(
    ['pylon', HOME], ['focus', EAST], ['pump', WEST],
    ['recycler', SOUTH, { slag: 30 }], ['yard', near(-1, 1)],
  );
  if (!power) s = { ...s, structures: s.structures.filter((x) => x.kind !== 'focus') };
  return pipe(pipe(s, 3, 4, 'fluids'), 4, 5, 'solids');
};

test('the recycler turns waste, water and power into scrap, ten times as fast as the basic processor', () => {
  const s = run(plant(), 11 * SECOND);
  expect(at(s, 4)).toMatchObject({ status: 'running', speed: 1000 });
  expect(units(s, 5, 'scrap')).toBeGreaterThan(2.4);
  const cleared = structureDef('recycler').recipe!.consumes.slag!;
  expect(cleared).toBe(10 * structureDef('processor').recipe!.consumes.slag!);
  // Loops never make scrap from nothing: all the waste of a Grinder gives back an eighth of what it took.
  const grinder = structureDef('smelter').recipe!;
  const perWaste = structureDef('recycler').recipe!.produces.scrap! / cleared;
  expect(perWaste * grinder.produces.slag!).toBeLessThan(grinder.consumes.scrap!);
});

test('without power the recycler stops, and its waste still clears by itself', () => {
  const s = run(plant(false), 60 * SECOND);
  expect(at(s, 4)).toMatchObject({ speed: 0 });
  expect(units(s, 4, 'slag')).toBeLessThan(30);
  expect(units(run(s, 700 * SECOND), 4, 'slag')).toBe(0);
});

test('without water the recycler says so', () => {
  const s = base(['pylon', HOME], ['focus', EAST], ['recycler', SOUTH, { slag: 30 }]);
  expect(at(run(s, 1), 3)).toMatchObject({ status: 'short-input', speed: 0 });
});

test('waste, water and power stay out of depots and yards', () => {
  expect(EU_VALUES.map((v) => v.resource)).toEqual(['scrap', 'metal']);
  expect(RESOURCES.some((r) => r.channel as string === 'power')).toBe(false);
  const s = ownAll(base(['recycler', HOME], ['pump', EAST], ['focus', WEST], ['depot', SOUTH], ['yard', near(0, -1), { scrap: 1 }]));
  for (const from of [2, 3]) {
    expect(reasonFor(s, { type: 'link', from, to: 4 })).toBe('Exploration Depot takes nothing from here');
    expect(reasonFor(s, { type: 'link', from, to: 5 })).toBe('Storage Yard takes nothing from here');
  }
  // What a recycler makes is ordinary scrap.
  expect(play(s, { type: 'link', from: 1, to: 4 }).jobs[0]).toMatchObject({ channel: 'solids' });
});

test('any two buildings share at most one channel, except at a hub, where the link says which', () => {
  for (const a of STRUCTURES) {
    for (const b of STRUCTURES) {
      if (a.id === 'hub' || b.id === 'hub') continue;
      const channels = new Set(sharedResources(a.id, b.id).map((r) => RESOURCES.find((x) => x.id === r)!.channel));
      expect(channels.size, `${a.id} to ${b.id}`).toBeLessThanOrEqual(1);
    }
  }
});

test('a pylon being moved gives no power until it stands again', () => {
  const s = ownAll(base(['pylon', HOME], ['focus', EAST], ['pump', WEST]));
  const moving = run(play(s, { type: 'relocate', structure: 1, hex: near(0, -1) }), 2);
  expect(at(moving, 1).status).toBe('packed');
  expect(at(moving, 3)).toMatchObject({ status: 'off-grid', speed: 0 });
  const done = settle(moving);
  expect(at(run(done, 1), 3).status).toBe('running');
});

test('building a grid and taking it down again costs nothing', () => {
  const s = networked(base(['yard', { q: 0, r: -1 }, { metal: 25 }]));
  const built = settle(play(s, { type: 'build', kind: 'focus', hex: { q: 0, r: 1 } }, { type: 'build', kind: 'pylon', hex: { q: -1, r: 0 } }));
  expect(units(built, 1, 'metal')).toBe(5);
  expect(units(play(built, { type: 'remove', structure: 2 }, { type: 'remove', structure: 3 }), 1, 'metal')).toBe(25);
});
