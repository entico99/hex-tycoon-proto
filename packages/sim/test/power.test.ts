import { expect, test } from 'vitest';
import {
  buildingAt, EU_VALUES, isShort, isThrottled, isWired, powerGrids, powerReports, reportPower, RESOURCES, sharedResources, STRUCTURES, structureById,
  structureDef, UNIT,
} from '../src/index.ts';
import type { SimState } from '../src/index.ts';
import { banked, base, link, lit, networked, ownAll, play, reasonFor, researched, run, settle, units, seamed, withSource } from './helpers.ts';

/** Away from the start. */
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

const grids = (s: SimState) => powerGrids(s.structures);
const START = { q: 0, r: 0 };

test('a pylon serves the buildings within 2 hexes, and nothing beyond', () => {
  const s = base(['pylon', HOME], ['focus', near(-1, 0)], ['pump', near(-2, 1)], ['pump', near(3, 0)], ['yard', EAST]);
  expect(grids(s).map((g) => g.members.map((m) => m.id))).toEqual([[2, 3]]);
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
  expect(grids(pylons(-3, 1, 6)).map((g) => g.nodes.length)).toEqual([2, 1]);
  // Ids are out of order along the chain.
  expect(grids(pylons(-3, 5, 1)).map((g) => g.nodes.length)).toEqual([3]);
});

test('no hex lies in two grids, wherever pylons stand', () => {
  const s = base(['pylon', HOME], ['pylon', near(4, 0)], ['focus', near(2, 0)], ['pylon', near(-5, 0)], ['pylon', { q: 4, r: 0 }], ['pump', { q: 4, r: 1 }]);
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
  const s = base(['extractor', { q: 1, r: 0 }], ['focus', START]);
  expect(reasonFor(s, { type: 'link', from: 1, to: 2 })).toBe('Crystal Focus takes nothing from here');
});

test('a shortage slows every user by the same share and breaks nothing', () => {
  const pumps = [WEST, SOUTH, near(0, -1), near(1, -1), near(-1, 1)];
  const s = run(base(['pylon', HOME], ['focus', EAST], ...pumps.map((h) => ['pump', h] as ['pump', typeof h])), 1);
  expect(at(s, 2)).toMatchObject({ status: 'running', speed: 1000 });
  for (const id of [3, 4, 5, 6, 7]) expect(at(s, id)).toMatchObject({ status: 'short-power', speed: 400 });
  expect(reportPower(grids(s)[0]!)).toEqual({ used: 2000, supply: 2000, demand: 5000, canUse: 5000, efficiency: 400 });
});

test('several makers share the load', () => {
  const s = run(base(['pylon', HOME], ['focus', EAST], ['focus', SOUTH], ['pump', WEST]), 1);
  expect([at(s, 2).speed, at(s, 3).speed]).toEqual([250, 250]);
  expect(at(s, 4).speed).toBe(1000);
});

// Shortages (D38)

const RING = [[-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1], [2, 0], [2, -1], [2, -2], [1, 1], [0, 2]].map(([q, r]) => near(q!, r!));

/** One Focus and this many pumps. Ids of the pumps are 3 and up. */
const pumps = (count: number): SimState =>
  base(['pylon', HOME], ['focus', EAST], ...RING.slice(0, count).map((h) => ['pump', h] as ['pump', typeof h]));

test.each([
  [1, 1000], [2, 1000], [3, 660], [4, 500], [5, 400], [6, 330], [7, 280], [8, 250], [10, 200],
])('%s pumps on the power for two run at %s of 1000: supply / demand, in whole percent', (count, speed) => {
  const s = run(pumps(count), 1);
  const [report] = powerReports(s.structures);
  expect(report).toMatchObject({ supply: 2000, demand: count * 1000 });
  expect(Math.floor(report!.efficiency / 10)).toBe(speed / 10);
  expect(report!.used).toBeLessThanOrEqual(report!.supply);
  for (const { speed: now, wants, status, stock } of s.structures.slice(2)) {
    expect({ now, wants, status }).toEqual({ now: speed, wants: 1000, status: speed < 1000 ? 'short-power' : 'running' });
    expect(stock.water).toBe(200 * speed); // 2 per s for a tenth of a second
  }
});

test('only users that could work are demand, so a full pump takes no power from the others', () => {
  const s = pumps(3);
  const full = { ...s, structures: s.structures.map((x) => (x.id === 3 ? { ...x, stock: { water: 20 * UNIT } } : x)) };
  const later = run(full, 1);
  expect(at(later, 3)).toMatchObject({ status: 'output-full', speed: 0, wants: 0 });
  for (const id of [4, 5]) expect(at(later, id)).toMatchObject({ status: 'running', speed: 1000 });
  expect(powerReports(later.structures)[0])
    .toMatchObject({ demand: 2000, canUse: 3000, efficiency: 1000 });
});

test('a user that also lacks goods slows by the same share of what it could do', () => {
  // Water for 60 ms of work.
  const s = base(['pylon', HOME], ['focus', EAST], ['pump', WEST], ['pump', SOUTH], ['recycler', near(0, -1), { slag: 30, water: 0.06 }]);
  const later = run(s, 1);
  // Goods allow 60%, power 76%: the tighter limit names the state, and the shortage still counts (D40).
  expect(at(later, 5)).toMatchObject({ status: 'short-input', wants: 600, speed: 460 });
  expect(isThrottled(at(later, 5))).toBe(true);
  expect(powerReports(later.structures)[0]).toMatchObject({ demand: 2600, efficiency: 769 });
});

test('speed comes back in the tick that supply does', () => {
  const s = run(pumps(4), 5);
  const more = { ...s, structures: [...s.structures, { ...at(s, 2), id: 99, hex: near(2, 0) }] };
  expect([3, 4, 5, 6].map((id) => at(run(more, 1), id).speed)).toEqual([1000, 1000, 1000, 1000]);
});

test('a shortage on one grid leaves the others alone', () => {
  const s = run(lit(base(
    ['pump', START], ['pump', { q: -1, r: 0 }], ['pump', { q: -1, r: 1 }], // three on one Focus
    ['pylon', HOME], ['focus', EAST], ['pump', WEST],
  )), 1);
  expect([1, 2, 3].map((id) => at(s, id).speed)).toEqual([660, 660, 660]);
  expect(at(s, 6)).toMatchObject({ status: 'running', speed: 1000 });
  expect(powerReports(s.structures).map(isShort)).toEqual([false, true]);
});

test('a long shortage loses no goods and keeps every slot within its limits', () => {
  let s = lit(base(
    ['pump', START], ['recycler', { q: -1, r: 0 }, { slag: 30 }], ['recycler', { q: 1, r: 0 }, { slag: 30 }],
    ['smelter', { q: 0, r: 1 }, { scrap: 20 }], ['yard', { q: 0, r: -1 }, { scrap: 100 }],
  ));
  s = pipe(pipe(pipe(pipe(pipe(s, 1, 2, 'fluids'), 1, 3, 'fluids'), 4, 2, 'waste'), 4, 3, 'waste'), 5, 4, 'solids');
  const speeds = new Set<number>();
  for (let i = 0; i < 2000; i++) {
    s = run(s, 1);
    for (const { kind, stock } of s.structures) {
      for (const { resource, capacity } of structureDef(kind).slots) {
        const held = stock[resource]!;
        expect(Number.isSafeInteger(held) && held >= 0 && held <= capacity * UNIT, `${kind} ${resource} ${held}`).toBe(true);
      }
    }
    for (const r of powerReports(s.structures)) expect(r.used).toBeLessThanOrEqual(r.supply);
    speeds.add(at(s, 2).speed);
  }
  expect(speeds.has(660)).toBe(true);
  // Each user holds exactly what its recipe leaves: what goes in at a lower speed comes out at the same one.
  const closed = lit(base(...[START, { q: -1, r: 0 }, { q: 1, r: 0 }].map((h) =>
    ['recycler', h, { slag: 30, water: 20 }] as ['recycler', typeof h, { slag: number; water: number }])));
  for (const { id, status, stock } of run(closed, 100).structures.slice(0, 3)) {
    expect(status, `${id}`).toBe('short-power');
    expect(20 * UNIT - stock.water!).toBe(4 * stock.scrap!);
    expect(stock.scrap).toBe(1_650_000);
  }
});

test('a waste jam and a shortage are different states, side by side in one base', () => {
  const s = run(lit(base(
    ['pump', START], ['pump', { q: 1, r: 0 }], ['recycler', { q: -1, r: 0 }, { slag: 30, water: 20 }],
    ['smelter', { q: 0, r: 1 }, { scrap: 20, slag: 30 }],
  )), 1);
  expect(at(s, 3)).toMatchObject({ status: 'short-power', venting: false });
  // The jam holds the Grinder at 20% and stays its state. It asks for power for that much only, and gets 60% of it.
  expect(at(s, 4)).toMatchObject({ status: 'waste-full', venting: true, wants: 200, speed: 120 });
  expect(isThrottled(at(s, 4))).toBe(true);
  expect(powerReports(s.structures)[0]).toMatchObject({ demand: 3300, canUse: 4500, efficiency: 606 });
});

test('a Grinder that is jammed for good asks for no power, and one with power to spare is only jammed', () => {
  const grinder = { q: 0, r: 1 };
  // Its product has no room either, so it stands still.
  const stopped = run(lit(base(['extractor', { q: 1, r: 0 }], ['smelter', grinder, { scrap: 20, slag: 30, metal: 20 }])), 1);
  expect(at(stopped, 2)).toMatchObject({ speed: 0, wants: 0 });
  expect(powerReports(stopped.structures)[0]).toMatchObject({ demand: 1000, efficiency: 1000 });
  const jammed = run(lit(base(['smelter', grinder, { scrap: 20, slag: 30 }])), 1);
  expect(at(jammed, 1)).toMatchObject({ status: 'waste-full', venting: true, speed: 200, wants: 200 });
  expect(isThrottled(at(jammed, 1))).toBe(false);
});

// Where power starts (D48)

test('no land gives power by itself: only a Crystal Focus makes any', () => {
  const s = base(['extractor', { q: 1, r: 0 }], ['smelter', START, { scrap: 20 }]);
  expect(powerReports(s.structures)).toEqual([]);
  for (const x of run(s, SECOND).structures) expect(x).toMatchObject({ status: 'off-grid', speed: 0 });
  expect(STRUCTURES.map((x) => structureDef(x.id)).filter((x) => x.power?.makes).map((x) => x.id)).toEqual(['focus']);
});

test('one Focus runs a pump and a recycler, and a third user shares its power', () => {
  const s = lit(base(['pump', START], ['recycler', { q: -1, r: 0 }, { slag: 30 }], ['pump', { q: 5, r: 0 }]));
  const later = run(pipe(s, 1, 2, 'fluids'), 5 * SECOND);
  expect([at(later, 1), at(later, 2)]).toMatchObject([{ speed: 1000, status: 'running' }, { speed: 1000, status: 'running' }]);
  expect(at(later, 3)).toMatchObject({ speed: 0, status: 'off-grid' });
  const users = [START, { q: -1, r: 0 }, { q: -1, r: 1 }];
  const three = run(lit(base(...users.map((h) => ['pump', h] as ['pump', typeof h]))), 1);
  expect(powerReports(three.structures)[0]).toMatchObject({ supply: 2000, demand: 3000 });
});

test('a Crystal Focus runs anywhere and powers 2 hexes around it, and joins rings that meet its own (D43)', () => {
  const s = run(base(['focus', HOME], ['pump', near(2, 0)], ['pump', near(3, 0)]), 1);
  expect(at(s, 1)).toMatchObject({ status: 'spare-power', speed: 500 });
  expect(at(s, 2)).toMatchObject({ status: 'running', speed: 1000 });
  expect(at(s, 3)).toMatchObject({ status: 'off-grid', speed: 0 });
  // Alone it is ready, never without a grid.
  expect(at(run(base(['focus', HOME]), 1), 1)).toMatchObject({ status: 'spare-power', speed: 0 });
  // 2 for each Focus: rings that far apart meet.
  const supplies = (q: number) => grids(base(['focus', START], ['focus', { q, r: 0 }])).map((g) => reportPower(g).supply);
  expect([supplies(4), supplies(5)]).toEqual([[4000], [2000, 2000]]);
  // While it moves, it gives nothing.
  const moving = run(play(seamed(ownAll(base(['focus', HOME], ['pump', EAST])), near(0, 1)), { type: 'relocate', structure: 1, hex: near(0, 1) }), 1);
  expect(at(moving, 2)).toMatchObject({ status: 'off-grid', speed: 0 });
});

test('building never needs power: everything but a tap can be ordered where none reaches, and stands idle until it does (D43)', () => {
  const s = researched(networked(ownAll(base(['yard', { q: 0, r: -1 }, { scrap: 500, metal: 500 }]))), 'logistic-channel');
  const chunks = s.map.chunks.map((c) => ({ ...c, terrain: 's'.repeat(64), deposits: '.'.repeat(64), seen: '1'.repeat(64) }));
  const dry = { ...s, map: { ...s.map, chunks } };
  for (const { id } of STRUCTURES) {
    if (id === 'pump' || id === 'basalt' || structureDef(id).taps) continue; // those need Water beside them, Basalt Rock, or a source
    play(dry, { type: 'build', kind: id, hex: HOME });
  }
  const dark = settle(play(dry, { type: 'build', kind: 'extractor', hex: HOME }));
  expect(at(dark, 2)).toMatchObject({ status: 'off-grid', speed: 0 });
  const running = run(settle(play(withSource(dark, near(0, 2), 'fumarole'), { type: 'build', kind: 'clamp', hex: near(0, 2) })), 1);
  expect(at(running, 2)).toMatchObject({ status: 'running', speed: 1000 });
});

// The discovery

test('the Power Network is found with the first tap, and only then pylons can be built (D58)', () => {
  const vent = { q: 0, r: 1 };
  let s = withSource(banked(base(['yard', { q: 0, r: -1 }, { scrap: 100, metal: 100 }]), 5000), vent, 'seep');
  const order = { type: 'build', kind: 'pylon', hex: START } as const;
  for (const hex of [{ q: 2, r: 0 }, { q: 3, r: -1 }, { q: 1, r: 1 }, { q: 0, r: 2 }, { q: -1, r: 2 }]) {
    s = settle(play(s, { type: 'claim', hex }));
  }
  expect(reasonFor(s, order)).toBe('Needs Power Network: tap a heat vent first');
  expect(reasonFor(s, { ...order, staged: true })).toMatch(/^Needs Power Network/);
  s = settle(play(s, { type: 'build', kind: 'clamp', hex: vent }));
  expect(s.techs).toEqual(['power-network']);
  play(s, order);
  // It stays known without the tap.
  expect(play(s, { type: 'remove', structure: buildingAt(s, vent)!.id }).techs).toEqual(['power-network']);
  for (const kind of ['clamp', 'pump', 'recycler', 'wetland'] as const) expect(structureDef(kind).tech).toBeUndefined();
});

const plant = (power = true): SimState => {
  let s = base(
    ['pylon', HOME], ['focus', EAST], ['pump', WEST],
    ['recycler', SOUTH, { slag: 30 }], ['yard', near(-1, 1)],
  );
  if (!power) s = { ...s, structures: s.structures.filter((x) => x.kind !== 'focus') };
  return pipe(pipe(s, 3, 4, 'fluids'), 4, 5, 'solids');
};

test('the recycler turns waste, water and power into scrap, at the pace of one Grinder', () => {
  const s = run(plant(), 11 * SECOND);
  expect(at(s, 4)).toMatchObject({ status: 'running', speed: 1000 });
  expect(units(s, 5, 'scrap')).toBeGreaterThan(2.4);
  const cleared = structureDef('recycler').recipe!.consumes.slag!;
  expect(cleared).toBe(structureDef('smelter').recipe!.produces.slag!);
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
  expect(play(s, { type: 'link', from: 1, to: 4 }).corridors[0]).toMatchObject({ channel: 'solids' });
});

test('any two buildings share at most one channel, except at a hub or a Junction, where the link says which', () => {
  for (const a of STRUCTURES) {
    for (const b of STRUCTURES) {
      if ([a.id, b.id].some((id) => id === 'hub' || id === 'junction')) continue;
      const channels = new Set(sharedResources(a.id, b.id).map((r) => RESOURCES.find((x) => x.id === r)!.channel));
      expect(channels.size, `${a.id} to ${b.id}`).toBeLessThanOrEqual(1);
    }
  }
});

test('a pylon being moved gives no power until it stands again', () => {
  const s = ownAll(base(['pylon', HOME], ['focus', EAST], ['pump', near(-2, 0)]));
  const moving = run(play(s, { type: 'relocate', structure: 1, hex: near(-1, 1) }), 2);
  expect(at(moving, 1).status).toBe('packed');
  expect(at(moving, 3)).toMatchObject({ status: 'off-grid', speed: 0 });
  const done = settle(moving);
  expect(at(run(done, 1), 3).status).toBe('running');
});

test('building a grid and taking it down again costs nothing', () => {
  const s = networked(seamed(base(['yard', { q: 0, r: -1 }, { metal: 25 }]), { q: 0, r: 1 }));
  const built = settle(play(s, { type: 'build', kind: 'focus', hex: { q: 0, r: 1 } }, { type: 'build', kind: 'pylon', hex: { q: -1, r: 0 } }));
  expect(units(built, 1, 'metal')).toBe(5);
  expect(units(play(built, { type: 'remove', structure: 2 }, { type: 'remove', structure: 3 }), 1, 'metal')).toBe(25);
});
