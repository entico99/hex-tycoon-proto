import { newStructure, type Corridor } from '@hex/sim';
import { expect, test } from 'vitest';
import { concerns, ecologyPoints, ecologyTint, flowPrefix, LIT_TICKS, litCorridors, powerRing, powerWires, shortShares, shownFlow } from '../src/lens.ts';
import { plumesOf } from '../src/renderer.ts';

const at = (id: number, kind: Parameters<typeof newStructure>[1], q: number, r = 0) => newStructure(id, kind, { q, r });

test('each lens points out the buildings that take part in its channel', () => {
  const kinds = ['extractor', 'smelter', 'processor', 'focus', 'pylon', 'pump', 'recycler', 'wetland'] as const;
  const shown = (lens: Parameters<typeof concerns>[1]) => kinds.filter((k) => concerns(k, lens));
  expect(shown(null)).toEqual(kinds);
  expect(shown('solids')).toEqual(['extractor', 'smelter', 'recycler']);
  expect(shown('fluids')).toEqual(['pump', 'recycler', 'wetland']);
  expect(shown('power')).toEqual(['extractor', 'smelter', 'processor', 'focus', 'pylon', 'pump', 'recycler']);
  expect(shown('waste')).toEqual(['smelter', 'processor', 'recycler']);
  expect(shown('ecology')).toEqual(['smelter', 'wetland']);
});

test('flow rates name water and waste, so a line does not depend on its colour', () => {
  expect([flowPrefix('solids'), flowPrefix('fluids'), flowPrefix('waste')]).toEqual(['', 'Water ', 'Waste ']);
});

test('a flow that wavers below the shown precision looks the same', () => {
  expect(shownFlow(349)).toBe(shownFlow(341));
  expect(shownFlow(1500)).toBe('1.5');
});

test('wires join pylons, and reach each building from the nearest one', () => {
  const list = [at(1, 'pylon', 5), at(2, 'pylon', 9), at(3, 'pump', 8), at(4, 'yard', 6), at(5, 'pump', 13)];
  expect(powerWires(list)).toEqual([
    { from: { q: 5, r: 0 }, to: { q: 9, r: 0 }, live: false, short: false },
    { from: { q: 9, r: 0 }, to: { q: 8, r: 0 }, live: false, short: false },
  ]);
  const running = [...list.slice(0, 2), { ...list[2]!, speed: 500 }, at(6, 'focus', 7)];
  expect(powerWires(running).every((w) => w.live)).toBe(true);
  expect(powerWires([{ ...list[0]!, status: 'packed' }, at(3, 'pump', 6)])).toEqual([]);
});

test('without a Crystal Focus or a pylon there are no wires, wherever a building stands', () => {
  expect(powerWires([at(1, 'pump', 0), at(2, 'pump', 1)])).toEqual([]);
  expect(powerWires([at(1, 'pump', 0), at(2, 'focus', 1)])).toHaveLength(1);
});

test('a short grid marks its wires and slowed users, and no other grid', () => {
  const slowed = { wants: 1000, speed: 660, status: 'short-power' } as const;
  const list = [
    ...[at(1, 'pump', 0), at(2, 'pump', 1), at(3, 'pump', 0, 1)].map((s) => ({ ...s, ...slowed })),
    at(9, 'focus', -1), at(4, 'pylon', 11), at(5, 'focus', 12), { ...at(6, 'pump', 10), wants: 1000, speed: 1000, status: 'running' as const },
  ];
  expect([...shortShares(list)]).toEqual([[1, 66], [2, 66], [3, 66]]);
  expect(powerWires(list).map((w) => w.short)).toEqual([true, true, true, false, false]);
  // A jam on a short grid keeps its state, and is marked as slowed too. One that no grid reaches is not.
  const jam = { ...at(7, 'smelter', -1, 1), wants: 200, speed: 130, status: 'waste-full' as const, venting: true };
  const lost = { ...at(8, 'extractor', 5), status: 'off-grid' as const };
  expect([...shortShares([...list, jam, lost])].map(([id]) => id)).toEqual([1, 2, 3, 7]);
});

test('a ring covers 19 hexes, and rings that overlap share one outline', () => {
  const edges = (ring: ReturnType<typeof powerRing>) => ring.reduce((n, h) => n + h.edges.length, 0);
  const node = (q: number) => ({ hex: { q, r: 0 }, range: 2 });
  const one = powerRing([node(0)], () => true);
  expect(one).toHaveLength(19);
  expect(edges(one)).toBe(30);
  expect(powerRing([node(0), node(1)], () => true)).toHaveLength(24);
  // Land in the fog is left out, and the outline runs along it (D43).
  const known = powerRing([node(0)], (hex) => hex.q < 2);
  expect(known).toHaveLength(16);
  expect(known.every((h) => h.hex.q < 2)).toBe(true);
});

test('ecology is shown in whole points, tinted both ways from neutral', () => {
  expect(ecologyPoints(37_499)).toBe(37);
  expect([0, 50_000, 100_000].map(ecologyTint)).toEqual([-1, 0, 1]);
});

test('a vent steams more the more power it gives, also after its numbers change', () => {
  expect([2000, 1500, 1000].map(plumesOf)).toEqual([3, 2, 1]);
  expect([100, 9000].map(plumesOf)).toEqual([1, 4]);
});

test('any transfer lights both bays of its link, whatever its state or speed, and nothing else does (D62)', () => {
  const link = (id: number, status: Corridor['status'], flow: number): Corridor =>
    ({ id, from: 1, to: 2, channel: 'waste', tier: 0, flow, moved: {}, status, pieces: [] });
  const all = (['flowing', 'limited', 'blocked', 'filtered', 'idle'] as const).flatMap((s, i) => [link(2 * i, s, 1), link(2 * i + 1, s, 0)]);
  const lit = litCorridors(new Map(), all, 100);
  expect([...lit.keys()]).toEqual([0, 2, 4, 6, 8]);
  // Batches: it stays lit in between, and goes out once nothing moved for a while.
  const still = [link(0, 'blocked', 0)];
  expect(litCorridors(lit, still, 100 + LIT_TICKS - 1).has(0)).toBe(true);
  expect(litCorridors(lit, still, 100 + LIT_TICKS).has(0)).toBe(false);
  // Another game was loaded, or the corridor is gone.
  expect(litCorridors(lit, still, 5).size).toBe(0);
  expect(litCorridors(lit, [], 101).size).toBe(0);
  expect([shownFlow(0), shownFlow(1), shownFlow(100)]).toEqual(['0.0', '<0.1', '0.1']);
});
