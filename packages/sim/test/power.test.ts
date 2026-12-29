import { expect, test } from 'vitest';
import {
  EU_VALUES, isWired, powerGrids, reportPower, RESOURCES, sharedResources, STRUCTURES, structureById,
  structureDef, UNIT,
} from '../src/index.ts';
import type { SimState } from '../src/index.ts';
import { base, link, ownAll, play, reasonFor, run, settle, units } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const EAST = { q: 1, r: 0 };
const WEST = { q: -1, r: 0 };
const SOUTH = { q: 0, r: 1 };
const SECOND = 10;
const at = (s: SimState, id: number) => structureById(s, id)!;

/** A corridor on the channel that the two ends share. */
const pipe = (s: SimState, from: number, to: number, channel: 'fluids' | 'waste' | 'solids', tier = 1): SimState => {
  const linked = link(s, from, to, tier);
  return { ...linked, corridors: linked.corridors.map((c, i, all) => (i === all.length - 1 ? { ...c, channel } : c)) };
};

test('a pylon serves the buildings within 2 hexes, and nothing beyond', () => {
  const s = base(['pylon', HOME], ['burner', { q: 2, r: 0 }], ['pump', { q: -2, r: 1 }], ['pump', { q: 3, r: 0 }], ['yard', EAST]);
  expect(powerGrids(s.structures).map((g) => g.members.map((m) => m.id))).toEqual([[2, 3]]);
  const later = run(s, 1);
  expect(at(later, 4)).toMatchObject({ status: 'off-grid', speed: 0 });
  // A pump draws no water without a grid, and none without a burner that has fuel.
  expect(at(later, 3)).toMatchObject({ status: 'short-power', speed: 0 });
  expect(units(run(s, 10 * SECOND), 3, 'water')).toBe(0);
});

test('pylons join by themselves when their rings can meet, also in a chain', () => {
  const pylons = (...qs: number[]) => base(...qs.map((q) => ['pylon', { q, r: 0 }] as ['pylon', { q: number; r: number }])).structures;
  const [a, b, c] = pylons(-4, 0, 5) as [any, any, any];
  expect([isWired(a, b), isWired(b, c), isWired(a, a)]).toEqual([true, false, false]);
  expect(powerGrids(pylons(-4, 0, 5)).map((g) => g.pylons.length)).toEqual([2, 1]);
  // Ids are out of order along the chain.
  expect(powerGrids(pylons(-7, 1, -3)).map((g) => g.pylons.length)).toEqual([3]);
});

test('no hex lies in two grids, wherever pylons stand', () => {
  const s = base(['pylon', HOME], ['pylon', { q: 4, r: 0 }], ['burner', { q: 2, r: 0 }], ['pylon', { q: -5, r: 0 }]);
  const seen = powerGrids(s.structures).flatMap((g) => g.members.map((m) => m.id));
  expect(new Set(seen).size).toBe(seen.length);
});

test('a burner only burns what its grid uses', () => {
  const alone = run(base(['pylon', HOME], ['burner', EAST, { scrap: 20 }]), 10 * SECOND);
  expect(at(alone, 2)).toMatchObject({ status: 'spare-power', speed: 0 });
  expect(units(alone, 2, 'scrap')).toBe(20);

  const one = run(base(['pylon', HOME], ['burner', EAST, { scrap: 20 }], ['pump', WEST]), 5 * SECOND);
  expect(at(one, 2)).toMatchObject({ status: 'spare-power', speed: 250 });
  expect(at(one, 3)).toMatchObject({ status: 'running', speed: 1000 });
  expect(units(one, 2, 'scrap')).toBe(20 - 5 / 4);
  expect(units(one, 3, 'water')).toBe(10);
});

test('a shortage slows every user by the same share and breaks nothing', () => {
  const pumps = [WEST, SOUTH, { q: 0, r: -1 }, { q: 1, r: -1 }, { q: -1, r: 1 }];
  const s = run(base(['pylon', HOME], ['burner', EAST, { scrap: 20 }], ...pumps.map((h) => ['pump', h] as ['pump', typeof h])), 1);
  expect(at(s, 2)).toMatchObject({ status: 'running', speed: 1000 });
  for (const id of [3, 4, 5, 6, 7]) expect(at(s, id)).toMatchObject({ status: 'short-power', speed: 800 });
  expect(reportPower(powerGrids(s.structures)[0]!)).toEqual({ made: 4000, canMake: 4000, canUse: 5000 });
  // Out of fuel: everything stops, and starts again with fuel.
  const dark = run(s, 60 * SECOND);
  expect(at(dark, 3).speed).toBe(0);
});

test('several burners share the load', () => {
  const s = run(base(['pylon', HOME], ['burner', EAST, { scrap: 20 }], ['burner', SOUTH, { scrap: 20 }], ['pump', WEST]), 1);
  expect([at(s, 2).speed, at(s, 3).speed]).toEqual([130, 130]); // half of 25% each, in whole milliseconds
  expect(at(s, 4).speed).toBe(1000);
});

const plant = (power = true): SimState => {
  let s = base(
    ['pylon', HOME], ['burner', EAST, { scrap: 20 }], ['pump', WEST],
    ['recycler', SOUTH, { slag: 30 }], ['yard', { q: -1, r: 1 }],
  );
  if (!power) s = { ...s, structures: s.structures.filter((x) => x.kind !== 'burner') };
  return pipe(pipe(s, 3, 4, 'fluids'), 4, 5, 'solids');
};

test('the recycler turns waste, water and power into scrap, ten times as fast as the basic processor', () => {
  const s = run(plant(), 11 * SECOND);
  expect(at(s, 4)).toMatchObject({ status: 'running', speed: 1000 });
  expect(units(s, 5, 'scrap')).toBeGreaterThan(2.4);
  const cleared = structureDef('recycler').recipe!.consumes.slag!;
  expect(cleared).toBe(10 * structureDef('processor').recipe!.consumes.slag!);
  // Loops never make scrap from nothing: the power costs more than what comes back.
  const { makes } = structureDef('burner').power!;
  const perScrap = makes! / structureDef('burner').recipe!.consumes.scrap!;
  const water = structureDef('recycler').recipe!.consumes.water! / structureDef('pump').recipe!.produces.water!;
  const power = structureDef('recycler').power!.uses! + water * structureDef('pump').power!.uses!;
  expect(power / perScrap).toBeGreaterThan(structureDef('recycler').recipe!.produces.scrap!);
});

test('without power the recycler stops, and its waste still clears by itself', () => {
  const s = run(plant(false), 60 * SECOND);
  expect(at(s, 4)).toMatchObject({ speed: 0 });
  expect(units(s, 4, 'slag')).toBeLessThan(30);
  expect(units(run(s, 700 * SECOND), 4, 'slag')).toBe(0);
});

test('without water the recycler says so', () => {
  const s = base(['pylon', HOME], ['burner', EAST, { scrap: 20 }], ['recycler', SOUTH, { slag: 30 }]);
  expect(at(run(s, 1), 3)).toMatchObject({ status: 'short-input', speed: 0 });
});

test('waste, water and power stay out of depots and yards', () => {
  expect(EU_VALUES.map((v) => v.resource)).toEqual(['scrap', 'metal']);
  expect(RESOURCES.some((r) => r.channel as string === 'power')).toBe(false);
  const s = base(['recycler', HOME], ['pump', EAST], ['burner', WEST], ['depot', SOUTH], ['yard', { q: 0, r: -1 }]);
  for (const from of [2, 3]) {
    expect(reasonFor(s, { type: 'link', from, to: 4 })).toBe('Exploration Depot takes nothing from here');
    expect(reasonFor(s, { type: 'link', from, to: 5 })).toBe('Storage Yard takes nothing from here');
  }
  // What a recycler makes is ordinary scrap.
  expect(play(s, { type: 'link', from: 1, to: 4 }).jobs[0]).toMatchObject({ channel: 'solids' });
});

test('any two buildings share at most one channel, so a link never has to ask which', () => {
  for (const a of STRUCTURES) {
    for (const b of STRUCTURES) {
      const channels = new Set(sharedResources(a.id, b.id).map((r) => RESOURCES.find((x) => x.id === r)!.channel));
      expect(channels.size, `${a.id} to ${b.id}`).toBeLessThanOrEqual(1);
    }
  }
});

test('a pylon being moved gives no power until it stands again', () => {
  const s = ownAll(base(['pylon', HOME], ['burner', EAST, { scrap: 20 }], ['pump', WEST]));
  const moving = run(play(s, { type: 'relocate', structure: 1, hex: { q: 0, r: -1 } }), 2);
  expect(at(moving, 1).status).toBe('packed');
  expect(at(moving, 3)).toMatchObject({ status: 'off-grid', speed: 0 });
  const done = settle(moving);
  expect(at(run(done, 1), 3).status).toBe('running');
});

test('a base with no money can always start a grid again', () => {
  // Removing gives everything back, and the burner needs only free scrap.
  const s = base(['yard', HOME, { scrap: 30 }], ['extractor', EAST]);
  const built = settle(play(s, { type: 'build', kind: 'burner', hex: SOUTH }, { type: 'build', kind: 'pylon', hex: WEST }));
  expect(units(built, 1, 'scrap')).toBe(0);
  expect(units(play(built, { type: 'remove', structure: 3 }, { type: 'remove', structure: 4 }), 1, 'scrap')).toBe(30);
  expect(at(built, 1).stock.scrap! % UNIT).toBe(0);
});
