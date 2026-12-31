import { expect, test } from 'vitest';
import {
  applyCommand, buildingAt, claimEu, clearances, DIRECTIONS, equals,
  funds, hasHaulPath, hexesOf, isClaimed, isSeen, neighbors, reveal, structureById, terrainAt, UNIT,
} from '../src/index.ts';
import type { Axial, SimState, StructureKind } from '../src/index.ts';
import { banked, base, link, lit, litBase, ownAll, play, reasonFor, run, SEED, settle, units, opened, researched, inFrom, outTo } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const SCRAP = { q: 1, r: 0 };
const FREE = { q: -1, r: 0 };
const NEXT_DOOR = { q: 2, r: 0 };

const rich = () => base(['yard', YARD, { scrap: 200, metal: 200 }]);
const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;
const claim = (hex: Axial) => ({ type: 'claim', hex }) as const;

test('the whole loop from the first 60 Scrap: extract, grind, convert, spend to claim', () => {
  // Build jobs pass their ids on, so corridors can be ordered before anything stands.
  let s = play(
    lit(opened(SEED)),
    { ...build('extractor', SCRAP), facing: outTo(3) }, // 2
    { type: 'build', kind: 'smelter', hex: HOME, facing: inFrom(0) }, // 3
    { type: 'link', from: 2, to: 3 },
  );
  // The last 10 Scrap are too little for a depot. The robot gathers the rest by hand.
  expect(reasonFor(s, build('depot', { q: -1, r: 1 }))).toBe('Costs 20 Scrap. Missing: 10 Scrap');
  s = settle(play(s, { type: 'gather', hex: { q: 0, r: 1 } }));
  s = settle(play(s, build('depot', { q: -1, r: 1 })));
  s = play(s, { type: 'link', from: 3, to: buildingAt(s, { q: -1, r: 1 })!.id });
  expect(reasonFor(s, claim(NEXT_DOOR))).toMatch(/^Costs 75 EU\. Missing: \d+ EU$/);
  s = run(s, 200);
  expect(s.corridors).toHaveLength(2);
  expect(s.jobs).toEqual([]);
  for (let i = 0; i < 1000 && !applyCommand(s, claim(NEXT_DOOR)).ok; i++) s = run(s, 1);
  s = settle(play(s, claim(NEXT_DOOR)));
  expect(isClaimed(s.map, NEXT_DOOR)).toBe(true);
  expect(isSeen(s.map, { q: 3, r: 0 })).toBe(true);
  expect(s.expansion.claims).toBe(1);
  expect(funds(s).scrap).toBeGreaterThan(0);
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

test('a pump goes on land next to water, and nothing stands on water', () => {
  const s = rich();
  const [shore, pond] = [{ q: -1, r: 1 }, { q: -2, r: 1 }];
  expect(reasonFor(s, build('pump', HOME))).toBe('Must stand next to Water');
  const built = settle(play(s, build('pump', shore)));
  const id = built.structures.at(-1)!.id;
  // It moves only to another place by the water.
  expect(reasonFor(built, { type: 'relocate', structure: id, hex: HOME })).toBe('Must stand next to Water');
  play(built, { type: 'relocate', structure: id, hex: { q: -1, r: 0 } });
  // Water can be claimed like any land, so it never walls off what lies behind it.
  const own = settle(play(banked(built, 1000), claim(pond)));
  expect(isClaimed(own.map, pond)).toBe(true);
  for (const kind of ['yard', 'pump', 'processor'] as const) {
    expect(reasonFor(own, build(kind, pond))).toBe('Cannot stand on Water');
  }
});

test('a pump order never gives away water that the player has not seen', () => {
  const s = ownAll(rich());
  const hidden = hexesOf(s.map).find((h) => !isSeen(s.map, h) && hasHaulPath(s, h) && neighbors(h).every((n) => !isSeen(s.map, n)) && neighbors(h).some((n) => terrainAt(s.map, n)?.id === 'water') && terrainAt(s.map, h)!.id !== 'water')!;
  expect(reasonFor(s, build('pump', hidden))).toBe('Must stand next to Water');
  expect(play({ ...s, map: reveal(s.map, hidden, 1, ['electricity']) }, build('pump', hidden)).jobs).toHaveLength(1);
});

test('claim: must be explored and touch your land, however far from the start', () => {
  const s = rich();
  expect(reasonFor(s, claim(HOME))).toBe('Already yours');
  expect(reasonFor(s, claim({ q: 3, r: 0 }))).toBe('Must touch your land');
  expect(reasonFor(s, claim({ q: 6, r: 0 }))).toBe('Not explored yet');
  const path = [2, 3, 4, 5, 6, 7].map((q) => ({ q, r: 0 }));
  let far = banked(s, 10_000);
  for (const hex of path) far = settle(play(far, claim(hex)));
  expect(path.every((hex) => isClaimed(far.map, hex))).toBe(true);
});

test('a hex holds one building', () => {
  const s = settle(play(rich(), build('yard', HOME)));
  expect(reasonFor(s, build('processor', HOME))).toBe('This hex is taken');
});

test('link: one channel, no duplicates, and no price', () => {
  const s = base(
    ['yard', YARD, { scrap: 50 }], ['extractor', SCRAP], ['smelter', HOME],
  );
  const ordered = play(s, { type: 'link', from: 2, to: 3 });
  expect(reasonFor(ordered, { type: 'link', from: 3, to: 2 })).toMatch(/takes nothing/);
  expect(reasonFor(ordered, { type: 'link', from: 2, to: 3 })).toBe('Already linked');
  const linked = settle(ordered);
  expect(linked.corridors[0]).toMatchObject({
    channel: 'solids', tier: 0,
  });
  expect(funds(linked)).toEqual(funds(s));
  expect(reasonFor(linked, { type: 'link', from: 2, to: 3 })).toBe('Already linked');
  expect(reasonFor(s, { type: 'link', from: 1, to: 2 })).toMatch(/takes nothing/);
  expect(reasonFor(s, { type: 'link', from: 1, to: 1 })).toBe('Pick another structure');
  expect(reasonFor(s, { type: 'link', from: 1, to: 77 })).toBe('That structure is gone');
});

test('undoing returns everything that was paid', () => {
  const start = researched(base(['yard', YARD, { scrap: 200 }], ['yard', HOME, { metal: 200 }]), 'logistic-channel');
  const started = run(play(start, { ...build('smelter', FREE), facing: inFrom(3) }), 1);
  expect(funds(started).scrap).toBe(170 * UNIT);
  const job = started.bots[0]!.job!.id;
  expect(funds(play(started, { type: 'cancel', job }))).toEqual(funds(start));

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
  expect(funds(removed)).toEqual(funds(start));
  expect(removed.corridors).toEqual([]);
});

test('the last yard stays, and a removed yard hands over what it holds', () => {
  expect(reasonFor(rich(), { type: 'remove', structure: 1 })).toMatch(/at least one/);
  const two = base(['yard', YARD, { metal: 200 }], ['yard', FREE, { metal: 50 }]);
  expect(units(play(two, { type: 'remove', structure: 2 }), 1, 'metal')).toBe(250);
});

const wasteful = () =>
  link(
    litBase(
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
    // The last of the smelting sours the land a little, so it takes a moment longer (D26).
    expect(applyCommand(run(s, 770), command).ok).toBe(true);
  }
});

test('a processor in use is blocked too, a building that made no waste is not', () => {
  const s = base(['yard', YARD], ['processor', FREE, { slag: 3 }], ['smelter', SCRAP, { scrap: 9 }]);
  expect(reasonFor(s, { type: 'remove', structure: 2 })).toBe('Must be empty of Waste first');
  // Its present speed counts, because it now runs on power (D40): a Focus keeps it at full speed here.
  const busy = { ...s, structures: s.structures.map((x) => (x.id === 2 ? { ...x, speed: 1000 } : x)) };
  expect(clearances(busy, structureById(busy, 2)!)[0]!.etaMs).toBe(1875);
  expect(clearances(s, structureById(s, 2)!)[0]!.etaMs).toBe(30_000);
  expect(applyCommand(s, { type: 'remove', structure: 3 }).ok).toBe(true);
});

test('building and removing never changes what a claim costs, and refunds what was paid', () => {
  let s: SimState = settle(play(rich(), claim(NEXT_DOOR)));
  const [before, price] = [funds(s), claimEu(s, { q: 3, r: 0 })];
  for (let i = 0; i < 4; i++) {
    s = settle(play(s, build('smelter', FREE)));
    s = play(s, { type: 'remove', structure: s.structures.at(-1)!.id });
    expect(s.expansion.claims).toBe(1);
    expect(claimEu(s, { q: 3, r: 0 })).toEqual(price);
    expect(funds(s)).toEqual(before);
  }
});

test('what came free with the region refunds only what it holds', () => {
  const s = settle(play(opened(SEED), build('yard', FREE)));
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
