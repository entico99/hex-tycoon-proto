import { expect, test } from 'vitest';
import {
  applyCommand, BACKPACK_UNITS, buildingAt, corridorValue, createInitialState, createRng, deserialize, entries, funds, hexesOf,
  isClaimed, openJobs, orderedJobs, serialize, STRUCTURES, structureById, structureDef, sumAmounts, UNIT, waitOf,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { banked, base, link, networked, play, reasonFor, run, SEED, settle } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const SCRAP = { q: 1, r: 0 };
const SCRAP2 = { q: 0, r: 1 };
const WEST = { q: -1, r: 0 };
const NEAR = { q: -1, r: 1 };

const build = (kind: StructureKind, hex: Axial, staged = false) => ({ type: 'build', kind, hex, staged }) as const;
const yard = (scrap: number, metal = 0) => base(['yard', YARD, { scrap, metal }]);
const cancelAll = (state: SimState): SimState => {
  for (let job = openJobs(state)[0]; job; job = openJobs(state)[0]) state = play(state, { type: 'cancel', job: job.id });
  return state;
};

// Pay on the click

test('every kind of order is refused without its price, names what is missing, and changes nothing', () => {
  const s = banked(link(base(['yard', YARD, { scrap: 1 }], ['yard', WEST], ['yard', SCRAP]), 1, 2), 10);
  const refused: [Command, string][] = [
    [build('smelter', HOME), 'Costs 30 Scrap. Missing: 29 Scrap'],
    [build('recycler', HOME), 'Costs 20 Components. Missing: 20 Components'],
    [{ type: 'link', from: 2, to: 3 }, 'Costs 2 Scrap. Missing: 1 Scrap'],
    [{ type: 'upgrade', corridor: 4 }, 'Costs 1 Components. Missing: 1 Components'],
    [{ type: 'relocate', structure: 2, hex: SCRAP2 }, 'Costs 1 Scrap. Missing: 1 Scrap'],
    [{ type: 'retool' }, 'Costs 40 Components. Missing: 40 Components'],
    [{ type: 'claim', hex: { q: 2, r: 0 } }, 'Costs 75 EU. Missing: 65 EU'],
  ];
  const poor = { ...s, structures: s.structures.map((x) => ({ ...x, stock: { scrap: 0, metal: 0 } })) };
  for (const [command, reason] of refused) {
    const from = command.type === 'relocate' ? poor : s;
    const copy = structuredClone(from);
    expect(applyCommand(from, command)).toEqual({ ok: false, reason, short: true });
    expect(from).toEqual(copy);
  }
});

test('an order is paid at once, so two of them never spend the same goods', () => {
  const s = play(yard(35), build('smelter', HOME));
  expect(funds(s).scrap).toBe(5 * UNIT);
  expect(s.jobs).toMatchObject([{ staged: false, paid: { scrap: 30 * UNIT } }]);
  expect(reasonFor(s, build('yard', WEST))).toBe('Costs 20 Scrap. Missing: 15 Scrap');
  const done = settle(s);
  expect(funds(done).scrap).toBe(5 * UNIT);
  expect(buildingAt(done, HOME)!.paid).toEqual({ scrap: 30 * UNIT });
});

test('a copied block is paid as a whole, or nothing is ordered', () => {
  const blueprint = {
    structures: [{ kind: 'yard', hex: HOME }, { kind: 'smelter', hex: { q: 1, r: 0 } }], links: [{ from: 1, to: 0 }],
  } as const;
  const stamp = { type: 'stamp', blueprint, hex: WEST } as const;
  expect(reasonFor(yard(50), stamp)).toBe('Costs 51 Scrap. Missing: 1 Scrap');
  const s = play(yard(51), stamp);
  expect(funds(s).scrap).toBe(0);
  expect(s.jobs).toHaveLength(3);
  expect(funds(cancelAll(s)).scrap).toBe(51 * UNIT);
  expect(settle(s).corridors).toHaveLength(1);
});

test('cancelling gives back everything, whether the job waits or is under way', () => {
  const start = banked(link(base(['yard', YARD, { scrap: 200, metal: 200 }], ['yard', WEST]), 1, 2), 200);
  const s = play(
    start, build('yard', HOME), { type: 'claim', hex: { q: 2, r: 0 } }, { type: 'link', from: 2, to: 4 },
    { type: 'upgrade', corridor: 3 }, { type: 'relocate', structure: 2, hex: NEAR }, { type: 'retool' },
  );
  const paid = sumAmounts(...s.jobs.map((j) => j.paid));
  expect(paid.scrap).toBeGreaterThan(20 * UNIT);
  expect(paid.metal).toBeGreaterThan(40 * UNIT);
  for (const state of [s, run(s, 1)]) {
    const back = cancelAll(state);
    expect(funds(back)).toEqual(funds(start));
    expect(back.expansion).toEqual(start.expansion);
  }
});

// Moves, and jobs priced for the new place

test('a link ordered before a move is counted in the price of the move', () => {
  const start = base(['yard', YARD, { scrap: 100 }], ['yard', WEST]);
  const s = play(start, { type: 'link', from: 1, to: 2 }, { type: 'relocate', structure: 2, hex: SCRAP2 });
  expect(s.jobs.map((j) => j.paid)).toEqual([{ scrap: UNIT }, { scrap: UNIT }]);
  // Moving it to the front takes the link along, because it was priced first.
  const first = play(play(s, build('processor', SCRAP)), { type: 'prioritize', job: 4 });
  expect(first.jobs.map((j) => j.type)).toEqual(['link', 'relocate', 'build']);
  expect(settle(first).corridors[0]!.paid).toEqual({ scrap: 2 * UNIT });
  // Without the link the move costs nothing after all.
  const alone = settle(play(s, { type: 'cancel', job: s.jobs[0]!.id }));
  expect(funds(alone).scrap).toBe(100 * UNIT);
});

test('cancelling a move takes along what was priced for the new place', () => {
  const start = base(['yard', YARD, { scrap: 100 }], ['yard', SCRAP2]);
  const s = play(start, { type: 'relocate', structure: 2, hex: WEST }, { type: 'link', from: 1, to: 2 }, build('yard', HOME));
  expect(s.jobs[1]!.paid).toEqual({ scrap: UNIT }); // from the old place it would be 2
  expect(waitOf(s, s.jobs[1]!)).toEqual({ type: 'earlier-job' });
  const left = play(s, { type: 'cancel', job: s.jobs[0]!.id });
  expect(left.jobs.map((j) => j.type)).toEqual(['build']);
  expect(funds(left).scrap).toBe(80 * UNIT);
});

// The plan

test('a plan costs nothing, and starts as far as the stock goes', () => {
  const plan = play(yard(45), build('smelter', HOME, true), build('yard', WEST, true), build('processor', NEAR, true));
  expect(funds(plan).scrap).toBe(45 * UNIT);
  const s = play(plan, { type: 'release' });
  expect(s.jobs.map((j) => ['kind' in j && j.kind, j.staged])).toEqual([['smelter', false], ['processor', false], ['yard', true]]);
  expect(funds(s).scrap).toBe(15 * UNIT);
  expect(applyCommand(s, { type: 'release' })).toEqual({ ok: false, reason: 'Costs 20 Scrap. Missing: 5 Scrap', short: true });
  expect(settle(s).jobs).toMatchObject([{ staged: true, paid: {} }]);
  expect(funds(play(s, { type: 'discard' })).scrap).toBe(15 * UNIT);
});

test('an order never leans on the plan', () => {
  const plan = play(yard(100), build('yard', WEST, true));
  const id = plan.jobs[0]!.id;
  expect(reasonFor(plan, { type: 'link', from: 1, to: id })).toBe('Start the plan first');
  expect(play(plan, { type: 'link', from: 1, to: id, staged: true }).jobs).toHaveLength(2);
  // An order goes ahead of the plan in the list.
  expect(play(plan, build('yard', HOME)).jobs.map((j) => j.staged)).toEqual([false, true]);
});

test('a plan never blocks an order: what it held in the same place gives way', () => {
  const start = link(base(['yard', YARD, { scrap: 200, metal: 200 }], ['yard', SCRAP]), 1, 2);
  const orders: Command[] = [
    build('processor', WEST), { type: 'claim', hex: { q: 2, r: 0 } }, { type: 'relocate', structure: 2, hex: NEAR },
    { type: 'upgrade', corridor: 3 }, { type: 'retool' },
  ];
  for (const order of orders) {
    const plan = play(start, { ...order, staged: true } as Command, build('depot', SCRAP2, true));
    const { state } = deserialize(serialize(plan, SEED));
    expect(state).toEqual(plan);
    const s = play(state, order);
    expect(s.jobs.map((j) => [j.type, j.staged])).toEqual([[order.type, false], ['build', true]]);
    expect(settle(s).jobs).toMatchObject([{ kind: 'depot', staged: true }]);
  }
  // A planned corridor keeps nobody off its way, and cannot start across what stands there now.
  const across = play(base(['yard', YARD, { scrap: 200 }], ['yard', SCRAP], ['yard', WEST]), { type: 'link', from: 2, to: 3, staged: true });
  const built = settle(play(across, build('depot', HOME)));
  expect(reasonFor(built, { type: 'release' })).toBe('Exploration Depot is in the way');
  expect(built.corridors).toEqual([]);
});

/** Whatever is paid, wherever it is now. */
const wealth = (s: SimState) => {
  const jobs = openJobs(s);
  const goods = sumAmounts(
    funds(s), ...s.structures.map((x) => x.paid), ...s.corridors.map((c) => c.paid), ...jobs.map((j) => j.paid),
  );
  return entries(goods);
};

test.each([1, 2, 3, 4, 5, 6])('random orders, run %s: goods are never made or lost, and every paid job gets done', (seed) => {
  const rng = createRng(seed);
  const pick = <T>(list: readonly T[]): T => list[rng.nextUint32() % list.length]!;
  let s = base(['yard', YARD, { scrap: 150, metal: 60 }], ['yard', WEST], ['yard', SCRAP]);
  const start = wealth(s);
  let [accepted, eu] = [0, s.expansion.bankedEu];
  for (let i = 0; i < 400; i++) {
    const land = hexesOf(s.map).filter((h) => isClaimed(s.map, h));
    const ids = [...s.structures.map((x) => x.id), ...s.jobs.map((j) => j.id)];
    const staged = rng.nextUint32() % 4 === 0;
    const spot = pick([...land, { q: 2, r: 0 }, { q: 2, r: -1 }, { q: -2, r: 1 }]);
    const commands: Command[] = [
      build('yard', spot, staged), build('processor', spot, staged), { type: 'claim', hex: spot, staged },
      { type: 'link', from: pick(ids), to: pick(ids), staged }, { type: 'link', from: pick(ids), to: pick(ids), staged },
      { type: 'relocate', structure: pick(ids), hex: spot, staged },
      { type: 'upgrade', corridor: pick([...s.corridors.map((c) => c.id), 0]), staged },
      { type: 'cancel', job: pick(ids) }, { type: 'prioritize', job: pick(ids) }, { type: 'release' },
      { type: 'remove', structure: pick(ids) }, { type: 'unlink', corridor: pick([...s.corridors.map((c) => c.id), 0]) },
    ];
    const result = applyCommand(s, pick(commands));
    if (result.ok) {
      s = result.state;
      accepted++;
    }
    if (rng.nextUint32() % 3 === 0) s = run(s, rng.nextUint32() % 25);
    expect(wealth(s)).toEqual(start);
    // An auto-save can come at any moment, whatever is ordered or planned.
    if (i % 5 === 0) expect(deserialize(serialize(s, SEED)).state).toEqual(s);
    for (const { job } of s.bots) {
      if (job) expect(job.carried).toBeLessThanOrEqual(BACKPACK_UNITS * UNIT);
    }
    for (const job of openJobs(s)) {
      if (job.staged) expect([job.paid, job.paidEu]).toEqual([{}, 0]);
      else if (job.type === 'claim') expect(job.paidEu).toBeGreaterThan(0);
      else if (job.type === 'build') expect(job.paid).toEqual(sumAmounts(...entries(structureDef(job.kind).cost).map(([r, n]) => ({ [r]: n * UNIT }))));
    }
    eu = Math.min(eu, s.expansion.bankedEu);
  }
  expect(accepted).toBeGreaterThan(60);
  expect(eu).toBeLessThan(1000 * UNIT);
  const done = settle(s);
  expect(orderedJobs(done)).toEqual([]);
  expect(wealth(done)).toEqual(start);
});

// Never stuck

test('a base with nothing at all recovers with a free extractor and a free link', () => {
  const s = settle(play(banked(yard(0), 0), build('extractor', SCRAP), { type: 'link', from: 2, to: 1 }));
  expect(s.corridors).toMatchObject([{ tier: 0, paid: {} }]);
  const later = run(s, 400);
  expect(funds(later).scrap).toBeGreaterThan(50 * UNIT);
  // From there on it can earn Components, and with them power.
  let next = settle(play(later, build('smelter', HOME), build('yard', WEST)));
  next = run(settle(play(run(next, 200), { type: 'link', from: 1, to: 4 }, { type: 'link', from: 4, to: 5 })), 200);
  expect(funds(next).metal).toBeGreaterThan(5 * UNIT);
  expect(applyCommand(next, build('pylon', NEAR))).toMatchObject({ ok: false, reason: 'Needs Power Network: claim 5 more hexes' });
  expect(applyCommand(networked(next), build('pylon', NEAR)).ok).toBe(true);
});

test('it recovers even if an extractor feeds something else and the only yard keeps Components', () => {
  let s = link(base(['yard', YARD, { metal: 3 }], ['extractor', SCRAP], ['smelter', HOME, { scrap: 20 }]), 2, 3);
  s = { ...s, structures: s.structures.map((x) => (x.id === 3 ? { ...x, paid: { scrap: 30 * UNIT } } : x)) };
  expect(reasonFor(s, { type: 'link', from: 2, to: 1 })).toBe('This Storage Yard stores only Components');
  s = play(s, { type: 'unlink', corridor: 4 });
  s = play(run(s, 1500), { type: 'remove', structure: 3 });
  s = settle(play(s, build('yard', WEST)));
  s = settle(play(s, { type: 'link', from: 2, to: s.structures.at(-1)!.id }));
  expect(s.corridors[0]!.paid).toEqual({});
  expect(run(s, 100).corridors[0]!.flow).toBeGreaterThan(0);
});

test('only the first link from an extractor to storage is free, and only that one', () => {
  const s = base(['yard', YARD, { scrap: 10 }], ['extractor', SCRAP], ['extractor', SCRAP2], ['smelter', NEAR], ['yard', WEST]);
  const paid = (state: SimState, from: number, to: number) => play(state, { type: 'link', from, to }).jobs.at(-1)!.paid;
  expect(paid(s, 2, 1)).toEqual({});
  expect(paid(s, 2, 4)).toEqual({ scrap: 2 * UNIT }); // not to storage
  expect(paid(s, 1, 4)).toEqual({ scrap: 2 * UNIT }); // not from an extractor
  const first = play(s, { type: 'link', from: 2, to: 1 });
  // Ordered or built, one is enough.
  for (const state of [first, settle(first)]) {
    expect(paid(state, 3, 1)).toEqual({ scrap: 2 * UNIT });
    expect(paid(state, 2, 5)).toEqual({ scrap: 2 * UNIT });
  }
  const built = settle(first);
  const freed = play(built, { type: 'unlink', corridor: built.corridors[0]!.id });
  expect(funds(freed)).toEqual(funds(built)); // nothing comes back for it
  expect(paid(freed, 3, 1)).toEqual({});
  // Making it better or longer has its normal price.
  expect(reasonFor(built, { type: 'upgrade', corridor: built.corridors[0]!.id })).toBe('Costs 2 Components. Missing: 2 Components');
  expect(paid(built, 3, 1)).toEqual(corridorValue(SCRAP2, YARD, 0));
});

// The Scrap ceiling

test('nothing beyond the Grinder costs Scrap', () => {
  const costsScrap = STRUCTURES.filter((s) => 'scrap' in s.cost).map((s) => s.label);
  expect(costsScrap).toEqual(['Grinder', 'Storage Yard', 'Exploration Depot']);
  expect(structureDef('extractor')).toMatchObject({ cost: {} });
  expect(structureDef('extractor').power).toBeUndefined();
});

test('the first buildings of a new region are affordable, and stay so in this order', () => {
  const s = play(createInitialState(SEED), build('extractor', SCRAP), { type: 'link', from: 2, to: 1 }, build('smelter', HOME), build('yard', WEST));
  expect(funds(s).scrap).toBe(10 * UNIT);
  expect(structureById(settle(s), 1)!.stores).toBe('scrap');
});
