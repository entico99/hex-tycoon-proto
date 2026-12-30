import { expect, test } from 'vitest';
import {
  createInitialState, deserialize, funds, refusedGoods, serialize, structureById, UNIT,
} from '../src/index.ts';
import type { Command, ResourceId, SimState } from '../src/index.ts';
import { banked, base, link, play, reasonFor, run, SEED, settle, units } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const EAST = { q: 1, r: 0 };
const WEST = { q: -1, r: 0 };
const SOUTH = { q: 0, r: 1 };
const SECOND = 10;

const assign = (structure: number, resource: ResourceId | null): Command => ({ type: 'assign', structure, resource });
const stores = (s: SimState, id: number) => structureById(s, id)!.stores;

test('a new yard settles on the first good that arrives, and takes no other', () => {
  const start = base(['smelter', WEST, { metal: 20 }], ['extractor', EAST], ['yard', HOME]);
  expect(stores(start, 3)).toBeNull();
  // Both have goods to bring: the oldest corridor decides.
  const s = run(link(link(start, 1, 3), 2, 3), 10 * SECOND);
  expect(stores(s, 3)).toBe('metal');
  expect(units(s, 3, 'metal')).toBe(15);
  expect(units(s, 3, 'scrap')).toBe(0);
  expect(s.corridors[1]).toMatchObject({ status: 'filtered', flow: 0 });
  expect(refusedGoods(s, s.corridors[1]!)).toEqual(['scrap']);
  const swapped = run(link(link(start, 2, 3), 1, 3), 10 * SECOND);
  expect(stores(swapped, 3)).toBe('scrap');
});

test('the first yard of a region stores scrap', () => {
  expect(stores(createInitialState(SEED), 1)).toBe('scrap');
});

test('a yard keeps its good when it runs empty, until the player changes it', () => {
  const start = link(base(['yard', HOME, { scrap: 5 }], ['smelter', WEST]), 1, 2);
  expect(reasonFor(start, assign(1, 'metal'))).toBe('Still holds 5 Scrap');
  expect(reasonFor(start, assign(1, null))).toBe('Still holds 5 Scrap');
  const empty = run(start, 10 * SECOND);
  expect(units(empty, 1, 'scrap')).toBe(0);
  expect(stores(empty, 1)).toBe('scrap');
  expect(stores(play(empty, assign(1, 'metal')), 1)).toBe('metal');
  expect(stores(play(empty, assign(1, null)), 1)).toBeNull();
  expect(reasonFor(empty, assign(1, 'slag'))).toBe('It cannot store that');
  expect(reasonFor(empty, assign(2, 'scrap'))).toBe('It cannot store that');
  expect(reasonFor(empty, assign(1, 'scrap'))).toBe('It does that already');
});

test('a corridor that would carry nothing is refused, with the reason', () => {
  const s = base(['yard', YARD, { scrap: 60 }], ['smelter', WEST], ['yard', HOME, { metal: 5 }]);
  expect(reasonFor(s, { type: 'link', from: 2, to: 1 })).toBe('This Storage Yard stores only Scrap');
  expect(reasonFor(s, { type: 'link', from: 3, to: 2 })).toBe('This Storage Yard stores only Components');
  expect(reasonFor(s, { type: 'link', from: 1, to: 3 })).toBe('This Storage Yard stores only Components');
});

test('a refund goes to the yard for that good, and is never lost without one', () => {
  const paid = (list: SimState): SimState => ({
    ...list,
    structures: list.structures.map((s) => (s.kind === 'smelter' ? { ...s, paid: { scrap: 30 * UNIT } } : s)),
  });
  const two = paid(base(['yard', YARD, { metal: 5 }], ['yard', HOME, { scrap: 5 }], ['smelter', WEST]));
  expect(units(play(two, { type: 'remove', structure: 3 }), 2, 'scrap')).toBe(35);

  const only = paid(base(['yard', YARD, { metal: 5 }], ['smelter', WEST]));
  const s = play(only, { type: 'remove', structure: 2 });
  expect(funds(s)).toEqual({ scrap: 30 * UNIT, metal: 5 * UNIT });
  expect(stores(s, 1)).toBe('metal');
  // It can be spent, for example on a yard of its own.
  expect(settle(play(s, { type: 'build', kind: 'yard', hex: HOME })).structures).toHaveLength(2);
});

test('the 30 scrap reserve never holds up waste clearing or a stalled base', () => {
  // Below the reserve, with a full smelter: free buildings and corridors still start.
  const start = banked(base(['yard', YARD, { scrap: 3 }], ['smelter', WEST, { scrap: 20, slag: 30 }]), 0);
  const s = settle(play(
    start, { type: 'build', kind: 'processor', hex: { q: -1, r: 1 } }, { type: 'link', from: 2, to: 3 },
  ));
  expect(funds(s).scrap).toBe(3 * UNIT);
  expect(units(run(s, 60 * SECOND), 3, 'slag')).toBeGreaterThan(0);
  // A smelter may drain a yard to nothing too.
  expect(units(run(link(s, 1, 2), 60 * SECOND), 1, 'scrap')).toBe(0);
});

test('what a yard stores survives a save', () => {
  const s = run(link(play(base(['extractor', EAST], ['yard', HOME], ['yard', WEST]), assign(3, 'metal')), 1, 2), 20);
  const { state } = deserialize(serialize(s, SEED));
  expect(state).toEqual(s);
  expect(state.structures.map((x) => x.stores)).toEqual([null, 'scrap', 'metal']);
  expect(run(state, 200)).toEqual(run(s, 200));
});
