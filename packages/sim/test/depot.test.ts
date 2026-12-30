import { expect, test } from 'vitest';
import {
  claimEu, deserialize, EU_VALUES, funds, refusedGoods, reserveOf, resourceDef, serialize,
  structureById, structureDef, UNIT,
} from '../src/index.ts';
import type { Command, SimState } from '../src/index.ts';
import { banked, base as unlit, litBase as base, link, play, reasonFor, run, SEED, settle, units, opened } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const SCRAP = { q: 1, r: 0 };
const WEST = { q: -1, r: 0 };
const NEAR = { q: -1, r: 1 };
const SECOND = 10;

const eu = (state: SimState): number => state.expansion.bankedEu / UNIT;
const allow = (structure: number, resource: 'scrap' | 'metal' = 'metal', on = true): Command =>
  ({ type: 'filter', structure, resource, allow: on });
const empty = (state: SimState) => banked(state, 0);

test('a depot turns whatever a corridor brings into EU at once, and holds nothing', () => {
  const s = run(empty(link(base(['extractor', SCRAP], ['depot', HOME]), 1, 2)), 60 * SECOND);
  expect(s.corridors[0]!.status).toBe('limited'); // the depot itself never slows things down
  // The extractor finishes its first scrap before the corridor picks it up.
  expect(eu(s)).toBe(90);
  expect(structureById(s, 2)!.stock).toEqual({ scrap: 0, metal: 0 });
});

test('every good is worth its own EU', () => {
  const start = empty(base(['yard', YARD, { metal: 20 }], ['depot', HOME]));
  const s = run(link(start, 1, 2, 2), 5 * SECOND);
  expect(eu(s)).toBe(20 * 10);
  expect(funds(s).metal).toBe(0);
});

test('several depots work side by side into one bank', () => {
  const one = link(base(['extractor', SCRAP], ['depot', HOME], ['extractor', { q: 0, r: 1 }], ['depot', NEAR]), 1, 2);
  const both = link(one, 3, 4);
  expect(eu(run(empty(both), 30 * SECOND))).toBe(2 * eu(run(empty(one), 30 * SECOND)));
});

test('removing or moving a depot never costs EU, even with none left', () => {
  const s = run(link(base(['yard', YARD, { scrap: 200 }], ['depot', HOME]), 1, 2), 20 * SECOND);
  const before = s.expansion;
  expect(eu(s)).toBeGreaterThan(1000);
  const removed = play(s, { type: 'remove', structure: 2 });
  expect(removed.expansion).toEqual(before);
  expect(removed.structures.some((x) => x.kind === 'depot')).toBe(false);
  // The bank still pays for a claim.
  const claimed = settle(play(removed, { type: 'claim', hex: { q: 2, r: 0 } }));
  expect(claimed.expansion).toEqual({
    claims: 1, bankedEu: before.bankedEu - claimEu(removed, { q: 2, r: 0 }) * UNIT,
  });

  const order = play(s, allow(2, 'scrap', false), { type: 'relocate', structure: 2, hex: WEST });
  const moved = settle(order);
  expect(moved.expansion).toEqual(before);
  expect(structureById(moved, 2)).toMatchObject({ hex: WEST, refuses: ['scrap'] });
});

test('conversion cannot be undone: no refund ever returns the goods', () => {
  const start = empty(link(base(['yard', YARD, { scrap: 200 }], ['depot', HOME]), 1, 2));
  let s = run(start, 20 * SECOND);
  const [scrap, banks] = [funds(s).scrap!, eu(s)];
  expect(scrap + banks * UNIT).toBe(200 * UNIT);
  s = play(s, { type: 'unlink', corridor: 3 }, { type: 'remove', structure: 2 });
  expect(funds(s).scrap).toBe(scrap);
  expect(eu(s)).toBe(banks);
});

test('waste has no EU value and cannot reach a depot', () => {
  expect(EU_VALUES.filter((v) => resourceDef(v.resource).channel === 'waste')).toEqual([]);
  const slots = structureDef('depot').slots.map((s) => s.resource);
  expect(slots).toEqual(EU_VALUES.map((v) => v.resource));

  const start = empty(base(['smelter', WEST, { slag: 20 }], ['depot', HOME], ['yard', YARD], ['processor', NEAR]));
  const s = run(link(start, 1, 2), 10 * SECOND);
  expect(eu(s)).toBe(0);
  expect(units(s, 1, 'slag')).toBe(19); // only the trickle
  expect(reasonFor(s, { type: 'remove', structure: 1 })).toBe('Must be empty of Waste first');
  expect(reasonFor(s, { type: 'link', from: 4, to: 2 })).toMatch(/takes nothing/);
  expect(reasonFor(s, { type: 'filter', structure: 2, resource: 'slag', allow: true })).toMatch(/no filter/);
});

test('a new depot takes everything but waste, and the player can block a good', () => {
  const built = settle(play(opened(SEED), { type: 'build', kind: 'depot', hex: HOME }));
  expect(built.structures[1]!.refuses).toEqual([]);

  const start = empty(link(base(['yard', YARD, { metal: 50 }], ['depot', HOME]), 1, 2));
  expect(eu(run(start, 2 * SECOND))).toBe(30);
  const blocked = run(play(start, allow(2, 'metal', false)), 5 * SECOND);
  expect(eu(blocked)).toBe(0);
  expect(refusedGoods(blocked, blocked.corridors[0]!)).toEqual(['metal']);
  expect(blocked.corridors[0]).toMatchObject({ status: 'filtered', flow: 0 });

  const open = run(play(blocked, allow(2)), 2 * SECOND);
  expect(eu(open)).toBe(30);
  const closed = run(play(open, allow(2, 'metal', false)), 5 * SECOND);
  expect(eu(closed)).toBe(30);
  expect(reasonFor(open, allow(1))).toBe('It has no filter for that');
});

test('a yard keeps its 30 scrap from any number of depots, but not from other buildings', () => {
  const reserve = reserveOf('scrap');
  expect(reserve).toBe(30);
  let s = empty(base(
    ['yard', YARD, { scrap: 31 }], ['depot', HOME], ['depot', WEST], ['smelter', NEAR],
  ));
  s = run(link(link(s, 1, 2), 1, 3), 10 * SECOND);
  expect(units(s, 1, 'scrap')).toBe(reserve);
  expect(eu(s)).toBe(1);
  expect(s.corridors.map((c) => c.status)).toEqual(['idle', 'idle']);
  expect(units(run(link(s, 1, 4), 10 * SECOND), 1, 'scrap')).toBeLessThan(reserve);
});

test('the bank and the filters survive a save, and the game goes on the same', () => {
  const s = run(play(
    link(unlit(['yard', YARD, { scrap: 200, metal: 200 }], ['depot', HOME]), 1, 2), allow(2, 'metal', false),
    { type: 'claim', hex: { q: 2, r: 0 } },
  ), 7);
  expect(s.bots[0]!.job!.paidEu).toBeGreaterThan(0);
  const { state } = deserialize(serialize(s, SEED));
  expect(state).toEqual(s);
  expect(run(state, 300)).toEqual(run(s, 300));
});
