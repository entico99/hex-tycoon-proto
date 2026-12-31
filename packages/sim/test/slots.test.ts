import { expect, test } from 'vitest';
import {
  BACKPACK_SLOTS, buildingAt, createInitialState, deserialize, funds, HAND_GRIND, jobTicks, openJobs, packBeside, roomFor, serialize,
  slotsTaken, stacksOf, structureDef, UNIT, waitOf, YARD_SLOTS,
} from '../src/index.ts';
import type { Amounts, Axial, SimState, StructureKind } from '../src/index.ts';
import { base, opened, play, reasonFor, run, SEED, settle, units, seamed, plain } from './helpers.ts';

// Slots of the backpack and the yard, and grinding by hand (D48)

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const FIELD = { q: 1, r: 0 };
const FULL = 'The backpack is full and no storage has room';
const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;
const gather = { type: 'gather', hex: FIELD } as const;
const grind = { type: 'grind', hex: HOME } as const;

const holding = (state: SimState, units: Amounts): SimState => ({
  ...state,
  bots: [{ ...state.bots[0]!, cargo: Object.fromEntries(Object.entries(units).map(([id, n]) => [id, n * UNIT])) }],
});
const cargo = (s: SimState) => s.bots[0]!.cargo;
const cancel = (s: SimState) => play(s, { type: 'cancel', job: openJobs(s)[0]!.id });

test('a yard has as many slots as the robot, and still keeps one good', () => {
  expect([BACKPACK_SLOTS, YARD_SLOTS]).toEqual([4, 4]);
  expect([roomFor('yard', {}, 'scrap'), roomFor('yard', {}, 'metal')]).toEqual([200 * UNIT, 400 * UNIT]);
  expect(stacksOf('yard', { scrap: 60 * UNIT }).map((s) => s.amount / UNIT)).toEqual([50, 10, 0, 0]);
  const s = base(['yard', YARD, { scrap: 1 }]);
  expect(reasonFor(s, { type: 'assign', structure: 1, resource: 'metal' })).toBe('Still holds 1 Scrap');
  expect(structureDef('yard').singleItem).toBe(true);
});

test('without storage the robot gathers until its four slots are full', () => {
  let s = plain(createInitialState(SEED));
  for (let i = 1; i <= 10; i++) {
    s = settle(play(s, gather));
    expect(cargo(s)).toEqual({ scrap: i * 20 * UNIT });
  }
  const more = play(s, gather);
  expect(waitOf(more, more.jobs[0]!)).toEqual({ type: 'blocked', reason: FULL });
  expect(settle(more).jobs).toHaveLength(1);
  // An order makes room again.
  expect(settle(play(more, build('yard', YARD))).jobs).toEqual([]);
});

test('goods set aside in the backpack keep their slots, so a cancel never overfills it', () => {
  // The hex lies out of reach for now, so the yard waits while the robot goes on.
  let s = holding(plain(createInitialState(SEED)), { scrap: 200 });
  s = { ...s, jobs: play(s, build('yard', YARD)).jobs, bots: [{ ...s.bots[0]!, cargo: { scrap: 180 * UNIT } }], nextId: s.nextId + 1 };
  expect(packBeside(s, s.bots[0]!)).toEqual({ scrap: 200 * UNIT });
  const more = play(s, gather);
  expect(waitOf(more, more.jobs.at(-1)!)).toEqual({ type: 'blocked', reason: FULL });
  expect(cargo(play(s, { type: 'cancel', job: s.jobs[0]!.id }))).toEqual({ scrap: 200 * UNIT });
});

test('goods for a job share the slots with what the robot holds, at every moment', () => {
  // The only yard is full, so the robot cannot put its Scrap down.
  const s = holding(seamed(base(['yard', YARD, { scrap: 200 }], ['hub', { q: -1, r: 1 }, { metal: 600 }]), HOME), { scrap: 160 });
  const order = play(s, build('focus', HOME));
  // Four stacks of Scrap leave no slot for Components.
  expect(waitOf(order, order.jobs[0]!)).toEqual({ type: 'blocked', reason: FULL });
  expect(settle(order).jobs).toHaveLength(1);
  // Three do.
  let at = play(holding(s, { scrap: 150 }), build('focus', HOME));
  while (at.jobs.length + at.bots.filter((b) => b.job).length > 0) {
    at = run(at, 1);
    const [bot] = at.bots;
    expect(slotsTaken(packBeside(at, bot!)) + slotsTaken(bot!.job?.carried ?? {})).toBeLessThanOrEqual(BACKPACK_SLOTS);
    if (bot!.job) expect(cargo(cancel(at)).scrap).toBe(150 * UNIT);
  }
  expect(buildingAt(at, HOME)?.kind).toBe('focus');
});

test('a refund that fills the backpack on the way sends the job back to the queue, and never hangs the game', () => {
  const s = holding(seamed(base(['yard', YARD, { scrap: 200 }], ['hub', { q: -1, r: 1 }, { metal: 600 }]), HOME), { scrap: 150 });
  const going = run(play(s, build('focus', HOME)), 1);
  expect(going.bots[0]!.job).not.toBeNull();
  const full = { ...going, bots: [{ ...going.bots[0]!, cargo: { scrap: 220 * UNIT } }] };
  const later = run(full, 50);
  expect(later.bots[0]!.job).toBeNull();
  expect(waitOf(later, later.jobs[0]!)).toEqual({ type: 'blocked', reason: FULL });
  expect(cargo(cancel(later))).toEqual({ scrap: 220 * UNIT });
});

test('Water in a building that goes never lands in the backpack', () => {
  const s = base(['pump', { q: -1, r: 1 }, { water: 10 }]);
  expect(cargo(play(s, { type: 'remove', structure: 1 }))).toEqual({});
});

test('grinding by hand turns 20 Scrap into 5 Components, set aside and given back like any price', () => {
  const s = opened(SEED);
  const order = play(s, grind);
  expect(order.jobs[0]!.sources).toEqual([{ from: 1, resource: 'scrap', amount: 20 * UNIT }]);
  expect(funds(cancel(order))).toEqual(funds(s));
  expect(funds(settle(cancel(run(order, 40))))).toMatchObject({ scrap: 60 * UNIT });
  const done = settle(order);
  expect([units(done, 1, 'scrap'), funds(done).metal]).toEqual([40, 5 * UNIT]);
  // The only yard keeps Scrap, so they stay in the backpack, and pay for the next thing.
  expect(cargo(done)).toEqual({ metal: 5 * UNIT });
  expect(play(done, build('processor', HOME)).jobs[0]!.sources).toEqual([{ from: null, resource: 'metal', amount: 5 * UNIT }]);
  expect(reasonFor(base(['yard', YARD, { scrap: 19 }]), grind)).toBe('Costs 20 Scrap. Missing: 1 Scrap');
  expect(reasonFor(s, { ...grind, hex: { q: 2, r: 0 } })).toBe('Claim this hex first');
  expect(reasonFor(play(s, { type: 'pickup', kind: 'yard', mode: 'block' }), grind)).toMatch(/build pickup is off/);
});

test('by hand is always slower than a machine, and grinding also gives less, whatever the tools', () => {
  const s = play(opened(SEED), grind);
  const { recipe } = structureDef('smelter');
  const [scrap, metal] = [HAND_GRIND.takes.scrap, HAND_GRIND.makes.metal];
  expect(metal / scrap).toBeLessThan(recipe!.produces.metal! / recipe!.consumes.scrap!);
  const gathering = play(opened(SEED), gather);
  for (const tooling of [0, 1, 2]) {
    const seconds = (x: SimState) => jobTicks({ ...x, tooling }, x.jobs[0]!) / 10;
    expect(metal / seconds(s)).toBeLessThan(recipe!.produces.metal! / 1000);
    expect(20 / seconds(gathering)).toBeLessThan(structureDef('extractor').recipe!.produces.scrap! / 1000);
  }
});

test('grinding and full slots survive a save', () => {
  const s = run(play(holding(opened(SEED), { metal: 5 }), grind), 5);
  expect(deserialize(serialize(s, SEED)).state).toEqual(s);
});
