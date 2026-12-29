import { expect, test } from 'vitest';
import {
  applyCommand, claimCost, countSeen, createInitialState, DEPOSIT_LIMITS, DEPOSITS, depositAt,
  distance, distanceTechs, equals, EXPANSION, expansionCost, exploredFactor, hexesOf, isClaimed,
  landFactor, neighbors, ORIGIN, reveal, START_SEEN, structureCost, structureDef, survey,
  terrainAt, TERRAINS, UNREADABLE_SIGNAL,
} from '../src/index.ts';
import type { Axial, ExpansionConfig, GameMap, Material, SimState, TerrainId } from '../src/index.ts';
import { base, play, reasonFor, run } from './helpers.ts';

const SEEDS = [0, 1, 7, 42, 12345, 0xffffffff];
const start = (seed = 7) => createInitialState(seed).map;
const east = (q: number): Axial => ({ q, r: 0 });

/** The same map with one terrain everywhere, so that only distance and exploring matter. */
const flat = (id: TerrainId = 'ash'): GameMap => {
  const { code } = TERRAINS.find((t) => t.id === id)!;
  const map = start();
  return {
    ...map,
    chunks: map.chunks.map((c) => ({
      ...c, terrain: code.repeat(64), deposits: '.'.repeat(64),
    })),
  };
};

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
  const ring = hexesOf(flat()).filter((h) => distance(ORIGIN, h) === 6);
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

// Layer 2: explored land

test('explored land: a small factor per hex, up to a cap', () => {
  const map = flat();
  expect(countSeen(map)).toBe(START_SEEN);
  expect(exploredFactor(map)).toBe(1000);
  const scouted = reveal(map, east(8), 1, []);
  expect(exploredFactor(scouted)).toBe(1000 + 7 * EXPANSION.explored.perHex);
  const all = reveal(map, ORIGIN, 40, []);
  expect(countSeen(all)).toBe(576);
  expect(exploredFactor(all)).toBe(1000 + EXPANSION.explored.max);
});

test('explored land: scales the amount only, never what is needed', () => {
  const [before, after] = [flat(), reveal(flat(), ORIGIN, 40, [])];
  for (const hex of hexesOf(before)) {
    const [few, many] = [claimCost(before, hex, LATE), claimCost(after, hex, LATE)];
    expect(Object.keys(many)).toEqual(Object.keys(few));
    expect(many.metal!).toBeGreaterThanOrEqual(few.metal!);
    expect(many.metal!).toBeLessThanOrEqual(Math.ceil(few.metal! * 1.25) + 1); // rounding
  }
});

test('explored land: scouting ten hexes barely moves a nearby claim, and not the first ring', () => {
  const map = flat();
  const scouted = reveal(reveal(map, east(8), 1, []), { q: 0, r: 8 }, 1, []);
  expect(countSeen(scouted) - countSeen(map)).toBeGreaterThanOrEqual(10);
  expect(claimCost(scouted, east(2))).toEqual(claimCost(map, east(2)));
  for (const q of [3, 4, 5]) {
    expect(claimCost(scouted, east(q)).metal! - claimCost(map, east(q)).metal!).toBeLessThanOrEqual(1);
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
  expect(landFactor(map, hex)).toBe((plain * DEPOSITS[0].claimPercent) / 100);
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
    const map = reveal(start(seed), ORIGIN, 40, []);
    const dearest = Math.max(
      ...hexesOf(map).filter((h) => !depositAt(map, h)).map((h) => claimCost(map, h).metal!),
    );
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

test('a technology resolves signals only when they are scanned again, to what was always there', () => {
  const { map, hex } = gated();
  const before: SimState = {
    ...base(['beacon', ORIGIN], ['yard', { q: 0, r: -1 }, { metal: 200 }]),
    map: reveal(map, hex, 1, []),
    bot: { hex, next: null, stepMs: 0, tasks: [] },
  };
  const unlocked: SimState = { ...before, techs: ['electricity'] };
  expect(survey(run(unlocked, 50).map, hex).kind).toBe('unreadable');

  // The bot is already there: being sent again is enough.
  const rescan = { type: 'move', hex } as const;
  const read = run(play(unlocked, rescan), 1);
  expect(survey(read.map, hex)).toEqual({
    kind: 'known', terrain: terrainAt(map, hex), deposit: DEPOSITS[0],
  });
  expect(read.map.chunks.map((c) => c.deposits)).toEqual(map.chunks.map((c) => c.deposits));
  expect(survey(run(play(before, rescan), 1).map, hex).kind).toBe('unreadable');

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
  state = run(play(state, { type: 'claim', hex }), 400);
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
