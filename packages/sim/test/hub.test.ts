import { expect, test } from 'vitest';
import {
  captureBlueprint, clearances, deserialize, distance, FIXED_STEP_MS, funds, portsOf, resourceDef, roomFor,
  serialize, stacksOf, structureById, structureDef, tick, UNIT,
} from '../src/index.ts';
import type { Command, ResourceId, SimState } from '../src/index.ts';
import { base, link, ownAll, play, reasonFor, run, SEED, settle, turned, units } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const EAST = { q: 1, r: 0 };
const NORTH_EAST = { q: 1, r: -1 };
const NORTH = { q: 0, r: -1 };
const WEST = { q: -1, r: 0 };
const SOUTH_WEST = { q: -1, r: 1 };
const SOUTH = { q: 0, r: 1 };
const RING = [EAST, NORTH_EAST, NORTH, WEST, SOUTH_WEST, SOUTH];
const SECOND = 10;

const waste = (state: SimState, from: number, to: number, tier = 0): SimState => {
  const linked = link(state, from, to, tier);
  const last = linked.corridors.at(-1)!;
  return { ...linked, corridors: [...state.corridors, { ...last, channel: 'waste' }] };
};
const slots = (state: SimState, id: number) => {
  const { kind, stock } = structureById(state, id)!;
  return stacksOf(kind, stock).map((s) => [s.resource, s.amount / UNIT]);
};
const total = (state: SimState, good: ResourceId) =>
  state.structures.reduce((sum, s) => sum + (s.stock[good] ?? 0), 0);

test('bulky goods have smaller stacks than Components', () => {
  expect(resourceDef('scrap').stack).toBeLessThan(resourceDef('metal').stack);
  expect(structureDef('hub').cost).toEqual({ metal: 25 });
});

test('six slots: a good fills one stack after another, and shares no slot', () => {
  expect(slots(base(['hub', HOME, { scrap: 120, metal: 100, slag: 1 }]), 1)).toEqual([
    ['scrap', 50], ['scrap', 50], ['scrap', 20], ['metal', 100], ['slag', 1], [null, 0],
  ]);
  const stock = { scrap: 120 * UNIT, metal: 100 * UNIT, slag: 1 * UNIT };
  expect(roomFor('hub', stock, 'scrap')).toBe(80 * UNIT);
  expect(roomFor('hub', stock, 'metal')).toBe(100 * UNIT);
  expect(roomFor('hub', stock, 'slag')).toBe(99 * UNIT);
  expect(roomFor('hub', stock, 'water')).toBe(0);
  // Without a free slot, only an open stack takes more.
  expect(roomFor('hub', { scrap: 270 * UNIT }, 'metal')).toBe(0);
  expect(roomFor('hub', { scrap: 270 * UNIT }, 'scrap')).toBe(30 * UNIT);
});

test('it takes several goods at once and gives each to who needs it', () => {
  const start = base(
    ['yard', EAST, { scrap: 100 }], ['yard', WEST, { metal: 100 }], ['hub', HOME], ['smelter', SOUTH],
    ['yard', NORTH, { metal: 1 }],
  );
  const s = run(link(link(link(link(start, 1, 3, 1), 2, 3, 1), 3, 4), 3, 5), 60 * SECOND);
  expect(units(s, 4, 'metal')).toBeGreaterThan(0);
  expect(units(s, 5, 'metal')).toBeGreaterThan(50);
  expect(units(s, 5, 'scrap')).toBe(0);
});

test('several goods that race for the last slot never overfill it, and nothing is lost', () => {
  const start = base(
    ['hub', HOME, { scrap: 199, metal: 99 }], ['yard', EAST, { scrap: 150 }], ['yard', WEST, { metal: 150 }],
    ['smelter', SOUTH, { slag: 30 }],
  );
  let s = waste(link(link(start, 2, 1, 2), 3, 1, 2), 4, 1, 2);
  // The first tick puts a little waste in before the two others fill the rest.
  const goods = [total(s, 'scrap'), total(s, 'metal')];
  for (let i = 0; i < 60 * SECOND; i++) {
    s = tick(s, FIXED_STEP_MS, SEED);
    expect([total(s, 'scrap'), total(s, 'metal')]).toEqual(goods);
    expect(slots(s, 1)).toHaveLength(6);
  }
  expect(slots(s, 1).map(([good]) => good)).toEqual(['scrap', 'scrap', 'scrap', 'scrap', 'metal', 'slag']);
});

test('if two goods want the last free slot in the same tick, the oldest corridor gets it', () => {
  const start = base(
    ['hub', HOME, { scrap: 200, metal: 100 }], ['yard', EAST, { scrap: 150 }], ['yard', WEST, { metal: 150 }],
  );
  const last = (s: SimState) => slots(run(s, 80 * SECOND), 1);
  expect(last(link(link(start, 2, 1), 3, 1))).toEqual([...Array(5).fill(['scrap', 50]), ['metal', 100]]);
  expect(last(link(link(start, 3, 1), 2, 1))).toEqual([...Array(4).fill(['scrap', 50]), ['metal', 100], ['metal', 100]]);
});

test('waste is stored as it is: it fills the depot, stalls the Grinder, and can be routed out', () => {
  const start = base(['hub', HOME, { slag: 299 }], ['smelter', WEST, { scrap: 20, slag: 30 }], ['processor', SOUTH]);
  const full = run(waste(start, 2, 1), 5 * SECOND);
  expect(units(full, 1, 'slag')).toBe(300);
  expect(full.corridors[0]).toMatchObject({ status: 'blocked' });
  expect(structureById(full, 2)).toMatchObject({ status: 'waste-full', venting: true });
  // Nothing clears it in there.
  expect(units(run({ ...full, corridors: [] }, 200 * SECOND), 1, 'slag')).toBe(300);
  const drained = run(settle(play(
    { ...full, structures: [...full.structures, ...base(['yard', NORTH, { scrap: 9 }]).structures.map((y) => ({ ...y, id: 9 }))], nextId: 10 },
    { type: 'link', from: 1, to: 3, channel: 'waste' },
  )), 5 * SECOND);
  expect(units(drained, 3, 'slag')).toBeGreaterThan(0);
  expect(structureById(drained, 2)!.venting).toBe(false);
});

test('a link says which channel it is for, and a pair can have one for goods and one for waste', () => {
  const s = turned(base(['yard', NORTH, { scrap: 100 }], ['smelter', WEST], ['hub', HOME]), 2, 3);
  const order = (channel?: 'solids' | 'waste'): Command =>
    ({ type: 'link', from: 2, to: 3, ...(channel ? { channel } : {}) });
  expect(play(s, order()).corridors[0]).toMatchObject({ channel: 'solids' });
  const both = settle(play(s, order('waste'), order('solids')));
  expect(both.corridors.map((c) => c.channel)).toEqual(['waste', 'solids']);
  expect(reasonFor(both, order('waste'))).toBe('Already linked');
  expect(reasonFor(s, { type: 'link', from: 3, to: 1, channel: 'waste' })).toBe('Storage Yard takes nothing from here');
  // A copy keeps both channels.
  expect(captureBlueprint(both, HOME, 1).links.map((l) => l.channel)).toEqual(['waste', 'solids']);
});

test('one depot serves a whole Grinder loop: Scrap out, Components and waste back', () => {
  // The Grinder gives out to the east. Its south-east side, right next to that, takes in.
  const start = turned(base(['yard', NORTH, { scrap: 100 }], ['smelter', WEST], ['hub', HOME, { scrap: 100 }]), 2, 3);
  const orders: Command[] = [
    { type: 'link', from: 2, to: 3, channel: 'solids' }, { type: 'link', from: 3, to: 2, channel: 'solids' },
    { type: 'link', from: 2, to: 3, channel: 'waste' },
  ];
  // The corridor on the side that faces the depot comes first.
  expect(reasonFor(start, orders[1]!)).toBe('The East side of Grinder (-1,0) is OUT. Rotate it first');
  for (const list of [orders, [...orders].reverse()]) {
    const linked = settle(play(start, ...list));
    expect(linked.corridors).toHaveLength(3);
    for (const order of orders) expect(reasonFor(linked, order)).toBe('Already linked');
    expect(portsOf(linked, 3).sides.filter((s) => s !== null)).toEqual(['in', 'out']);
    const s = run(linked, 120 * SECOND);
    expect(units(s, 3, 'scrap')).toBe(0);
    expect(units(s, 3, 'metal')).toBeCloseTo(50, 3);
    expect(units(s, 3, 'slag')).toBeGreaterThan(10);
    // Each one is a corridor of its own.
    expect(play(linked, { type: 'unlink', corridor: linked.corridors[0]!.id }).corridors).toHaveLength(2);
    expect(captureBlueprint(linked, HOME, 1).links).toHaveLength(3);
    expect(deserialize(serialize(linked, SEED)).state).toEqual(linked);
  }
});

test('a way back is refused where goods could go in a circle, and between other buildings', () => {
  const REFUSED = 'Already linked the other way. Corridors run one way';
  const s = base(['hub', HOME], ['hub', WEST], ['yard', EAST], ['smelter', NORTH_EAST]);
  expect(reasonFor(link(s, 1, 2), { type: 'link', from: 2, to: 1 })).toBe(REFUSED);
  expect(reasonFor(link(s, 1, 3), { type: 'link', from: 3, to: 1 })).toBe(REFUSED);
  expect(reasonFor(link(s, 3, 4), { type: 'link', from: 4, to: 3 })).toBe(REFUSED);
});

test('sides: what comes in sets the side it arrives at to IN, what goes out sets one to OUT', () => {
  const s = link(link(base(['hub', HOME], ['extractor', EAST], ['smelter', SOUTH_WEST]), 2, 1), 1, 3);
  expect(portsOf(s, 1).sides).toEqual(['in', null, null, null, 'out', null]);
  expect(portsOf({ ...s, corridors: [] }, 1).sides).toEqual(Array(6).fill(null));
  // They turn when a building moves.
  const moved = { ...s, structures: s.structures.map((x) => (x.id === 2 ? { ...x, hex: { q: -3, r: 0 } } : x)) };
  expect(portsOf(moved, 1).sides).toEqual([null, null, null, 'in', 'out', null]);
});

test('sides: with both ways on one side, the one that goes out moves over, whatever came first', () => {
  const s = base(['hub', HOME], ['recycler', EAST]);
  for (const linked of [link(waste(s, 1, 2), 2, 1), waste(link(s, 2, 1), 1, 2)]) {
    expect(portsOf(linked, 1).sides).toEqual(['in', 'out', null, null, null, null]);
  }
});

test('sides never refuse a corridor, even with goods coming from everywhere', () => {
  const extractors = RING.map((hex): ['extractor', typeof hex] => ['extractor', hex]);
  const start = ownAll(base(['hub', HOME], ...extractors, ['yard', { q: 3, r: -1 }]));
  const all = RING.reduce((s, _, i) => link(s, i + 2, 1), start);
  expect(portsOf(all, 1).sides).toEqual(Array(6).fill('in'));
  const { sides, byCorridor } = portsOf(link(all, 1, 8), 1);
  expect(sides.filter((x) => x === 'in')).toHaveLength(5);
  expect(sides.filter((x) => x === 'out')).toHaveLength(1);
  expect(byCorridor.size).toBe(7);
  for (const c of all.corridors) expect(sides[byCorridor.get(c.id)!]).toBe('in');
});

test('it moves only while it is completely empty', () => {
  const start = base(['yard', NORTH, { scrap: 100 }], ['hub', HOME, { metal: 2 }], ['yard', WEST, { metal: 1 }]);
  const move: Command = { type: 'relocate', structure: 2, hex: SOUTH };
  expect(reasonFor(start, move)).toBe('Must be empty first. Still holds 2 Components');
  expect(reasonFor(start, { ...move, staged: true })).toBe('Must be empty first. Still holds 2 Components');
  const crumb = {
    ...start,
    structures: start.structures.map((s) => (s.id === 2 ? { ...s, stock: { ...s.stock, metal: 1 } } : s)),
  };
  expect(reasonFor(crumb, move)).toBe('Must be empty first. Still holds under 1 Components');
  const empty = run(link(start, 2, 3), 5 * SECOND);
  const moved = settle(play(empty, move));
  expect(structureById(moved, 2)!.hex).toEqual(SOUTH);
  expect(moved.corridors).toHaveLength(1);
});

test('while it is about to move, neither a corridor nor a refund puts anything into it', () => {
  // The yard keeps Components, so a Scrap refund would rather go to the depot.
  const start = base(['yard', NORTH, { metal: 50 }], ['hub', HOME], ['extractor', EAST], ['processor', WEST]);
  const paid = { ...start, structures: start.structures.map((x) => (x.id === 4 ? { ...x, paid: { scrap: 5 * UNIT } } : x)) };
  const remove: Command = { type: 'remove', structure: 4 };
  expect(units(play(paid, remove), 2, 'scrap')).toBe(5);
  const moving = play(link(paid, 3, 2), { type: 'relocate', structure: 2, hex: SOUTH });
  expect(units(run(moving, 5), 2, 'scrap')).toBe(0);
  const refunded = play(moving, remove);
  expect(units(refunded, 2, 'scrap')).toBe(0);
  expect(units(refunded, 1, 'scrap')).toBe(5);
  expect(structureById(settle(refunded), 2)!.hex).toEqual(SOUTH);
});

test('removing it: refused with waste inside, else everything goes back to storage', () => {
  const start = base(['yard', NORTH, { scrap: 10 }], ['hub', HOME, { scrap: 40, metal: 7 }]);
  expect(funds(play(start, { type: 'remove', structure: 2 }))).toEqual({ scrap: 50 * UNIT, metal: 7 * UNIT });
  const dirty = base(['yard', NORTH, { scrap: 10 }], ['hub', HOME, { slag: 3 }], ['processor', SOUTH]);
  expect(reasonFor(dirty, { type: 'remove', structure: 2 })).toBe('Must be empty of Waste first');
  expect(clearances(dirty, structureById(dirty, 2)!)).toEqual([{ resource: 'slag', amount: 3 * UNIT, etaMs: null }]);
  play(run(waste(dirty, 2, 3), 10 * SECOND), { type: 'remove', structure: 2 });
});

test('what it holds can be spent, and the last Storage Yard has to stay', () => {
  const s = base(['yard', NORTH], ['hub', HOME, { scrap: 25 }]);
  expect(units(play(s, { type: 'build', kind: 'yard', hex: WEST }), 2, 'scrap')).toBe(5);
  expect(reasonFor(s, { type: 'remove', structure: 1 })).toBe('Keep at least one Storage Yard');
});

test('expansion leaves the Scrap reserve in it', () => {
  const s = run(link(base(['hub', HOME, { scrap: 40 }], ['depot', EAST]), 1, 2), 60 * SECOND);
  expect(units(s, 1, 'scrap')).toBe(30);
});

test('corridor rules hold for it: never placed on a corridor, and no corridor runs through it', () => {
  const across = link(base(['yard', WEST, { metal: 200 }], ['yard', EAST, { metal: 1 }], ['hub', SOUTH]), 1, 2);
  expect(reasonFor(across, { type: 'build', kind: 'hub', hex: HOME })).toMatch(/^Unlink /);
  expect(reasonFor(across, { type: 'relocate', structure: 3, hex: HOME })).toMatch(/^Unlink /);
  const apart = base(['yard', WEST, { metal: 200 }], ['yard', EAST, { metal: 1 }], ['hub', HOME]);
  expect(reasonFor(apart, { type: 'link', from: 1, to: 2 })).toBe('Supply Depot is in the way');
});

test('water rules hold for it: it cannot stand there, and its corridors cannot cross', () => {
  const [POND, BEYOND] = [{ q: -2, r: 1 }, { q: -3, r: 1 }];
  const s = ownAll(base(['yard', NORTH, { metal: 200 }], ['hub', SOUTH_WEST], ['yard', BEYOND, { metal: 1 }]));
  expect(distance(SOUTH_WEST, BEYOND)).toBe(2);
  expect(reasonFor(s, { type: 'build', kind: 'hub', hex: POND })).toBe('Cannot stand on Water');
  expect(reasonFor(s, { type: 'link', from: 2, to: 3 })).toBe('Corridors cannot cross Water (-2,1)');
});

test('it survives a save', () => {
  const start = base(['hub', HOME, { metal: 120 }], ['extractor', EAST], ['smelter', WEST, { slag: 20 }]);
  const s = run(waste(link(start, 2, 1), 3, 1), 50);
  const { state } = deserialize(serialize(s, SEED));
  expect(state).toEqual(s);
  expect(run(state, 200)).toEqual(run(s, 200));
});
