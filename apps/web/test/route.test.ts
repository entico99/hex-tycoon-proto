import {
  applyCommand, createInitialState, newStructure, openJobs, tick, type Axial, type Command, type SimState, type StructureKind,
} from '@hex/sim';
import { expect, test } from 'vitest';
import { inFrom, outTo, takesAt } from '../../../packages/sim/test/helpers.ts';
import { describePanel, NO_FOCUS, shownState, tapMode, type Mode } from '../src/panel.ts';
import { describeRoute, dragRoute, routeOrder, startRoute, type Route } from '../src/route.ts';

const SEED = 7;
const hex = (q: number, r: number): Axial => ({ q, r });

/** Open ash everywhere, all of it claimed, with these buildings. Ids go up from 1. */
function field(...list: [StructureKind, number, number][]): SimState {
  const start = createInitialState(SEED);
  const all = { terrain: 'a'.repeat(64), deposits: '.'.repeat(64), seen: '1'.repeat(64), claimed: '1'.repeat(64) };
  return {
    ...start, nextId: list.length + 1,
    map: { ...start.map, chunks: start.map.chunks.map((c) => ({ ...c, ...all })) },
    structures: list.map(([kind, q, r], i) => ({
      // Grinders take in from the south-east to the north, Extractors give out to the north-west, and Waste Processors take in from the south-east.
      ...newStructure(i + 1, kind, hex(q, r), {}), facing: kind === 'smelter' ? inFrom(0) : kind === 'extractor' ? outTo(3) : kind === 'processor' ? takesAt(0) : 0,
    })),
  };
}
const order = (state: SimState, command: Command | undefined): SimState => {
  const result = applyCommand(state, command ?? expect.unreachable());
  return result.ok ? result.state : expect.unreachable(result.reason);
};
const settle = (state: SimState): SimState => {
  for (let i = 0; i < 5000 && openJobs(state).length > 0; i++) state = tick(state, 100, SEED);
  return state;
};
/** Drags from the first hex over the others. */
function drag(state: SimState, from: Axial, ...over: Axial[]): Route {
  let route: Route = { mode: startRoute(state, null, from) ?? expect.unreachable() };
  for (const h of over) route = dragRoute(state, route.mode, h);
  return route;
}

/** An Extractor that gives out to the west, and a Grinder there. */
const PAIR = field(['extractor', 2, 0], ['smelter', -2, 0]);
const WAY = [hex(1, 0), hex(0, 0), hex(-1, 0)];

test('a drag from building to building gives the same order as clicking hex after hex', () => {
  const { mode, problem } = drag(PAIR, hex(2, 0), ...WAY, hex(-2, 0));
  expect(problem).toBeUndefined();
  expect(mode).toMatchObject({ hexes: WAY, end: hex(-2, 0) });
  let clicked: Mode = { type: 'link', from: 1 };
  for (const h of WAY) {
    const tap = tapMode(PAIR, clicked, h);
    clicked = tap.type === 'mode' ? tap.mode : expect.unreachable();
  }
  const last = tapMode(PAIR, clicked, hex(-2, 0));
  expect(last).toEqual({ type: 'command', command: routeOrder(PAIR, mode, false) });
  expect(settle(order(PAIR, routeOrder(PAIR, mode, false))).corridors).toMatchObject([{ from: 1, to: 2, pieces: { length: 3 } }]);
});

test('a fast mouse skips hexes, and the corridor fills them in', () => {
  expect(drag(PAIR, hex(2, 0), hex(-2, 0)).mode).toMatchObject({ hexes: WAY, end: hex(-2, 0) });
});

test('going back over the corridor takes it back, and the start clears it', () => {
  expect(drag(PAIR, hex(2, 0), ...WAY, hex(1, 0)).mode.hexes).toEqual([hex(1, 0)]);
  expect(drag(PAIR, hex(2, 0), ...WAY, hex(2, 0)).mode.hexes).toEqual([]);
  // Leaving a building again goes on without an end.
  const past = drag(PAIR, hex(2, 0), ...WAY, hex(-2, 0), hex(-1, 0)).mode;
  expect(past).toMatchObject({ hexes: WAY });
  expect(past.end).toBeUndefined();
});

test('a corner that is too sharp for a piece is cut, or refused where it cannot be (D64)', () => {
  const state = field(['yard', 3, 0], ['smelter', -2, 0]);
  const stocked = { ...state, structures: state.structures.map((s) => ({ ...s, stores: s.kind === 'yard' ? 'scrap' as const : null })) };
  // (1,0) to (0,1) to (0,0) turns back on itself. The corridor goes straight on instead.
  expect(drag(stocked, hex(3, 0), hex(2, 0), hex(1, 0), hex(0, 1), hex(0, 0)).mode.hexes).toEqual([hex(2, 0), hex(1, 0), hex(0, 0)]);
  // An Extractor gives out on one side only, so there is nothing to cut here.
  const tight = drag(PAIR, hex(2, 0), hex(1, 0), hex(1, 1));
  expect(tight).toMatchObject({ mode: { hexes: [hex(1, 0)] }, problem: 'Too sharp a turn. Go one hex further before you turn back' });
});

test('a hex that takes no piece keeps the corridor as it was, and says why', () => {
  const state = { ...PAIR, map: { ...PAIR.map, chunks: PAIR.map.chunks.map((c) => ({ ...c, claimed: c.claimed.replace(/1/g, '0') })) } };
  expect(drag(state, hex(2, 0), hex(1, 0))).toMatchObject({ mode: { hexes: [] }, problem: 'Claim this hex first' });
  const off = drag(PAIR, hex(2, 0), hex(1, 0), hex(99, 0));
  expect(off).toMatchObject({ mode: { hexes: [hex(1, 0)] }, problem: 'Outside the region' });
  expect(describeRoute(PAIR, off, hex(99, 0))).toEqual({ tooltip: null, refused: true });
});

test('an end that does not fit is refused with the reason of the sim, and nothing is ordered', () => {
  // The Grinder takes nothing in on its south side.
  const route = drag(PAIR, hex(2, 0), hex(1, 0), hex(0, 1), hex(-1, 1), hex(-2, 1), hex(-2, 0));
  expect(route.problem).toMatch(/Grinder.*OUT/);
  expect(route.mode.end).toBeUndefined();
  expect(routeOrder(PAIR, route.mode, false)).toBeUndefined();
  expect(describeRoute(PAIR, route, hex(-2, 0))).toMatchObject({ tooltip: { title: 'Not here', lines: [route.problem] }, refused: true });
});

test('a building that gives several kinds of goods takes the one that fits at the end', () => {
  const state = field(['smelter', 2, 0], ['processor', -1, 0], ['yard', 2, 3]);
  const waste = drag(state, hex(2, 0), hex(-1, 0));
  expect(routeOrder(state, waste.mode, false)).toMatchObject({ type: 'line', channel: 'waste' });
  expect(describeRoute(state, waste, hex(-1, 0)).tooltip).toEqual({
    title: 'Grinder → Basic Waste Processor', lines: ['2 pieces, Waste', 'Let go to build it'],
  });
  const goods = drag(state, hex(2, 0), hex(2, 3));
  expect(routeOrder(state, goods.mode, false)).toMatchObject({ type: 'line', channel: 'solids' });
});

test('side by side, a drag links at once and shows the link before', () => {
  const state = field(['extractor', 1, 0], ['smelter', 0, 0]);
  const { mode } = drag(state, hex(1, 0), hex(0, 0));
  expect(routeOrder(state, mode, false)).toMatchObject({ type: 'link', from: 1, to: 2 });
  expect(shownState(state, { ...NO_FOCUS, mode }).jobs).toMatchObject([{ type: 'link', staged: true }]);
  expect(order(state, routeOrder(state, mode, false)).corridors).toHaveLength(1);
});

test('the open end of a corridor can be dragged on, its other pieces cannot', () => {
  const state = settle(order(PAIR, { type: 'line', from: 1, hexes: WAY.slice(0, 2), end: null, channel: 'solids' }));
  expect(startRoute(state, null, hex(1, 0))).toBeNull();
  const { mode } = drag(state, hex(0, 0), hex(-1, 0), hex(-2, 0));
  const done = settle(order(state, routeOrder(state, mode, false)));
  expect(done.corridors).toMatchObject([{ from: 1, to: 2, pieces: { length: 3 } }]);
  // A corridor that runs has no open end.
  expect(startRoute(done, null, hex(-1, 0))).toBeNull();
});

test('a drag draws only from what gives something, and otherwise moves the map', () => {
  const state = field(['processor', 0, 0], ['smelter', 2, 0]);
  expect(startRoute(state, null, hex(0, 0))).toBeNull();
  expect(startRoute(state, null, hex(0, 1))).toBeNull();
  expect(startRoute(state, { type: 'claim' }, hex(2, 0))).toBeNull();
  // A drawing goes on from its last piece, with the goods that were chosen for it.
  const drawn: Mode = { type: 'link', from: 2, channel: 'waste', hexes: [hex(1, 0)] };
  expect(startRoute(state, drawn, hex(1, 0))).toEqual(drawn);
  expect(startRoute(state, drawn, hex(0, 1))).toBeNull();
});

test('a dragged corridor shows as a plan, up to its end', () => {
  const { mode } = drag(PAIR, hex(2, 0), hex(-2, 0));
  const shown = shownState(PAIR, { ...NO_FOCUS, mode });
  expect(shown.jobs.map((j) => [j.type, j.staged])).toEqual([['lay', true], ['lay', true], ['lay', true]]);
  expect(describePanel(PAIR, { ...NO_FOCUS, hex: hex(2, 0), mode }).view!.title).toMatch(/corridor/i);
});

test('a building beside a corridor of another one can still be linked and dragged from', () => {
  const state = settle(order(PAIR, routeOrder(PAIR, drag(PAIR, hex(2, 0), hex(-2, 0)).mode, false)));
  const mode = startRoute(state, null, hex(-2, 0))!;
  expect(describePanel(state, { ...NO_FOCUS, hex: hex(-2, 0), mode }).view!.title).toBe('New corridor');
  expect(dragRoute(state, mode, hex(-1, 0)).problem).toBe('A corridor lies there. It joins this building once its IN side faces it');
});
