import { expect, test } from 'vitest';
import {
  applyCommand, BACKPACK_SLOTS, buildingAt, createRng, deserialize, entries, funds, hexesOf,
  isClaimed, openJobs, orderedJobs, serialize, STRUCTURES, structureById, structureDef, sumAmounts, missingGoods, lessAmounts, slotsTaken, UNIT, waitOf,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { banked, base, link, lit, networked, play, reasonFor, run, SEED, settle, via, opened, researched, inFrom, outTo } from './helpers.ts';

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

test('every order with a price is refused without its price, names what is missing, and changes nothing', () => {
  const s = banked(link(base(['yard', YARD, { scrap: 1 }], ['yard', WEST], ['yard', SCRAP]), 1, 2), 10);
  const refused: [Command, string][] = [
    [build('smelter', HOME), 'Costs 30 Scrap. Missing: 29 Scrap'],
    [build('recycler', HOME), 'Costs 20 Components. Missing: 20 Components'],
    [{ type: 'retool' }, 'Costs 40 Components. Missing: 40 Components'],
    [{ type: 'claim', hex: { q: 2, r: 0 } }, 'Costs 75 EU. Missing: 65 EU'],
  ];
  for (const [command, reason] of refused) {
    const copy = structuredClone(s);
    expect(applyCommand(s, command)).toEqual({ ok: false, reason, short: true });
    expect(s).toEqual(copy);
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
    structures: [{ kind: 'yard', hex: HOME }, { kind: 'smelter', hex: { q: 1, r: 0 }, facing: inFrom(0) }], pieces: [], links: [{ from: 1, to: 0 }],
  } as const;
  const stamp = { type: 'stamp', blueprint, hex: WEST } as const;
  expect(reasonFor(yard(49), stamp)).toBe('Costs 50 Scrap. Missing: 1 Scrap');
  const s = play(yard(50), stamp);
  expect(funds(s).scrap).toBe(0);
  expect(s.jobs).toHaveLength(3);
  expect(funds(cancelAll(s)).scrap).toBe(50 * UNIT);
  expect(settle(s).corridors).toHaveLength(1);
});

test('cancelling gives back everything, whether the job waits or is under way', () => {
  const start = banked(researched(link(base(['yard', YARD, { scrap: 200, metal: 200 }], ['yard', WEST], ['pylon', { q: -1, r: -1 }]), 1, 2), 'logistic-channel'), 200);
  const s = play(
    start, build('yard', HOME), { type: 'claim', hex: { q: 2, r: 0 } }, { type: 'link', from: 2, to: 5 },
    { type: 'upgrade', corridor: 4 }, { type: 'relocate', structure: 3, hex: NEAR }, { type: 'retool' },
  );
  const paid = sumAmounts(...s.jobs.map((j) => j.paid));
  expect(paid).toEqual({ scrap: 20 * UNIT, metal: 40 * UNIT });
  for (const state of [s, run(s, 1)]) {
    const back = cancelAll(state);
    expect(funds(back)).toEqual(funds(start));
    expect(back.expansion).toEqual(start.expansion);
  }
});

// Moves, and jobs checked for the new place

test('a link that counts on an earlier move waits for it, and goes with it if it is cancelled', () => {
  const start = base(['yard', YARD, { scrap: 100 }], ['yard', SCRAP2]);
  const s = play(start, { type: 'relocate', structure: 2, hex: WEST }, { type: 'link', from: 1, to: 2 }, build('yard', HOME));
  expect(waitOf(s, s.jobs[1]!)).toEqual({ type: 'earlier-job' });
  const left = play(s, { type: 'cancel', job: s.jobs[0]!.id });
  expect(left.jobs.map((j) => j.type)).toEqual(['build']);
  expect(funds(left).scrap).toBe(80 * UNIT);
  expect(settle(s).corridors).toMatchObject([{ from: 1, to: 2 }]);
});

// The plan

test('a plan costs nothing, and starts as far as the stock goes', () => {
  const plan = play(yard(45, 5), build('smelter', HOME, true), build('yard', WEST, true), build('processor', NEAR, true));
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
  const start = researched(link(base(['yard', YARD, { scrap: 200, metal: 200 }], ['yard', SCRAP], ['yard', HOME]), 1, 2), 'logistic-channel');
  const orders: Command[] = [
    build('processor', WEST), { type: 'claim', hex: { q: 2, r: 0 } }, { type: 'relocate', structure: 3, hex: NEAR },
    { type: 'upgrade', corridor: 4 }, { type: 'retool' },
  ];
  for (const order of orders) {
    const plan = play(start, { ...order, staged: true } as Command, build('depot', SCRAP2, true));
    const { state } = deserialize(serialize(plan, SEED));
    expect(state).toEqual(plan);
    const s = play(state, order);
    expect(s.jobs.map((j) => [j.type, j.staged])).toEqual([[order.type, false], ['build', true]]);
    expect(settle(s).jobs).toMatchObject([{ kind: 'depot', staged: true }]);
  }
  // A planned piece gives way too, and what is left of its line stays a plan.
  const across = play(base(['yard', YARD, { scrap: 200 }], ['yard', SCRAP], ['yard', WEST]), { ...via(2, [HOME], WEST), staged: true } as Command);
  const built = settle(play(across, build('depot', HOME)));
  expect(built.jobs).toEqual([]);
  expect([built.pieces, built.corridors]).toEqual([[], []]);
});

/** Whatever is paid, wherever it is now. */
const wealth = (s: SimState) => {
  const jobs = openJobs(s);
  const goods = sumAmounts(
    funds(s), ...s.structures.map((x) => x.paid), ...jobs.map((j) => lessAmounts(j.paid, missingGoods(j))),
  );
  return entries(goods);
};

test.each([1, 2, 3, 4, 5, 6])('random orders, run %s: goods are never made or lost, and every paid job gets done', (seed) => {
  const rng = createRng(seed);
  const pick = <T>(list: readonly T[]): T => list[rng.nextUint32() % list.length]!;
  let s = researched(base(['yard', YARD, { scrap: 150, metal: 60 }], ['yard', WEST], ['yard', SCRAP]), 'logistic-channel');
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
      { type: 'lay', hex: spot, in: rng.nextUint32() % 6, out: rng.nextUint32() % 6, channel: 'solids', staged },
      { type: 'line', from: pick(ids), hexes: [spot], end: pick(land), channel: 'solids', staged },
      { type: 'lift', pieces: [pick([...s.pieces.map((p) => p.id), 0])] },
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
      if (job) expect(slotsTaken(job.carried)).toBeLessThanOrEqual(BACKPACK_SLOTS);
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

test('a base with nothing at all recovers: Scrap by hand, an extractor and a free link', () => {
  const empty = banked(yard(0), 0);
  expect(reasonFor(empty, build('extractor', SCRAP))).toBe('Costs 20 Scrap. Missing: 20 Scrap');
  const gathered = settle(play(lit(empty), { type: 'gather', hex: SCRAP }));
  const s = settle(play(gathered, { ...build('extractor', { q: 1, r: -1 }), facing: outTo(3) }, { type: 'link', from: gathered.nextId, to: 1 }));
  expect(s.corridors).toMatchObject([{ tier: 0 }]);
  const later = run(s, 400);
  expect(funds(later).scrap).toBeGreaterThan(50 * UNIT);
  // From there on it can earn Components, and with them power.
  let next = settle(play(later, { ...build('smelter', HOME), facing: inFrom(0) }, build('yard', WEST)));
  const [grinder, second] = [buildingAt(next, HOME)!.id, buildingAt(next, WEST)!.id];
  next = run(settle(play(run(next, 200), { type: 'link', from: 1, to: grinder }, { type: 'link', from: grinder, to: second })), 200);
  expect(funds(next).metal).toBeGreaterThan(5 * UNIT);
  expect(applyCommand(next, build('pylon', NEAR))).toMatchObject({ ok: false, reason: 'Needs Power Network: tap a heat vent first' });
  expect(applyCommand(networked(next), build('pylon', NEAR)).ok).toBe(true);
});

test('it recovers even if an extractor feeds something else and the only yard keeps Components', () => {
  let s = link(lit(base(['yard', YARD, { metal: 3 }], ['extractor', { q: 1, r: -1 }], ['smelter', HOME, { scrap: 20 }])), 2, 3);
  s = { ...s, structures: s.structures.map((x) => (x.id === 3 ? { ...x, paid: { scrap: 30 * UNIT } } : x)) };
  expect(reasonFor(s, { type: 'link', from: 2, to: 1 })).toBe('This Storage Yard stores only Components');
  s = play(s, { type: 'unlink', corridor: 4 });
  s = play(run(s, 1500), { type: 'remove', structure: 3 });
  s = settle(play(s, build('yard', HOME)));
  s = settle(play(s, { type: 'link', from: 2, to: buildingAt(s, HOME)!.id }));
  expect(run(s, 100).corridors[0]!.flow).toBeGreaterThan(0);
});

// The Scrap ceiling

test('nothing beyond the Grinder costs Scrap, and neither does the first power need Components (D58)', () => {
  const costsScrap = STRUCTURES.filter((s) => 'scrap' in s.cost).map((s) => s.label);
  expect(costsScrap).toEqual(['Salvage Extractor', 'Grinder', 'Storage Yard', 'Exploration Depot', 'Vent Clamp']);
});

test('no building is free', () => {
  for (const { label, cost } of STRUCTURES) expect(Object.values(cost).reduce((a, b) => a + b, 0), label).toBeGreaterThan(0);
});

test('the first buildings of a new region are affordable, and stay so in this order', () => {
  const s = play(opened(SEED), { ...build('extractor', { q: 1, r: -1 }), facing: outTo(3) }, { type: 'link', from: 2, to: 1 }, build('smelter', HOME));
  expect(funds(s).scrap).toBe(10 * UNIT);
  expect(structureById(settle(s), 1)!.stores).toBe('scrap');
});
