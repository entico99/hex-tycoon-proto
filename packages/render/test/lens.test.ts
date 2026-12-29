import { newStructure } from '@hex/sim';
import { expect, test } from 'vitest';
import { concerns, ecologyPoints, ecologyTint, flowPrefix, powerRing, powerWires, shownFlow } from '../src/lens.ts';

const at = (id: number, kind: Parameters<typeof newStructure>[1], q: number, r = 0) => newStructure(id, kind, { q, r });

test('each lens points out the buildings that take part in its channel', () => {
  const kinds = ['extractor', 'smelter', 'processor', 'burner', 'pylon', 'pump', 'recycler', 'wetland'] as const;
  const shown = (lens: Parameters<typeof concerns>[1]) => kinds.filter((k) => concerns(k, lens));
  expect(shown(null)).toEqual(kinds);
  expect(shown('solids')).toEqual(['extractor', 'smelter', 'burner', 'recycler']);
  expect(shown('fluids')).toEqual(['pump', 'recycler', 'wetland']);
  expect(shown('power')).toEqual(['burner', 'pylon', 'pump', 'recycler']);
  expect(shown('waste')).toEqual(['smelter', 'processor', 'burner', 'recycler']);
  expect(shown('ecology')).toEqual(['smelter', 'burner', 'wetland']);
});

test('flow rates name water and waste, so a line does not depend on its colour', () => {
  expect([flowPrefix('solids'), flowPrefix('fluids'), flowPrefix('waste')]).toEqual(['', 'Water ', 'Waste ']);
});

test('a flow that wavers below the shown precision looks the same', () => {
  expect(shownFlow(349)).toBe(shownFlow(341));
  expect(shownFlow(1500)).toBe('1.5');
});

test('wires join pylons, and reach each building from the nearest one', () => {
  const list = [at(1, 'pylon', 0), at(2, 'pylon', 4), at(3, 'pump', 3), at(4, 'yard', 1), at(5, 'pump', 9)];
  expect(powerWires(list)).toEqual([
    { from: { q: 0, r: 0 }, to: { q: 4, r: 0 }, live: false },
    { from: { q: 4, r: 0 }, to: { q: 3, r: 0 }, live: false },
  ]);
  const running = { ...at(6, 'burner', 2), speed: 500 };
  expect(powerWires([...list, running]).every((w) => w.live)).toBe(true);
  expect(powerWires([{ ...list[0]!, status: 'packed' }, list[2]!])).toEqual([]);
});

test('a ring covers 19 hexes, and rings that overlap share one outline', () => {
  const edges = (ring: ReturnType<typeof powerRing>) => ring.reduce((n, h) => n + h.edges.length, 0);
  const one = powerRing([at(1, 'pylon', 0)]);
  expect(one).toHaveLength(19);
  expect(edges(one)).toBe(30);
  expect(powerRing([at(1, 'pylon', 0), at(2, 'pylon', 1)])).toHaveLength(24);
});

test('ecology is shown in whole points, tinted both ways from neutral', () => {
  expect(ecologyPoints(37_499)).toBe(37);
  expect([0, 50_000, 100_000].map(ecologyTint)).toEqual([-1, 0, 1]);
});
