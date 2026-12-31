import { expect, test } from 'vitest';
import {
  applyCommand, claimEu, claimFrontier, DEPOSIT_LIMITS, DEPOSITS, depositAt,
  distance, distanceBudget, equals, euOf, EXPANSION, funds, hexesOf, isClaimed, isSeen,
  landFactor, neighbors, ORIGIN, purseOf, quoteJob, reveal, structureDef, settle as settleEu, strainOf, survey,
  terrainAt, TERRAINS, UNIT, UNREADABLE_SIGNAL, volumeFactor,
} from '../src/index.ts';
import type {
  Amounts, Axial, ExpansionConfig, GameMap, Purse, SimState, TerrainId,
} from '../src/index.ts';
import { banked, base, ownAll, play, reasonFor, run, settle, opened } from './helpers.ts';

const SEEDS = [0, 1, 7, 42, 12345, 0xffffffff];
const start = (seed = 7) => opened(seed).map;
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
  ...opened(7), map: flatMap(id), expansion: { claims, bankedEu: 0 },
});

/** Values of its own and no reserve, so that these tests are about the rule and not about the balance. */
const PLAIN: ExpansionConfig = {
  ...EXPANSION, values: [{ resource: 'scrap', eu: 1 }, { resource: 'metal', eu: 5, heavyPercent: 50 }],
};
const fill = (eu: number, held: Amounts, config = PLAIN) => {
  const { pays, short } = settleEu(eu, { bank: 0, held }, config);
  return { pays, short };
};
const UNITS = (scrap: number, metal: number) => ({ scrap: scrap * UNIT, metal: metal * UNIT });

// Layer 1: distance

test('distance: the first ring costs the base price, and it rises smoothly from there', () => {
  const budgets = Array.from({ length: 14 }, (_, i) => claimEu(flat(), east(i + 2)));
  expect(budgets[0]).toBe(50);
  const steps = budgets.slice(1).map((p, i) => p - budgets[i]!);
  // Smooth, not buckets: every step is larger than the one before it by the same amount.
  expect(steps[0]).toBe(86);
  steps.slice(1).forEach((step, i) => expect(step - steps[i]!).toBe(172));
  expect(distanceBudget(0)).toBe(distanceBudget(2));
});

test('distance: the direction does not matter', () => {
  const ring = hexesOf(flat().map).filter((h) => distance(ORIGIN, h) === 6);
  expect(new Set(ring.map((h) => claimEu(flat(), h))).size).toBe(1);
});

// Layer 2: volume

test('volume: rises with every claim, ever more slowly, and never goes flat in a region', () => {
  const at = (claims: number) => volumeFactor({ expansion: { claims, bankedEu: 0 } });
  const { max, half } = EXPANSION.volume;
  expect(at(0)).toBe(1000);
  expect(at(half)).toBe(1000 + max / 2);
  expect(at(25)).toBeGreaterThan(1250); // steeper than the old cap, and no end at 25
  for (let claims = 1; claims <= 569; claims++) {
    const step = at(claims) - at(claims - 1);
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThanOrEqual(15);
  }
  expect(at(1e6)).toBeLessThan(1000 + max);
});

test('scouting costs no EU and never changes a price', () => {
  const before = flat();
  const after = { ...before, map: reveal(before.map, ORIGIN, 40, []) };
  expect(hexesOf(after.map).every((h) => isSeen(after.map, h))).toBe(true);
  for (const hex of hexesOf(before.map)) expect(claimEu(after, hex)).toBe(claimEu(before, hex));
  const scout = play(before, { type: 'scout', hex: east(3) });
  expect(quoteJob(scout, scout.jobs[0]!)).toMatchObject({ eu: null, pays: {} });
  expect(settle(scout).expansion).toEqual(before.expansion);
});

// Layer 3: land

test('land: the terrain scales the price, and a deposit scales it on top', () => {
  for (const { id, claimPercent } of TERRAINS) {
    expect(claimEu(flat(id), east(2))).toBe(claimPercent / 2);
  }
  const { hex, map } = gated();
  const plain = terrainAt(map, hex)!.claimPercent;
  expect(landFactor({ ...opened(7), map }, hex)).toBe((plain * DEPOSITS[0].claimPercent) / 100);
});

// Settlement with goods, for when EXPANSION.storagePays is on (TBD 1)

test('settlement: the most valuable goods go first, cheaper ones fill the rest', () => {
  expect(fill(52, UNITS(100, 100))).toEqual({ pays: { metal: 10, scrap: 2 }, short: 0 });
  expect(fill(52, UNITS(100, 4))).toEqual({ pays: { metal: 4, scrap: 32 }, short: 0 });
  expect(fill(52, UNITS(100, 0))).toEqual({ pays: { scrap: 52 }, short: 0 });
});

test('settlement: without small change one more unit is taken, and what is missing is reported', () => {
  expect(fill(52, UNITS(1, 100))).toEqual({ pays: { metal: 11, scrap: 1 }, short: 0 });
  expect(fill(52, UNITS(10, 4))).toEqual({ pays: { metal: 4, scrap: 10 }, short: 22 });
  expect(fill(52, { scrap: 51.9 * UNIT })).toEqual({ pays: { scrap: 51 }, short: 1 }); // whole units only
});

test('settlement: always covers a budget that the stock is worth, and wastes less than one unit', () => {
  for (let eu = 1; eu < 60; eu++) {
    for (let scrap = 0; scrap < 8; scrap++) {
      for (let metal = 0; metal < 14; metal++) {
        const { pays, short } = fill(eu, UNITS(scrap, metal));
        const worth = scrap + 5 * metal;
        expect(short).toBe(Math.max(0, eu - worth));
        expect(euOf(pays, PLAIN)).toBeLessThan(eu - short + 5);
        expect(euOf(pays, PLAIN)).toBeGreaterThanOrEqual(eu - short);
      }
    }
  }
});

test('settlement: a claim leaves enough scrap to build with, so nobody gets stuck', () => {
  const kept = structureDef('smelter').cost.scrap!;
  expect(settleEu(50, { bank: 0, held: UNITS(60, 0) })).toMatchObject({ pays: { scrap: 60 - kept }, short: 50 - (60 - kept) });
  expect(settleEu(50, { bank: 0, held: UNITS(50 + kept, 0) })).toMatchObject({ pays: { scrap: 50 }, short: 0 });
  expect(settleEu(50, { bank: 0, held: UNITS(10, 10) })).toMatchObject({ pays: { metal: 5 }, short: 0 });
});

test('settlement: a later product only needs a value', () => {
  // Waste stands in for a manufactured good.
  const config: ExpansionConfig = {
    ...PLAIN, values: [...PLAIN.values, { resource: 'slag', eu: 40 }],
  };
  expect(fill(207, { ...UNITS(50, 50), slag: 4 * UNIT }, config)).toEqual({
    pays: { slag: 4, metal: 9, scrap: 2 }, short: 0,
  });
});

test('settlement: the bank goes first, and goods cover only what is missing', () => {
  const purse = { bank: 40.9 * UNIT, held: UNITS(100, 1) };
  expect(settleEu(50, purse, PLAIN)).toEqual({ fromBank: 40, pays: { metal: 1, scrap: 5 }, short: 0 });
  expect(settleEu(30, purse, PLAIN)).toEqual({ fromBank: 30, pays: {}, short: 0 });
});

test('claims draw on the bank only, unless the config says otherwise', () => {
  const state = banked(base(['yard', ORIGIN, { scrap: 200, metal: 200 }]), 20);
  expect(EXPANSION.storagePays).toBe(false);
  expect(purseOf(state)).toEqual({ bank: 20 * UNIT, held: {} });
  expect(purseOf(state, { ...EXPANSION, storagePays: true }).held).toEqual(UNITS(200, 200));
});

test('strain: half of the bank, or half of the metal, is heavy', () => {
  const strain = (eu: number, purse: Purse) => strainOf(settleEu(eu, purse, PLAIN), purse, PLAIN);
  const bank = (eu: number) => ({ bank: eu * UNIT, held: {} });
  expect([101, 100, 50, 49].map((eu) => strain(50, bank(eu)))).toEqual(['easy', 'heavy', 'heavy', 'short']);
  expect(strain(50, { bank: 0, held: UNITS(0, 21) })).toBe('easy');
  expect(strain(50, { bank: 0, held: UNITS(0, 20) })).toBe('heavy');
  expect(strain(50, { bank: 0, held: UNITS(50, 0) })).toBe('easy');
});

test('a claim takes its EU in one go when it is ordered, and gives them back when cancelled', () => {
  const owner = banked(base(['yard', ORIGIN, { scrap: 200, metal: 200 }]), 100);
  const hex = east(2);
  const eu = claimEu(owner, hex);
  const ordered = play(owner, { type: 'claim', hex });
  expect(ordered.expansion).toEqual({ claims: 0, bankedEu: (100 - eu) * UNIT });
  expect(play(ordered, { type: 'cancel', job: ordered.jobs[0]!.id }).expansion).toEqual(owner.expansion);
  const started = run(ordered, 1);
  const job = started.bots[0]!.job!;
  expect(job).toMatchObject({ paid: {}, paidEu: eu * UNIT });
  expect(started.expansion.bankedEu).toBe((100 - eu) * UNIT);
  expect(funds(started)).toEqual(funds(owner));
  expect(play(started, { type: 'cancel', job: job.id }).expansion).toEqual(owner.expansion);
  // Without enough EU it is refused, whatever is in storage.
  expect(reasonFor(banked(owner, eu - 1), { type: 'claim', hex })).toBe(`Costs ${eu} EU. Missing: 1 EU`);
});

test('claims ordered at once cost the same as one after the other', () => {
  const hexes = [east(2), east(3), { q: 3, r: -1 }, { q: 3, r: -2 }];
  const owner = base(['yard', ORIGIN]);
  const claims = hexes.map((hex) => ({ type: 'claim', hex }) as const);
  const atOnce = settle(play(owner, ...claims));
  const inTurn = claims.reduce((s, claim) => settle(play(s, claim)), owner);
  expect(atOnce.expansion).toEqual(inTurn.expansion);
  // The map shows the price that a tap would take.
  const next = claimFrontier(play(owner, ...claims))[0]!;
  expect(next.eu).toBe(claimEu(atOnce, next.hex));
});

test('the frontier is only land that can be claimed next', () => {
  const state = base(['yard', ORIGIN, { metal: 100 }]);
  const frontier = claimFrontier(state);
  expect(frontier).toHaveLength(18); // all around the first 15 hexes
  expect(frontier.every(({ hex }) => !isClaimed(state.map, hex) && neighbors(hex).some((n) => isClaimed(state.map, n)))).toBe(true);
  expect(frontier.every(({ hex, eu }) => eu === claimEu(state, hex))).toBe(true);
  // A claim in the queue leaves the frontier and opens what lies behind it.
  const next = claimFrontier(play(state, { type: 'claim', hex: east(2) })).map(({ hex }) => hex);
  expect(next).not.toContainEqual(east(2));
  expect(next).toContainEqual(east(3));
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

  const state = { ...base(['yard', ORIGIN, { metal: 200 }]), map: seen };
  expect(UNREADABLE_SIGNAL).toBe('Unreadable Signal');
  expect(reasonFor(state, { type: 'claim', hex })).toBe(UNREADABLE_SIGNAL);
});

test('a technology resolves signals only through a signal job, to what was always there', () => {
  const { map, hex } = gated();
  const before: SimState = ownAll({ ...opened(7), map: reveal(map, hex, 1, []) });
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

test('config can hide signals until better sensors scout the hex again', () => {
  const { map, hex } = gated();
  const hidden = reveal(map, hex, 1, [], 1);
  expect(survey(hidden, hex)).toEqual({ kind: 'fog' });
  for (const n of neighbors(hex)) if (terrainAt(map, n)) expect(survey(hidden, n).kind).toBe('known');
  expect(survey(reveal(hidden, hex, 0, ['improved-sensors'], 1), hex)).toEqual({ kind: 'unreadable' });
});

test('a readable deposit can be claimed', () => {
  const { map, hex } = gated();
  const beside = neighbors(hex).find((n) => terrainAt(map, n))!;
  let state: SimState = {
    ...banked(base(['yard', ORIGIN, { metal: 200 }]), 100_000),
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
