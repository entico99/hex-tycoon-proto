import { expect, test } from 'vitest';
import {
  applyCommand, claimCost, countSeen, createInitialState, DEPOSIT_LIMITS, DEPOSITS, depositAt,
  distance, distanceTechs, equals, EXPANSION, expansionCost, hexesOf, isClaimed,
  landFactor, neighbors, ORIGIN, reveal, structureCost, structureDef, survey,
  terrainAt, TERRAINS, UNREADABLE_SIGNAL, volumeFactor,
} from '../src/index.ts';
import type { Axial, ExpansionConfig, GameMap, Material, SimState, TerrainId } from '../src/index.ts';
import { base, play, reasonFor, settle } from './helpers.ts';

const SEEDS = [0, 1, 7, 42, 12345, 0xffffffff];
const start = (seed = 7) => createInitialState(seed).map;
const east = (q: number): Axial => ({ q, r: 0 });

/** The same map with one terrain everywhere, so that only distance and exploring matter. */
const flatMap = (id: TerrainId): GameMap => {
  const { code } = TERRAINS.find((t) => t.id === id)!;
  const map = start();
  return {
    ...map,
    chunks: map.chunks.map((c) => ({
      ...c, terrain: code.repeat(64), deposits: '.'.repeat(64),
    })),
  };
};

const flat = (id: TerrainId = 'ash', claims = 0): SimState => ({
  ...createInitialState(7), map: flatMap(id), expansion: { claims, beacons: 0 },
});

// Layer 1: distance

test('distance: the first ring costs the base price, and it rises smoothly from there', () => {
  const prices = Array.from({ length: 14 }, (_, i) => claimCost(flat(), east(i + 2)).metal!);
  expect(prices[0]).toBe(10);
  const steps = prices.slice(1).map((p, i) => p - prices[i]!);
  for (const step of steps) expect(step).toBeGreaterThanOrEqual(0);
  expect(prices.at(-1)).toBeGreaterThan(2 * prices[0]!);
  // Smooth, not buckets: each step is about as large as the one before it.
  steps.slice(1).forEach((step, i) => expect(Math.abs(step - steps[i]!)).toBeLessThanOrEqual(1));
});

test('distance: the direction does not matter', () => {
  const ring = hexesOf(flat().map).filter((h) => distance(ORIGIN, h) === 6);
  expect(new Set(ring.map((h) => claimCost(flat(), h).metal)).size).toBe(1);
});

/** Stand-in for Phase 3: a second material that fades in, and a technology that is real. */
const LATE: ExpansionConfig = {
  ...EXPANSION,
  claim: [...EXPANSION.claim, { resource: 'scrap', from: 6, base: 0, linear: 100, quadratic: 0 }],
  techGates: [{ tech: 'electricity', from: 10, enforced: true }],
};

test('distance: a late material is absent nearby and phases in without a jump', () => {
  const scrap = [2, 6, 7, 8, 9].map((q) => claimCost(flat(), east(q), LATE).scrap ?? 0);
  expect(scrap).toEqual([0, 0, 1, 2, 3]);
  const late: Material = { resource: 'scrap', from: 6, base: 500, linear: 0, quadratic: 0 };
  expect(expansionCost(flat(), east(3), [late])).toEqual({});
});

test('distance: technology gates start at their distance, and the shipped one is only a stub', () => {
  expect(distanceTechs(east(9), LATE)).toEqual([]);
  expect(distanceTechs(east(10), LATE).map((g) => g.tech)).toEqual(['electricity']);
  // Nothing can unlock a technology yet, so an enforced gate would close off land for good.
  expect(EXPANSION.techGates.every((g) => !g.enforced)).toBe(true);
});

// Layer 2: volume

test('volume: a small factor per claim and beacon, up to a cap', () => {
  const { each, max } = EXPANSION.volume;
  expect(volumeFactor(flat())).toBe(1000);
  expect(volumeFactor(flat('ash', 3))).toBe(1000 + 3 * each);
  expect(volumeFactor({ ...flat(), expansion: { claims: 3, beacons: 2 } })).toBe(1000 + 5 * each);
  expect(volumeFactor(flat('ash', 9999))).toBe(1000 + max);
});

test('volume: scales the amount only, never what is needed', () => {
  const [before, after] = [flat(), flat('ash', 9999)];
  for (const hex of hexesOf(before.map)) {
    const [few, many] = [claimCost(before, hex, LATE), claimCost(after, hex, LATE)];
    expect(Object.keys(many)).toEqual(Object.keys(few));
    expect(many.metal!).toBeGreaterThanOrEqual(few.metal!);
    expect(many.metal!).toBeLessThanOrEqual(Math.ceil(few.metal! * 1.25) + 1); // rounding
  }
});

test('scouting never changes a price', () => {
  const before = flat();
  const after = { ...before, map: reveal(before.map, ORIGIN, 40, []) };
  expect(countSeen(after.map)).toBe(576);
  for (const hex of hexesOf(before.map)) {
    expect(claimCost(after, hex)).toEqual(claimCost(before, hex));
    expect(structureCost(after, 'beacon', hex)).toEqual(structureCost(before, 'beacon', hex));
  }
});

// Layer 3: land

test('land: the terrain scales the price', () => {
  for (const { id, claimPercent } of TERRAINS) {
    expect(claimCost(flat(id), east(2))).toEqual({ metal: claimPercent / 10 });
  }
});

test('land: a deposit scales the price on top of the terrain', () => {
  const { hex, map } = gated();
  const plain = terrainAt(map, hex)!.claimPercent;
  expect(landFactor({ ...createInitialState(7), map }, hex)).toBe((plain * DEPOSITS[0].claimPercent) / 100);
});

test('beacons use the same three layers', () => {
  const near = structureCost(flat(), 'beacon', ORIGIN).metal!;
  expect(near).toBe(20);
  expect(structureCost(flat(), 'beacon', east(8)).metal!).toBeGreaterThan(near);
  expect(structureCost(flat('scrap'), 'beacon', ORIGIN).metal!).toBe(30);
  expect(structureCost(flat(), 'yard', east(8))).toEqual(structureDef('yard').cost);
});

test('even the dearest claim fits in one yard', () => {
  const room = structureDef('yard').slots.find((s) => s.resource === 'metal')!.capacity;
  for (const seed of SEEDS) {
    const state = { ...createInitialState(seed), expansion: { claims: 9999, beacons: 0 } };
    const open = hexesOf(state.map).filter((h) => !depositAt(state.map, h));
    const dearest = Math.max(...open.map((h) => claimCost(state, h).metal!));
    expect(dearest).toBeLessThanOrEqual(room);
  }
});

// Deposits and Unreadable Signal

/** A region and one of its gated hexes. */
function gated(seed = 7): { map: GameMap; hex: Axial } {
  const map = start(seed);
  return { map, hex: hexesOf(map).find((h) => depositAt(map, h))! };
}

test.each(SEEDS)('seed %s: deposits are fixed, sparse, and never near the start', (seed) => {
  const map = start(seed);
  expect(start(seed)).toEqual(map);
  const hexes = hexesOf(map);
  const deposits = hexes.filter((h) => depositAt(map, h));
  expect(deposits.length).toBeGreaterThan(10);
  for (let ring = 0; ring <= 30; ring++) {
    const size = hexes.filter((h) => distance(ORIGIN, h) === ring).length;
    const count = deposits.filter((h) => distance(ORIGIN, h) === ring).length;
    const most = ring <= DEPOSIT_LIMITS.clearRadius ? 0 : DEPOSIT_LIMITS.maxPercentPerRing;
    expect(count * 100).toBeLessThanOrEqual(size * most);
  }
  for (const h of deposits) {
    expect(neighbors(h).some((n) => deposits.some((d) => equals(d, n)))).toBe(false);
  }
});

test.each(SEEDS)('seed %s: gated land never cuts off readable land', (seed) => {
  const map = start(seed);
  const open = new Set(
    hexesOf(map).filter((h) => !depositAt(map, h)).map((h) => `${h.q},${h.r}`),
  );
  const queue: Axial[] = [ORIGIN];
  open.delete('0,0');
  for (let hex = queue.pop(); hex; hex = queue.pop()) {
    for (const n of neighbors(hex)) if (open.delete(`${n.q},${n.r}`)) queue.push(n);
  }
  expect(open.size).toBe(0);
});

test('an unreadable signal gives nothing away and cannot be claimed', () => {
  const { map, hex } = gated();
  expect(survey(map, hex)).toEqual({ kind: 'fog' });
  const seen = reveal(map, hex, 1, []);
  expect(survey(seen, hex)).toEqual({ kind: 'unreadable' });
  for (const n of neighbors(hex)) if (terrainAt(map, n)) expect(survey(seen, n).kind).toBe('known');

  const beside = neighbors(hex)[0]!;
  const state = { ...base(['beacon', beside], ['yard', ORIGIN, { metal: 200 }]), map: seen };
  expect(UNREADABLE_SIGNAL).toBe('Unreadable Signal');
  expect(reasonFor(state, { type: 'claim', hex })).toBe(UNREADABLE_SIGNAL);
});

test('a technology resolves signals only through a signal job, to what was always there', () => {
  const { map, hex } = gated();
  const before: SimState = { ...createInitialState(7), map: reveal(map, hex, 1, []) };
  const signal = { type: 'signal', hex } as const;
  // The refusal says no more than the panel does.
  expect(reasonFor(before, signal)).toBe(UNREADABLE_SIGNAL);

  const unlocked: SimState = { ...before, techs: ['electricity'] };
  const passed = settle(play(unlocked, { type: 'scout', hex }));
  expect(survey(passed.map, hex).kind).toBe('unreadable');

  const read = settle(play(unlocked, signal));
  expect(survey(read.map, hex)).toEqual({
    kind: 'known', terrain: terrainAt(map, hex), deposit: DEPOSITS[0],
  });
  expect(read.map.chunks.map((c) => c.deposits)).toEqual(map.chunks.map((c) => c.deposits));
  expect(reasonFor(read, signal)).toBe('There is no signal here');

  // Known from the first look if the technology comes first, and never forgotten.
  const early = reveal(map, hex, 1, ['electricity']);
  expect(survey(early, hex)).toEqual(survey(read.map, hex));
  expect(survey(reveal(early, hex, 1, []), hex).kind).toBe('known');
});

test('a readable deposit can be claimed', () => {
  const { map, hex } = gated();
  const beside = neighbors(hex).find((n) => terrainAt(map, n))!;
  let state: SimState = {
    ...base(['beacon', beside], ['yard', ORIGIN, { metal: 200 }]),
    map: claimed(reveal(map, hex, 1, ['electricity']), beside),
    techs: ['electricity'],
  };
  expect(applyCommand(state, { type: 'claim', hex }).ok).toBe(true);
  state = settle(play(state, { type: 'claim', hex }));
  expect(isClaimed(state.map, hex)).toBe(true);
});

function claimed(map: GameMap, hex: Axial): GameMap {
  const i = hexesOf(map).findIndex((h) => equals(h, hex));
  return {
    ...map,
    chunks: map.chunks.map((c, n) =>
      n === Math.floor(i / 64)
        ? { ...c, claimed: c.claimed.slice(0, i % 64) + '1' + c.claimed.slice((i % 64) + 1) }
        : c,
    ),
  };
}
