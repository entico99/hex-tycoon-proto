import { expect, test } from 'vitest';
import {
  applyCommand, buildingAt, claimCost, clearances, createInitialState, DIRECTIONS, distance, equals,
  funds, isClaimed, isSeen, reveal, structureById, structureCost, terrainAt, UNIT,
} from '../src/index.ts';
import type { Axial, SimState, StructureKind } from '../src/index.ts';
import { base, link, play, reasonFor, run, SEED, settle, units } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const SCRAP = { q: 1, r: 0 };
const FREE = { q: -1, r: 0 };
const NEXT_DOOR = { q: 2, r: 0 };

const rich = () => base(['beacon', HOME], ['yard', YARD, { scrap: 200, metal: 200 }]);
const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;
const claim = (hex: Axial) => ({ type: 'claim', hex }) as const;

test('the whole loop, ordered in one go: extract, smelt, store, spend to claim', () => {
  // Build jobs pass their ids on, so corridors can be ordered before anything stands.
  let s = play(
    createInitialState(SEED),
    build('extractor', SCRAP), // 3
    build('smelter', FREE), // 4
    { type: 'link', from: 3, to: 4 },
    { type: 'link', from: 4, to: 2 },
    claim(NEXT_DOOR),
  );
  s = run(s, 150);
  expect(s.corridors).toHaveLength(2);
  expect(s.jobs.map((j) => j.type)).toEqual(['claim']); // waits for metal
  const cost = claimCost(s, NEXT_DOOR).metal!;
  while (s.jobs.length > 0) {
    expect(funds(s).metal).toBeLessThan((cost + 1) * UNIT);
    s = run(s, 1);
  }
  expect(isClaimed(s.map, NEXT_DOOR)).toBe(false);
  s = settle(s);
  expect(isClaimed(s.map, NEXT_DOOR)).toBe(true);
  expect(isSeen(s.map, { q: 4, r: 0 })).toBe(true);
  expect(s.expansion).toEqual({ claims: 1, beacons: 0 });
});

test('build: refusals', () => {
  const s = rich();
  const refusal = (hex: Axial, kind: StructureKind = 'yard') => reasonFor(s, build(kind, hex));
  expect(refusal(NEXT_DOOR)).toBe('Claim this hex first');
  expect(refusal(YARD)).toBe('This hex is taken');
  expect(refusal({ q: 99, r: 0 })).toBe('Outside the region');
  const notScrap = DIRECTIONS.find((h) => terrainAt(s.map, h)!.id !== 'scrap' && !equals(h, YARD))!;
  expect(refusal(notScrap, 'extractor')).toMatch(/^Cannot stand on/);
  expect(reasonFor(play(s, build('yard', FREE)), build('yard', FREE))).toBe('This hex is taken');
});

test('claim: must be explored, touch your land and be near a beacon', () => {
  const s = rich();
  expect(reasonFor(s, claim(HOME))).toBe('Already yours');
  expect(reasonFor(s, claim({ q: 3, r: 0 }))).toBe('Must touch your land');
  expect(reasonFor(s, claim({ q: 6, r: 0 }))).toBe('Not explored yet');
  const edge = settle(play(s, claim(NEXT_DOOR), claim({ q: 3, r: 0 })));
  const beyond = claim({ q: 4, r: 0 });
  expect(reasonFor(edge, beyond)).toBe('Too far from a Claim Beacon');
  const extended = settle(play(edge, build('beacon', { q: 3, r: 0 })));
  expect(applyCommand(extended, beyond).ok).toBe(true);
});

test('a beacon shares its hex with one building, in either order', () => {
  const s = settle(play(rich(), build('yard', HOME), build('beacon', FREE), build('yard', FREE)));
  expect(s.structures.map((x) => x.kind).sort()).toEqual(
    ['beacon', 'beacon', 'yard', 'yard', 'yard'],
  );
  expect(buildingAt(s, HOME)?.kind).toBe('yard');
  for (const kind of ['beacon', 'yard'] as const) {
    expect(reasonFor(s, build(kind, FREE))).toBe('This hex is taken');
  }
});

test('a new beacon clears the fog as far as it reaches', () => {
  const s = settle(play(rich(), build('beacon', SCRAP)));
  expect(isSeen(rich().map, { q: 4, r: 0 })).toBe(false);
  expect(isSeen(s.map, { q: 4, r: 0 })).toBe(true);
});

test('link: one channel, no duplicates, cost grows with length', () => {
  const s = base(
    ['yard', YARD, { scrap: 50 }], ['extractor', SCRAP], ['smelter', FREE], ['beacon', HOME],
  );
  const ordered = play(s, { type: 'link', from: 2, to: 1 });
  expect(reasonFor(ordered, { type: 'link', from: 1, to: 2 })).toMatch(/takes nothing/);
  expect(reasonFor(ordered, { type: 'link', from: 2, to: 1 })).toBe('Already linked');
  const linked = settle(ordered);
  expect(linked.corridors[0]).toMatchObject({
    channel: 'solids', tier: 0, paid: { scrap: distance(SCRAP, YARD) * UNIT },
  });
  expect(reasonFor(linked, { type: 'link', from: 2, to: 1 })).toBe('Already linked');
  expect(reasonFor(s, { type: 'link', from: 1, to: 4 })).toMatch(/takes nothing/);
  expect(reasonFor(s, { type: 'link', from: 1, to: 1 })).toBe('Pick another structure');
  expect(reasonFor(s, { type: 'link', from: 1, to: 77 })).toBe('That structure is gone');
});

test('undoing returns everything that was paid', () => {
  const started = run(play(rich(), build('smelter', FREE)), 1);
  expect(funds(started).scrap).toBe(170 * UNIT);
  const job = started.bots[0]!.job!.id;
  expect(funds(play(started, { type: 'cancel', job }))).toEqual(funds(rich()));

  const built = settle(started);
  const smelter = buildingAt(built, FREE)!.id;
  let s = settle(play(built, { type: 'link', from: smelter, to: 2 }));
  const corridor = s.corridors[0]!.id;
  s = settle(play(s, { type: 'upgrade', corridor }));
  s = settle(play(s, { type: 'upgrade', corridor }));
  expect(s.corridors[0]!.tier).toBe(2);
  expect(reasonFor(s, { type: 'upgrade', corridor })).toBe('Already the best tier');
  expect(funds(play(s, { type: 'unlink', corridor }))).toEqual(funds(built));
  const removed = play(s, { type: 'remove', structure: smelter });
  expect(funds(removed)).toEqual(funds(rich()));
  expect(removed.corridors).toEqual([]);
});

test('the last yard stays, and a removed yard hands over what it holds', () => {
  expect(reasonFor(rich(), { type: 'remove', structure: 2 })).toMatch(/at least one/);
  const two = base(['yard', YARD, { metal: 200 }], ['yard', FREE, { metal: 50 }]);
  expect(units(play(two, { type: 'remove', structure: 2 }), 1, 'metal')).toBe(250);
});

const wasteful = () =>
  link(
    base(
      ['yard', YARD, { scrap: 100 }], ['smelter', FREE, { scrap: 10, slag: 5 }],
      ['extractor', SCRAP],
    ),
    3, 2,
  );

test('a building that holds waste stays until it is empty, and the estimate is right', () => {
  const remove = { type: 'remove', structure: 2 } as const;
  const move = { type: 'relocate', structure: 2, hex: HOME } as const;
  for (const command of [remove, move]) {
    expect(reasonFor(wasteful(), command)).toBe('Must be empty of Waste first');
  }
  // Cut the supply. What is still in the input makes 2.5 more waste, and the trickle takes 0.1/s.
  const s = play(wasteful(), { type: 'unlink', corridor: wasteful().corridors[0]!.id });
  expect(clearances(s, structureById(s, 2)!)).toEqual([
    { resource: 'slag', amount: 5 * UNIT, etaMs: 75_000 },
  ]);
  for (const command of [remove, move]) {
    expect(applyCommand(run(s, 749), command).ok).toBe(false);
    expect(applyCommand(run(s, 750), command).ok).toBe(true);
  }
});

test('a processor in use is blocked too, a building that made no waste is not', () => {
  const s = base(['yard', YARD], ['processor', FREE, { slag: 3 }], ['smelter', SCRAP, { scrap: 9 }]);
  expect(reasonFor(s, { type: 'remove', structure: 2 })).toBe('Must be empty of Waste first');
  expect(clearances(s, structureById(s, 2)!)[0]!.etaMs).toBe(20_000);
  expect(applyCommand(s, { type: 'remove', structure: 3 }).ok).toBe(true);
});

test('rebuilding a beacon never makes expansion cheaper, and refunds only what was paid', () => {
  const spot = { q: 1, r: -1 };
  let s: SimState = rich();
  const prices: number[] = [];
  for (let i = 0; i < 4; i++) {
    const before = funds(s).metal!;
    prices.push(structureCost(s, 'beacon', spot).metal!);
    s = settle(play(s, build('beacon', spot)));
    expect(s.expansion.beacons).toBe(i + 1);
    s = play(s, { type: 'remove', structure: s.structures.at(-1)!.id });
    expect(funds(s).metal).toBe(before);
    expect(s.expansion.beacons).toBe(i + 1);
  }
  expect(prices).toEqual([...prices].sort((a, b) => a - b));
  expect(claimCost(s, { q: 4, r: 0 }).metal!).toBeGreaterThanOrEqual(
    claimCost(rich(), { q: 4, r: 0 }).metal!,
  );
});

test('a refund does not depend on later prices', () => {
  const placed = settle(play(rich(), build('beacon', SCRAP)));
  const later: SimState = { ...placed, expansion: { claims: 500, beacons: 500 } };
  expect(structureCost(later, 'beacon', SCRAP).metal!).toBeGreaterThan(
    structureCost(rich(), 'beacon', SCRAP).metal!,
  );
  const id = placed.structures.at(-1)!.id;
  expect(funds(play(later, { type: 'remove', structure: id }))).toEqual(funds(rich()));
});

test('what came free with the region refunds nothing', () => {
  const s = createInitialState(SEED);
  expect(funds(play(s, { type: 'remove', structure: 1 }))).toEqual(funds(s));
});

test('a refused or accepted command never changes its input', () => {
  const s = { ...wasteful(), map: reveal(wasteful().map, HOME, 9, []) };
  const copy = structuredClone(s);
  applyCommand(s, build('yard', HOME));
  applyCommand(s, build('yard', YARD));
  applyCommand(s, { type: 'unlink', corridor: 4 });
  expect(s).toEqual(copy);
});
