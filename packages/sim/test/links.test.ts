import { expect, test } from 'vitest';
import {
  applyCommand, buildingAt, funds, newBot, openJobs, structureById, UNIT, waitOf,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { banked, base, link, lit, play, reasonFor, run, settle, turned, units, via, researched, aimed } from './helpers.ts';

// Free links, and bays that join by themselves (D41)

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const EAST = { q: 1, r: 0 };
const BESIDE = { q: 1, r: -1 };
const WEST = { q: -1, r: 0 };
const SOUTH = { q: 0, r: 1 };
const NEAR = { q: -1, r: 1 };

const build = (kind: StructureKind, hex: Axial): Command => ({ type: 'build', kind, hex });
const order = (from: number, to: number, staged = false): Command => ({ type: 'link', from, to, staged });
const ends = (s: SimState) => s.corridors.map((c) => [c.from, c.to]);
/** The robot far from everything, so that only what needs no robot can happen soon. */
const alone = (s: SimState): SimState => ({ ...s, bots: s.bots.map((b) => ({ ...b, hex: { q: 12, r: 12 } })) });

test('links, longer corridors, upgrades and moves work with nothing in storage, and take nothing', () => {
  const start = banked(base(['yard', YARD], ['extractor', EAST], ['smelter', HOME], ['processor', SOUTH], ['yard', NEAR]), 0);
  let s = settle(play(researched(start, 'logistic-channel'), via(1, [WEST], NEAR)));
  expect(ends(s)).toEqual([[1, 5]]);
  for (const tier of [1, 2]) {
    s = settle(play(s, { type: 'upgrade', corridor: s.corridors[0]!.id }));
    expect(s.corridors[0]!.tier).toBe(tier);
  }
  s = settle(play(s, { type: 'unlink', corridor: s.corridors[0]!.id }, { type: 'relocate', structure: 5, hex: BESIDE }));
  expect(structureById(s, 5)!.hex).toEqual(BESIDE);
  for (const x of s.structures) expect(x.paid).toEqual({});
});

test('unlinking and linking again, over and over, neither makes nor loses anything', () => {
  let s = play(base(['yard', YARD, { scrap: 7, metal: 3 }], ['extractor', BESIDE]), order(2, 1));
  const held = funds(s);
  for (let i = 0; i < 100; i++) s = play(s, { type: 'unlink', corridor: s.corridors[0]!.id }, order(2, 1));
  expect(funds(s)).toEqual(held);
  expect(s.corridors).toHaveLength(1);
});

test('removing a building gives back its price and its goods, whatever corridors it had', () => {
  const start = base(['yard', YARD, { scrap: 100 }], ['yard', HOME, { scrap: 5 }], ['extractor', EAST]);
  const s = { ...start, structures: start.structures.map((x) => (x.id === 2 ? { ...x, paid: { scrap: 20 * UNIT } } : x)) };
  const plain = funds(play(s, { type: 'remove', structure: 2 }));
  expect(funds(play(link(link(s, 3, 2, 2), 1, 2, 1), { type: 'remove', structure: 2 }))).toEqual(plain);
  expect(plain.scrap).toBe(125 * UNIT);
});

test('buildings side by side link at once and without the robot, and only those link', () => {
  const s = alone(lit(base(['yard', YARD], ['extractor', BESIDE], ['yard', WEST], ['smelter', NEAR])));
  const near = play(s, order(2, 1));
  expect(ends(near)).toEqual([[2, 1]]);
  expect(openJobs(near)).toEqual([]);
  expect(near.bots).toEqual(s.bots);
  expect(units(run(near, 20), 1, 'scrap')).toBeGreaterThan(0);

  expect(reasonFor(s, order(2, 4))).toBe('They do not stand side by side. Lay a corridor between them');
});

test('beside a building on order, the bays join in the tick that it stands', () => {
  let s = play(base(['yard', YARD, { scrap: 100 }], ['extractor', EAST]), { type: 'place', kind: 'smelter', hex: HOME, facing: 0, connect: true });
  const links = s.jobs.filter((j) => j.type === 'link');
  expect(links.length).toBeGreaterThan(0);
  expect(links.map((j) => waitOf(s, j).type)).toEqual(links.map(() => 'earlier-job'));
  while (!buildingAt(s, HOME)) {
    expect(s.corridors).toEqual([]);
    s = run(s, 1);
  }
  expect(s.corridors).toHaveLength(links.length);
  expect(openJobs(s)).toEqual([]);
});

test('an unlinked pair stays unlinked, whatever is built, turned or moved next to it', () => {
  let s = play(turned(base(['yard', YARD, { scrap: 100, metal: 5 }], ['extractor', EAST], ['smelter', HOME]), 3, 0), order(2, 3));
  s = play(s, { type: 'unlink', corridor: s.corridors[0]!.id });
  // The yard was never unlinked, so a turn may link that one (D61).
  const around = play(s, { type: 'rotate', structure: 3, facing: 1 }, { type: 'rotate', structure: 3, facing: 0 });
  expect(around.corridors).toMatchObject([{ from: 1, to: 3 }]);
  s = settle(play(s, build('processor', WEST), { type: 'relocate', structure: 1, hex: NEAR }));
  expect(s.corridors).toEqual([]);
});

test('a planned link joins only once the plan starts', () => {
  const plan = play(base(['yard', YARD], ['extractor', BESIDE]), order(2, 1, true));
  expect(run(plan, 50).corridors).toEqual([]);
  expect(ends(play(plan, { type: 'release' }))).toEqual([[2, 1]]);
});

test('a link that counts on an earlier move waits for it, with one robot or two', () => {
  // They stand side by side now, and will again after the move.
  const start = base(['yard', YARD], ['yard', BESIDE]);
  for (const bots of [start.bots, [...start.bots, newBot(HOME)]]) {
    const s = play({ ...start, bots }, { type: 'relocate', structure: 2, hex: WEST }, order(1, 2));
    expect(s.corridors).toEqual([]);
    const done = settle(s);
    expect(ends(done)).toEqual([[1, 2]]);
    expect(done.jobs).toEqual([]);
  }
});

test('free links obey every rule for sides, single OUT and one way', () => {
  const s = turned(base(['yard', YARD], ['extractor', BESIDE], ['smelter', HOME], ['yard', WEST]), 3, 3);
  expect(reasonFor(s, order(2, 3))).toBe('Salvage Extractor (1,-1) has no port on its South-west side. Rotate it first');
  expect(reasonFor(aimed(s, 2, HOME), order(2, 3))).toBe('The North-east side of Grinder (0,0) is OUT. Rotate it first');
  const linked = play(s, order(2, 1));
  expect(reasonFor(linked, order(2, 3))).toMatch(/gives to one building only/);
  const pair = play(linked, order(1, 4));
  expect(reasonFor(pair, order(4, 1))).toBe('Already linked the other way. Corridors run one way');
  const forced = play(s, { type: 'side', structure: 1, side: 0, way: 'out' });
  expect(applyCommand(forced, order(2, 1))).toMatchObject({ ok: false, reason: expect.stringContaining('is forced OUT') });
});
