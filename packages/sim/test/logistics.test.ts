import { expect, test } from 'vitest';
import {
  blockersOf, CORRIDOR_TIERS, evenSplit, structureDef, UNIT, WASTE_ABSORPTION,
} from '../src/index.ts';
import { runCorridors } from '../src/flow.ts';
import type { SimState } from '../src/index.ts';
import { base as unlit, litBase as base, link, play, run, settle, units } from './helpers.ts';

const A = { q: 0, r: 0 };
const B = { q: 1, r: 0 };
const C = { q: 0, r: 1 };
const D = { q: -1, r: 1 };
const SECOND = 10;
const structure = (s: SimState, id: number) => s.structures.find((x) => x.id === id)!;

test('extraction: 2 scrap per second until the buffer is full', () => {
  const start = base(['extractor', B]);
  expect(units(run(start, 5 * SECOND), 1, 'scrap')).toBe(10);
  const full = run(start, 20 * SECOND);
  expect(units(full, 1, 'scrap')).toBe(20);
  expect(structure(full, 1)).toMatchObject({ status: 'output-full', speed: 0, venting: false });
});

test('a corridor that is too small is reported as the bottleneck, and an upgrade fixes it', () => {
  const start = base(['extractor', B], ['yard', A]);
  const haul = run(link(start, 1, 2), 60 * SECOND);
  expect(haul.corridors[0]).toMatchObject({ status: 'limited', flow: CORRIDOR_TIERS[0]!.capacity });
  expect(structure(haul, 1)).toMatchObject({ status: 'output-full', speed: 750 });

  const belt = run(link(start, 1, 2, 1), 30 * SECOND);
  expect(belt.corridors[0]).toMatchObject({ status: 'flowing', flow: 2000 });
  expect(structure(belt, 1)).toMatchObject({ status: 'running', speed: 1000 });
});

test('a full target blocks the corridor and backs up to the source', () => {
  const s = run(link(base(['extractor', B], ['yard', A, { scrap: 200 }]), 1, 2), 30 * SECOND);
  expect(s.corridors[0]).toMatchObject({ status: 'blocked', flow: 0 });
  expect(structure(s, 1).status).toBe('output-full');
});

test('a smelter turns 2 scrap into 1 metal and half a waste, and reports missing input', () => {
  const s = run(base(['smelter', A, { scrap: 10 }]), 10 * SECOND);
  expect(units(s, 1, 'scrap')).toBe(0);
  expect(units(s, 1, 'metal')).toBe(5);
  expect(structure(s, 1)).toMatchObject({ status: 'short-input', speed: 0, venting: false });
});

test('waste: the smelter stalls and vents when full, harming nothing, then recovers', () => {
  const start = base(['smelter', A, { scrap: 20, slag: 30 }]);
  const s = run(start, 1);
  // Only the trickle makes room, so the smelter runs at the trickle's pace.
  expect(structure(s, 1)).toMatchObject({ status: 'waste-full', speed: 200, venting: true });
  expect(units(s, 1, 'slag')).toBe(30);
  expect(s.map).toBe(start.map);

  const cleared = {
    ...s, structures: s.structures.map((x) => ({ ...x, stock: { ...x.stock, slag: 0 } })),
  };
  expect(structure(run(cleared, 1), 1)).toMatchObject({ status: 'running', venting: false });
});

test('absorption: a constant trickle that always empties the waste', () => {
  const start = base(['smelter', A, { slag: 30 }]);
  const perSecond = WASTE_ABSORPTION / 1000;
  expect(units(run(start, 10 * SECOND), 1, 'slag')).toBe(30 - 10 * perSecond);
  expect(units(run(start, 20 * SECOND), 1, 'slag')).toBe(30 - 20 * perSecond);
  expect(units(run(start, 301 * SECOND), 1, 'slag')).toBe(0);
});

test('the waste processor needs nothing but waste, and clears it faster than the trickle', () => {
  const s = run(base(['processor', A, { slag: 30 }]), 10 * SECOND);
  expect(units(s, 1, 'slag')).toBe(14);
  expect(structure(s, 1).status).toBe('running');
});

test('deadlock recovery: a full smelter picks up speed once a processor is linked', () => {
  let s = base(
    ['extractor', B], ['smelter', A, { scrap: 20, slag: 30 }], ['processor', C],
    ['yard', D], ['yard', { q: -1, r: 0 }, { scrap: 10 }], ['focus', { q: 0, r: -1 }], // enough power for all
  );
  s = link(link(s, 1, 2, 1), 2, 4, 1);
  const stuck = run(s, 10 * SECOND);
  expect(structure(stuck, 2)).toMatchObject({ status: 'waste-full', speed: 200, venting: true });

  const linked = settle(play(stuck, { type: 'link', from: 2, to: 3 }));
  expect(linked.corridors.at(-1)!.channel).toBe('waste');
  const relieved = run(linked, 5 * SECOND);
  expect(structure(relieved, 2)).toMatchObject({ status: 'running', speed: 1000, venting: false });

  // One processor is more than enough for one smelter, so the jam does not come back (D60).
  expect(structure(run(linked, 150 * SECOND), 2)).toMatchObject({ status: 'running', speed: 1000, venting: false });
});

test('the trickle is too slow to keep up with a smelter, and one processor clears what 3 of them make', () => {
  const made = structureDef('smelter').recipe!.produces.slag!;
  expect(WASTE_ABSORPTION * 4).toBeLessThanOrEqual(made);
  expect(structureDef('processor').recipe!.consumes.slag!).toBe(3 * made);
});

test('a processor with room to spare is not held up by anything', () => {
  const s = run(base(['processor', A, { slag: 0.05 }]), 1);
  expect(structure(s, 1)).toMatchObject({ status: 'running' });
  expect(structure(s, 1).speed).toBeLessThan(1000);
  expect(blockersOf(structure(s, 1))).toEqual([]);
  const empty = structure(run(s, 5 * SECOND), 1);
  expect([empty.status, empty.speed, blockersOf(empty)]).toEqual(['idle', 0, []]);
});

test('evenSplit shares equally, overflows, and never loses a unit', () => {
  expect(evenSplit(9, [10, 10, 10])).toEqual([3, 3, 3]);
  expect(evenSplit(10, [10, 10, 10])).toEqual([4, 3, 3]);
  expect(evenSplit(10, [1, 10, 10])).toEqual([1, 5, 4]);
  expect(evenSplit(10, [1, 2, 3])).toEqual([1, 2, 3]);
  expect(evenSplit(5, [0, 9])).toEqual([0, 5]);
  expect(evenSplit(5, [])).toEqual([]);
});

test('split: even at first, and a full branch overflows to the other', () => {
  const yards = base(['extractor', A], ['yard', B], ['yard', C]);
  const even = run(link(link(yards, 1, 2), 1, 3), 10 * SECOND);
  expect(units(even, 2, 'scrap')).toBeCloseTo(units(even, 3, 'scrap'), 5);
  expect(even.corridors.map((c) => c.flow)).toEqual([1000, 1000]);

  const oneFull = base(['extractor', A], ['yard', B, { scrap: 200 }], ['yard', C]);
  const overflow = run(link(link(oneFull, 1, 2, 1), 1, 3, 1), 10 * SECOND);
  expect(overflow.corridors.map((c) => c.flow)).toEqual([0, 2000]);
});

test('merge: sources share scarce room equally, whatever their order', () => {
  const start = base(['extractor', B], ['extractor', C], ['smelter', A], ['yard', D], ['focus', { q: 0, r: -1 }]);
  const merged = link(link(start, 1, 3, 1), 2, 3, 1);
  const s = run(link(merged, 3, 4, 1), 20 * SECOND);
  expect(s.corridors.slice(0, 2).map((c) => c.flow)).toEqual([1000, 1000]);
  expect(structure(s, 3).status).toBe('running');
});

test('cargo is conserved: nothing appears or vanishes on the way', () => {
  let s = unlit(['yard', A, { scrap: 150, metal: 70 }], ['yard', B], ['yard', C], ['yard', D]);
  s = link(link(link(link(s, 1, 2), 1, 3, 1), 2, 4), 3, 4);
  for (const ticks of [1, 7, 500]) {
    const after = run(s, ticks);
    const total = (id: 'scrap' | 'metal') =>
      after.structures.reduce((sum, x) => sum + x.stock[id]!, 0);
    expect(total('scrap')).toBe(150 * UNIT);
    expect(total('metal')).toBe(70 * UNIT);
  }
});

test('a corridor stays within its capacity when it carries two resources', () => {
  const s = run(link(base(['yard', A, { scrap: 100, metal: 100 }], ['depot', B]), 1, 2), SECOND);
  const [scrap, metal] = [100 - units(s, 1, 'scrap'), 100 - units(s, 1, 'metal')];
  expect(scrap + metal).toBeCloseTo(1.5, 6);
  expect(scrap).toBe(metal);
});

test('the flow of a corridor is above 0 whenever goods move, however little and whatever holds it up (D62)', () => {
  // Room for less than a thousandth of a unit per second.
  const start = link(base(['yard', A, { scrap: 50 }], ['smelter', B, { scrap: 20 }]), 1, 2);
  const gap = (micro: number): SimState => ({
    ...start, structures: start.structures.map((s) => (s.id === 2 ? { ...s, stock: { ...s.stock, scrap: 20 * UNIT - micro } } : s)),
  });
  const flowOf = (s: SimState) => runCorridors(s.structures, s.corridors, 100).corridors[0]!;
  expect(flowOf(gap(0))).toMatchObject({ flow: 0, status: 'blocked' });
  expect(flowOf(gap(1))).toMatchObject({ flow: 1, status: 'blocked' });
  expect(flowOf(gap(5000))).toMatchObject({ flow: 50, status: 'blocked' });
});

test('a corridor notes how much of each good it moved, and the map can count on it (D64)', () => {
  const start = base(['hub', { q: 0, r: 0 }, { scrap: 40, metal: 40 }], ['hub', { q: 1, r: 0 }]);
  let s = play(start, { type: 'link', from: 1, to: 2 });
  s = settle(s);
  const before = s.structures[1]!.stock;
  const sum = { scrap: 0, metal: 0 };
  for (let i = 0; i < 20; i++) {
    s = run(s, 1);
    const { moved } = s.corridors[0]!;
    sum.scrap += moved.scrap ?? 0;
    sum.metal += moved.metal ?? 0;
  }
  expect(sum.scrap).toBeGreaterThan(0);
  expect(sum.metal).toBeGreaterThan(0);
  expect(s.structures[1]!.stock).toMatchObject({ scrap: before.scrap! + sum.scrap, metal: before.metal! + sum.metal });
  // Nothing left to move.
  s = { ...s, structures: s.structures.map((x) => (x.id === 1 ? { ...x, stock: { ...x.stock, scrap: 0, metal: 0 } } : x)) };
  expect(run(s, 1).corridors[0]!.moved).toEqual({});
});
