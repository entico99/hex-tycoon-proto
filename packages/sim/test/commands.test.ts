import { expect, test } from 'vitest';
import {
  applyCommand, CLAIM_PRICING, claimCost, claimGrowth, clearances, reveal, structureById, structureDef, TERRAINS, createInitialState, DIRECTIONS, distance, equals, funds, isClaimed, isSeen,
  neighbors, buildingAt, terrainAt, tick, UNIT,
} from '../src/index.ts';
import type { Axial, SimState } from '../src/index.ts';
import { base, link, play, reasonFor, run, SEED, units } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const SCRAP = { q: 1, r: 0 };
const FREE = { q: -1, r: 0 };
const NEXT_DOOR = { q: 2, r: 0 };

const rich = () => base(['beacon', HOME], ['yard', YARD, { scrap: 200, metal: 200 }]);

test('the whole loop: extract, smelt, store, spend to claim an adjacent hex', () => {
  let s = play(
    createInitialState(SEED),
    { type: 'build', kind: 'extractor', hex: SCRAP },
    { type: 'build', kind: 'smelter', hex: FREE },
  );
  s = run(s, 150);
  const at = (hex: Axial) => buildingAt(s, hex)!.id;
  s = play(
    s,
    { type: 'link', from: at(SCRAP), to: at(FREE) },
    { type: 'link', from: at(FREE), to: at(YARD) },
  );
  expect(reasonFor(s, { type: 'claim', hex: NEXT_DOOR })).toMatch(/more Metal/);
  s = run(s, 600);
  const cost = claimCost(s.map, NEXT_DOOR).metal!;
  const before = funds(s).metal!;
  expect(before).toBeGreaterThanOrEqual(cost * UNIT);
  s = play(s, { type: 'claim', hex: NEXT_DOOR });
  expect(funds(s).metal).toBe(before - cost * UNIT);
  expect(isClaimed(s.map, NEXT_DOOR)).toBe(false);
  s = run(s, 80);
  expect(isClaimed(s.map, NEXT_DOOR)).toBe(true);
  expect(isSeen(s.map, { q: 4, r: 0 })).toBe(true);
});

test('build: refusals', () => {
  const s = rich();
  const build = (hex: Axial, kind: 'extractor' | 'yard' = 'yard') =>
    reasonFor(s, { type: 'build', kind, hex });
  expect(build(NEXT_DOOR)).toBe('Claim this hex first');
  expect(build(YARD)).toBe('This hex is taken');
  expect(build({ q: 99, r: 0 })).toBe('Outside the region');
  const notScrap = DIRECTIONS.find((h) => terrainAt(s.map, h)!.id !== 'scrap' && !equals(h, YARD))!;
  expect(build(notScrap, 'extractor')).toMatch(/^Cannot stand on/);
  const queued = play(s, { type: 'build', kind: 'yard', hex: FREE });
  expect(reasonFor(queued, { type: 'build', kind: 'yard', hex: FREE })).toBe('This hex is taken');
  const poor = base(['yard', YARD, { scrap: 5 }]);
  expect(reasonFor(poor, { type: 'build', kind: 'yard', hex: FREE })).toBe('Needs 15 more Scrap');
});

test('claim: must be explored, touch your land and be near a beacon', () => {
  const s = rich();
  expect(reasonFor(s, { type: 'claim', hex: HOME })).toBe('Already yours');
  expect(reasonFor(s, { type: 'claim', hex: { q: 3, r: 0 } })).toBe('Must touch your land');
  expect(reasonFor(s, { type: 'claim', hex: { q: 6, r: 0 } })).toBe('Not explored yet');
  const claimEast = (state: SimState, q: number) =>
    run(play(state, { type: 'claim', hex: { q, r: 0 } }), 100);
  const edge = claimEast(claimEast(s, 2), 3);
  const beyond = { type: 'claim', hex: { q: 4, r: 0 } } as const;
  expect(reasonFor(edge, beyond)).toBe('Too far from a Claim Beacon');
  const extended = run(play(edge, { type: 'build', kind: 'beacon', hex: { q: 3, r: 0 } }), 100);
  expect(applyCommand(extended, beyond).ok).toBe(true);
});

test('a beacon shares its hex with one building, in either order', () => {
  const build = (kind: 'beacon' | 'yard', hex: Axial) => ({ type: 'build', kind, hex }) as const;
  const s = run(play(rich(), build('yard', HOME), build('beacon', FREE), build('yard', FREE)), 250);
  expect(s.structures.map((x) => x.kind).sort()).toEqual(
    ['beacon', 'beacon', 'yard', 'yard', 'yard'],
  );
  expect(buildingAt(s, HOME)?.kind).toBe('yard');
  for (const kind of ['beacon', 'yard'] as const) {
    expect(reasonFor(s, build(kind, FREE))).toBe('This hex is taken');
  }
});

test('a new beacon clears the fog as far as it reaches', () => {
  const s = run(play(rich(), { type: 'build', kind: 'beacon', hex: SCRAP }), 100);
  expect(isSeen(rich().map, { q: 4, r: 0 })).toBe(false);
  expect(isSeen(s.map, { q: 4, r: 0 })).toBe(true);
});

test('link: one channel, no duplicates, cost grows with length', () => {
  const s = base(
    ['yard', YARD, { scrap: 50 }], ['extractor', SCRAP], ['smelter', FREE], ['beacon', HOME],
  );
  const linked = play(s, { type: 'link', from: 2, to: 1 });
  expect(linked.corridors[0]).toMatchObject({ channel: 'solids', tier: 0 });
  expect(units(linked, 1, 'scrap')).toBe(50 - distance(SCRAP, YARD));
  expect(reasonFor(linked, { type: 'link', from: 2, to: 1 })).toBe('Already linked');
  expect(reasonFor(s, { type: 'link', from: 1, to: 2 })).toMatch(/takes nothing/);
  expect(reasonFor(s, { type: 'link', from: 1, to: 4 })).toMatch(/takes nothing/);
  expect(reasonFor(s, { type: 'link', from: 1, to: 1 })).toBe('Pick another structure');
  expect(reasonFor(s, { type: 'link', from: 1, to: 77 })).toBe('That structure is gone');
});

test('undoing returns everything that was paid', () => {
  const s = play(rich(), { type: 'build', kind: 'smelter', hex: FREE });
  expect(funds(play(s, { type: 'cancel', task: s.bot.tasks[0]!.id }))).toEqual(funds(rich()));

  const built = run(s, 100);
  const smelter = buildingAt(built, FREE)!.id;
  const linked = play(built, { type: 'link', from: smelter, to: 2 });
  const corridor = linked.corridors[0]!.id;
  const upgraded = play(
    linked, { type: 'upgrade', corridor }, { type: 'upgrade', corridor },
  );
  expect(reasonFor(upgraded, { type: 'upgrade', corridor })).toBe('Already the best tier');
  expect(funds(play(upgraded, { type: 'unlink', corridor }))).toEqual(funds(built));
  const removed = play(upgraded, { type: 'remove', structure: smelter });
  expect(funds(removed)).toEqual(funds(rich()));
  expect(removed.corridors).toEqual([]);
});

test('the last yard stays, and a removed yard hands over what it holds', () => {
  expect(reasonFor(rich(), { type: 'remove', structure: 2 })).toMatch(/at least one/);
  const two = base(['yard', YARD, { metal: 200 }], ['yard', FREE, { metal: 50 }]);
  expect(units(play(two, { type: 'remove', structure: 2 }), 1, 'metal')).toBe(250);
});

test('a building that holds waste stays until it is empty, and the estimate is right', () => {
  let s = link(
    base(
      ['yard', YARD, { scrap: 100 }], ['smelter', FREE, { scrap: 10, slag: 5 }],
      ['extractor', SCRAP],
    ),
    3, 2,
  );
  const remove = { type: 'remove', structure: 2 } as const;
  expect(reasonFor(s, remove)).toBe('Must be empty of Waste first');

  // Cut the supply. What is still in the input makes 2.5 more waste, and the trickle takes 0.1/s.
  s = play(s, { type: 'unlink', corridor: s.corridors[0]!.id });
  const eta = clearances(s, structureById(s, 2)!);
  expect(eta).toEqual([{ resource: 'slag', amount: 5 * UNIT, etaMs: 75_000 }]);
  expect(applyCommand(run(s, 749), remove).ok).toBe(false);
  expect(applyCommand(run(s, 750), remove).ok).toBe(true);
});

test('a processor in use is blocked too, a building that made no waste is not', () => {
  const s = base(['yard', YARD], ['processor', FREE, { slag: 3 }], ['smelter', SCRAP, { scrap: 9 }]);
  expect(reasonFor(s, { type: 'remove', structure: 2 })).toBe('Must be empty of Waste first');
  expect(clearances(s, structureById(s, 2)!)[0]!.etaMs).toBe(20_000);
  expect(applyCommand(s, { type: 'remove', structure: 3 }).ok).toBe(true);
});

test('claim price: terrain times growth per revealed hex, up to a cap', () => {
  const { map } = rich();
  expect(claimGrowth(map)).toBe(100);
  const percent = terrainAt(map, NEXT_DOOR)!.claimPercent;
  expect(claimCost(map, NEXT_DOOR)).toEqual({ metal: Math.ceil(percent / 10) });

  const scouted = reveal(map, { q: 5, r: 0 }, 1);
  const added = [{ q: 5, r: 0 }, ...neighbors({ q: 5, r: 0 })].filter((h) => !isSeen(map, h)).length;
  expect(added).toBeGreaterThan(0);
  expect(claimGrowth(scouted)).toBe(100 + added * CLAIM_PRICING.growthPercent);

  const everything = reveal(map, HOME, 40);
  expect(claimGrowth(everything)).toBe(CLAIM_PRICING.maxPercent);
  const capped = Math.ceil((percent * CLAIM_PRICING.maxPercent) / 1000);
  expect(claimCost(everything, NEXT_DOOR)).toEqual({ metal: capped });
  expect(claimGrowth(everything, { ...CLAIM_PRICING, counts: 'claimed', free: 7 })).toBe(100);
});

test('even the dearest claim fits in one yard', () => {
  const room = structureDef('yard').slots.find((s) => s.resource === 'metal')!.capacity;
  const dearest = Math.max(...TERRAINS.map((t) => t.claimPercent));
  const price = (CLAIM_PRICING.base.metal! * dearest * CLAIM_PRICING.maxPercent) / 10_000;
  expect(price).toBeLessThanOrEqual(room);
});

test('a refused or accepted command never changes its input', () => {
  const s = link(rich(), 2, 2);
  const copy = structuredClone(s);
  applyCommand(s, { type: 'build', kind: 'yard', hex: FREE });
  applyCommand(s, { type: 'build', kind: 'yard', hex: YARD });
  expect(s).toEqual(copy);
});

test('bot: walks edge by edge along a shortest path and lifts the fog', () => {
  const target = { q: 5, r: 4 };
  let s = play(createInitialState(SEED), { type: 'move', hex: target });
  const path = [s.bot.hex];
  for (let i = 0; i < 200 && s.bot.tasks.length > 0; i++) {
    s = tick(s, 100, SEED);
    if (!equals(s.bot.hex, path.at(-1)!)) path.push(s.bot.hex);
  }
  expect(path.at(-1)).toEqual(target);
  expect(path).toHaveLength(distance(HOME, target) + 1);
  path.slice(1).forEach((hex, i) => expect(distance(hex, path[i]!)).toBe(1));
  for (const hex of neighbors(target)) expect(isSeen(s.map, hex)).toBe(true);
});

test('bot: the seed decides between equally short paths', () => {
  const visited = (seed: number) => {
    let s = play(createInitialState(SEED), { type: 'move', hex: { q: 6, r: 6 } });
    const hexes: Axial[] = [];
    for (let i = 0; i < 200; i++) hexes.push((s = tick(s, 100, seed)).bot.hex);
    return JSON.stringify(hexes);
  };
  expect(visited(1)).toBe(visited(1));
  expect(new Set([1, 2, 3, 4, 5].map(visited)).size).toBeGreaterThan(1);
});

test('bot: the step size does not change how long walking and building take', () => {
  const start = play(rich(), { type: 'build', kind: 'yard', hex: FREE });
  const coarse = tick(start, 6000, SEED);
  let fine = start;
  for (let i = 0; i < 6000; i += 50) fine = tick(fine, 50, SEED);
  expect(coarse.bot).toEqual(fine.bot);
  expect(coarse.structures.length).toBe(3);
  expect(fine.structures.length).toBe(3);
});
