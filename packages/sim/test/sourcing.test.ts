import { expect, test } from 'vitest';
import {
  applyCommand, buildingAt, claimHex, createInitialState, deserialize, equals, funds, goalOf, homeFor, isClaimed, missingGoods, newStructure,
  openJobs, PICKUP_MODES, PICKUP_ROLES, quoteJob, serialize, SOURCE_UNAVAILABLE, STRUCTURES, structureDef,
  totalOf, UNIT, waitOf,
} from '../src/index.ts';
import type { Axial, Command, PickupMode, SimState, StructureKind } from '../src/index.ts';
import { base, island, link, ownAll, play, reasonFor, run, SEED, settle, units } from './helpers.ts';

// Where construction gets its goods, and what the robot does with them (D45)

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const FIELD = { q: 1, r: 0 };
const WEST = { q: -1, r: 0 };
const NEAR = { q: -1, r: 1 };

const build = (kind: StructureKind, hex: Axial, staged = false) => ({ type: 'build', kind, hex, staged }) as const;
const pickup = (kind: StructureKind, mode: PickupMode) => ({ type: 'pickup', kind, mode }) as const;
const lay = (hex: Axial) => ({ type: 'lay', hex, in: 3, out: 0, channel: 'solids' }) as const;
const gather = (hex: Axial) => ({ type: 'gather', hex }) as const;
const from = (id: number | null, amount: number, resource = 'scrap') => ({ from: id, resource, amount: amount * UNIT });
const cancel = (s: SimState) => play(s, { type: 'cancel', job: openJobs(s)[0]!.id });
const bot = (s: SimState) => s.bots[0]!;

/** Runs until something is so. */
function until(state: SimState, isSo: (s: SimState) => boolean): SimState {
  for (let i = 0; i < 2000; i++) {
    if (isSo(state)) return state;
    state = run(state, 1);
  }
  return expect.unreachable('it never came to that');
}

// Sources

test('storage and machines that make goods for building have a role, and nothing else', () => {
  const roles = STRUCTURES.map(({ id }) => [id, structureDef(id).pickup]).filter(([, role]) => role);
  expect(roles).toEqual([
    ['extractor', 'buffer'], ['smelter', 'buffer'], ['yard', 'storage'], ['hub', 'storage'], ['recycler', 'buffer'],
    ['basalt', 'buffer'],
  ]);
  expect([PICKUP_ROLES, PICKUP_MODES]).toEqual([['storage', 'buffer'], ['allow', 'block']]);
});

test('storage comes first and then machines, the nearest first, and the quote is what gets set aside', () => {
  // The Extractor is right beside the site, and still last.
  const s = base(['extractor', FIELD, { scrap: 20 }], ['yard', { q: -2, r: 0 }, { scrap: 7 }], ['yard', YARD, { scrap: 15 }]);
  const all = ownAll(s);
  const plan = play(all, build('smelter', HOME, true));
  const quote = quoteJob(plan, plan.jobs[0]!);
  expect(quote).toMatchObject({ short: {}, leftOut: [], sources: [from(3, 15), from(2, 7), from(1, 8)] });
  const ordered = play(all, build('smelter', HOME));
  expect(ordered.jobs[0]!.sources).toEqual(quote.sources);
  expect([1, 2, 3].map((id) => units(ordered, id, 'scrap'))).toEqual([12, 0, 0]);
  const done = settle(ordered);
  expect(buildingAt(done, HOME)).toMatchObject({ kind: 'smelter', paid: { scrap: 30 * UNIT } });
});

test('a machine gives what it has made, never its input or waste', () => {
  const s = base(['smelter', WEST, { scrap: 20, metal: 20, slag: 10 }], ['yard', YARD]);
  expect(reasonFor(s, build('yard', HOME))).toBe('Costs 20 Scrap. Missing: 20 Scrap');
  const pump = { ...build('pump', NEAR) };
  expect(play(s, pump).jobs[0]!.sources).toEqual([from(1, 10, 'metal')]);
});

test('one trip can stop at several sources, and never takes more than a backpack', () => {
  const s = play(base(['yard', YARD, { scrap: 12 }], ['extractor', FIELD, { scrap: 20 }]), build('smelter', WEST));
  const loads: number[] = [];
  let last = 0;
  for (let at = run(s, 1); bot(at).job; at = run(at, 1)) {
    const now = totalOf(bot(at).job!.carried) / UNIT;
    if (now !== last) loads.push(now);
    last = now;
  }
  expect(loads).toEqual([12, 30, 0]);
});

test('a type that is switched off is never used, and the refusal says so', () => {
  const s = base(['yard', YARD, { scrap: 100 }], ['extractor', FIELD, { scrap: 12 }]);
  const off = play(s, pickup('yard', 'block'));
  expect(reasonFor(off, build('yard', HOME))).toBe(
    'Costs 20 Scrap. Missing: 8 Scrap. Not used: 100 Scrap in Storage Yard (build pickup is off)');
  expect(applyCommand(off, build('yard', HOME))).toMatchObject({ short: true });
  const none = play(off, pickup('extractor', 'block'));
  expect(reasonFor(none, build('yard', HOME))).toBe(
    'Costs 20 Scrap. Missing: 20 Scrap. Not used: 100 Scrap in Storage Yard (build pickup is off), 12 Scrap in Salvage Extractor (build pickup is off)');
  // A corridor piece is free and needs no source.
  expect(applyCommand(none, lay(HOME)).ok).toBe(true);
  expect(play(none, pickup('yard', 'allow'), build('yard', HOME)).jobs[0]!.sources).toEqual([from(1, 20)]);
});

test('the switch is for construction only, survives saving, and refuses what makes no sense', () => {
  const s = link(base(['yard', YARD, { scrap: 100 }], ['smelter', HOME]), 1, 2);
  const off = play(s, pickup('yard', 'block'));
  expect(run(off, 5).corridors[0]!.flow).toBeGreaterThan(0);
  expect(deserialize(serialize(off, SEED)).state).toEqual(off);
  expect(reasonFor(off, pickup('yard', 'block'))).toBe('It does that already');
  expect(reasonFor(off, pickup('depot', 'block'))).toBe('Nothing is ever fetched there');
});

test('goods that are set aside already are still fetched after the switch goes off', () => {
  const s = play(base(['yard', YARD, { scrap: 100 }]), build('yard', HOME), pickup('yard', 'block'));
  expect(buildingAt(settle(s), HOME)?.kind).toBe('yard');
});

test('a plan sets nothing aside, and starting it looks at sources again', () => {
  const plan = play(base(['yard', YARD, { scrap: 100 }]), build('yard', HOME, true));
  expect(plan.jobs[0]!.sources).toEqual([]);
  expect(reasonFor(play(plan, pickup('yard', 'block')), { type: 'release' })).toContain('build pickup is off');
  expect(play(plan, { type: 'release' }).jobs[0]!.sources).toEqual([from(1, 20)]);
});

// Claimed land

/** Land behind a ring of water, with a yard on it. */
const across = () => {
  const s = island({ 2: 'w' });
  const map = [{ q: 2, r: 0 }, { q: 3, r: 0 }, { q: 4, r: 0 }].reduce((m, hex) => claimHex(m, hex, []), s.map);
  return { ...s, map, nextId: 3, structures: [...s.structures, newStructure(2, 'yard', { q: 3, r: 0 }, { scrap: 100 })] };
};

test('a source that no claimed path joins to the site is never used, and the refusal says so', () => {
  const s = across();
  const poor = { ...s, structures: s.structures.map((x) => (x.id === 1 ? { ...x, stock: { scrap: 5 * UNIT, metal: 0 } } : x)) };
  expect(reasonFor(poor, build('yard', HOME))).toBe(
    'Costs 20 Scrap. Missing: 15 Scrap. Not used: 100 Scrap in Storage Yard (no claimed path)');
  expect(play(poor, build('yard', { q: 4, r: 0 })).jobs[0]!.sources).toEqual([from(2, 20)]);
});

test('a robot that unloads or gathers walks round unclaimed land, and lifts no fog', () => {
  // An arm of claimed land that bends back towards the start, with a Scrap Field at its end.
  const arm = [{ q: 2, r: 0 }, { q: 3, r: -1 }, { q: 4, r: -2 }, { q: 4, r: -3 }, { q: 3, r: -3 }];
  const land = island({ 3: 's' });
  const s = {
    ...land, structures: [newStructure(1, 'yard', YARD, { scrap: 100 })],
    map: arm.reduce((map, hex) => claimHex(map, hex, []), land.map),
  };
  const end = arm.at(-1)!;
  const carrying = cancel(until(play(s, build('smelter', end)), (x) => equals(bot(x).hex, arm[3]!)));
  expect(bot(carrying).cargo).toEqual({ scrap: 30 * UNIT });
  const unload = { type: 'unload', structure: 1, resource: 'scrap' } as const;
  for (const start of [play(carrying, unload), play(carrying, gather(end), unload)]) {
    const at = until(run(start, 1), (x) => {
      expect(isClaimed(s.map, bot(x).hex)).toBe(true);
      return !bot(x).next && !bot(x).job && totalOf(bot(x).cargo) === 0;
    });
    expect(at.map).toEqual(s.map);
    expect(bot(at).hex).toEqual(YARD);
  }
});

// Cancelling

test('a cancel before pickup puts the goods back where they were, also into a machine', () => {
  const start = base(['yard', YARD, { scrap: 10 }], ['smelter', WEST, { metal: 15 }], ['extractor', { q: 5, r: 0 }, { scrap: 0 }]);
  const s = play(start, build('pump', NEAR));
  expect(units(s, 2, 'metal')).toBe(5);
  expect(cancel(s).structures).toEqual(start.structures);
});

test('what does not fit back into its source goes to other storage', () => {
  const start = base(['yard', YARD, { scrap: 5 }], ['extractor', FIELD, { scrap: 20 }]);
  const s = play(start, build('yard', HOME));
  const full = { ...s, structures: s.structures.map((x) => (x.id === 2 ? { ...x, stock: { scrap: 18 * UNIT } } : x)) };
  const back = cancel(full);
  expect([units(back, 2, 'scrap'), units(back, 1, 'scrap')]).toEqual([20, 18 + 15 + 5 - 20]);
});

test('a cancel under way: the robot brings back what it carries, and it cannot be lost or spent twice (D55)', () => {
  const start = base(['yard', YARD, { scrap: 100 }]);
  const s = until(play(start, build('smelter', NEAR)), (x) => totalOf(bot(x).job?.carried ?? {}) > 0 && !equals(bot(x).hex, YARD));
  const back = cancel(s);
  expect(bot(back)).toMatchObject({ job: null, cargo: { scrap: 30 * UNIT } });
  expect(units(back, 1, 'scrap')).toBe(70);
  expect(funds(back).scrap).toBe(100 * UNIT);
  const saved = deserialize(serialize(back, SEED)).state;
  expect(saved).toEqual(back);
  expect(back.jobs).toMatchObject([{ type: 'unload', structure: 1, resource: 'scrap', amount: 30 * UNIT }]);
  const home = settle(back);
  expect(bot(home).cargo).toEqual({});
  expect(units(home, 1, 'scrap')).toBe(100);
  // The next order uses what is in the backpack before anything else.
  const next = play(back, build('smelter', NEAR));
  expect(next.jobs[0]!.sources).toEqual([from(null, 30)]);
  expect(buildingAt(settle(next), NEAR)!.paid).toEqual({ scrap: 30 * UNIT });
  expect(funds(settle(next)).scrap).toBe(70 * UNIT);
});

test('an order to unload goes to storage that keeps the good, and any other yard refuses it', () => {
  const s = ownAll(base(['yard', { q: -3, r: 0 }, { scrap: 100 }], ['yard', YARD, { metal: 5 }], ['hub', { q: 3, r: 0 }]));
  const back = cancel(until(play(s, build('yard', HOME)), (x) => totalOf(bot(x).job?.carried ?? {}) > 0));
  expect(homeFor(back, bot(back), 'scrap')?.id).toBe(1);
  expect(reasonFor(back, { type: 'unload', structure: 2, resource: 'scrap' })).toBe('This yard stores only Components');
  const home = settle(play(back, { type: 'unload', structure: 1, resource: 'scrap' }));
  expect(home.structures.map((x) => x.stock.scrap! / UNIT)).toEqual([100, 0, 0]);
});

test('without room anywhere the robot keeps its goods and works on, and can unload once there is room', () => {
  const s = base(['yard', YARD, { scrap: 200, metal: 5 }]);
  const holding = { ...s, bots: [{ ...bot(s), cargo: { scrap: 20 * UNIT } }] };
  const busy = settle(play(holding, build('processor', WEST)));
  expect([buildingAt(busy, WEST)?.kind, bot(busy).cargo]).toEqual(['processor', { scrap: 20 * UNIT }]);
  const unload = { type: 'unload', structure: 1, resource: 'scrap' } as const;
  expect(reasonFor(busy, unload)).toBe('No room for Scrap');
  const roomy = { ...busy, structures: busy.structures.map((x) => (x.id === 1 ? { ...x, stock: { ...x.stock, scrap: 50 * UNIT } } : x)) };
  expect(units(settle(roomy), 1, 'scrap')).toBe(50);
  expect(units(settle(play(roomy, unload)), 1, 'scrap')).toBe(70);
});

// A source that breaks

const active = (s: SimState) => until(s, (x) => bot(x).job !== null);

test('a source that goes away under way: the job takes others at once if they cover it', () => {
  const s = ownAll(base(['yard', WEST, { scrap: 100 }], ['yard', { q: 4, r: 0 }, { scrap: 100 }]));
  const going = active(play(s, build('smelter', { q: 3, r: 0 })));
  expect(goalOf(going, bot(going).job!)).toEqual({ q: 4, r: 0 });
  const gone = play(going, { type: 'remove', structure: 2 });
  expect(bot(gone).job!.sources).toEqual([from(1, 30)]);
  expect(units(gone, 1, 'scrap')).toBe(170);
  expect(buildingAt(settle(gone), { q: 3, r: 0 })?.kind).toBe('smelter');
});

test('without others it says "Source unavailable", blocks nothing, loses nothing, and goes on once there are goods', () => {
  // After the Extractor goes, its goods lie in a yard that is switched off.
  const s = base(['yard', YARD, { scrap: 0 }], ['extractor', { q: 1, r: 1 }, { scrap: 20 }]); // no power there
  const start = play(ownAll({ ...s, structures: s.structures.map((x) => (x.id === 1 ? { ...x, stores: 'scrap' as const } : x)) }),
    pickup('yard', 'block'), build('yard', WEST));
  const going = active(start);
  const gone = run(play(going, { type: 'remove', structure: 2 }), 10);
  expect(bot(gone).job).toBeNull();
  const [job] = gone.jobs;
  expect(waitOf(gone, job!)).toEqual({ type: 'blocked', reason: SOURCE_UNAVAILABLE });
  expect(missingGoods(job!)).toEqual({ scrap: 20 * UNIT });
  expect(funds(gone).scrap).toBe(20 * UNIT);
  expect(deserialize(serialize(gone, SEED)).state).toEqual(gone);
  const later = settle(play(gone, lay(HOME)));
  expect([later.pieces.length, buildingAt(later, WEST)]).toEqual([1, undefined]);
  // A cancel gives nothing back twice.
  expect(funds(cancel(later)).scrap).toBe(20 * UNIT);
  const done = settle(play(later, pickup('yard', 'allow')));
  expect(buildingAt(done, WEST)?.kind).toBe('yard');
  expect(funds(done).scrap).toBe(0);
});

test('what was brought before a source broke stays at the site, and comes back with a cancel', () => {
  const s = base(['yard', YARD, { scrap: 20 }], ['extractor', FIELD, { scrap: 10 }]);
  const ordered = play(s, build('smelter', WEST), pickup('yard', 'block'));
  // As if a full backpack had brought the first part.
  const start = { ...ordered, jobs: ordered.jobs.map((j) => ({ ...j, delivered: { scrap: 20 * UNIT }, sources: j.sources.slice(1) })) };
  const half = until(start, (x) => totalOf(bot(x).job?.delivered ?? {}) === 20 * UNIT && bot(x).job!.sources.length > 0);
  const gone = settle(play(half, { type: 'remove', structure: 2 }));
  const { delivered, sources, carried } = gone.jobs[0]!;
  expect([delivered, sources, carried]).toEqual([{ scrap: 20 * UNIT }, [], {}]);
  expect(waitOf(gone, gone.jobs[0]!)).toEqual({ type: 'blocked', reason: SOURCE_UNAVAILABLE });
  expect(funds(cancel(gone)).scrap).toBeGreaterThanOrEqual(30 * UNIT);
  const done = settle(play(gone, pickup('yard', 'allow')));
  expect(buildingAt(done, WEST)!.paid).toEqual({ scrap: 30 * UNIT });
});

test('goods set aside in a depot keep it from moving, and a yard from taking another good', () => {
  const s = base(['hub', WEST, { scrap: 20 }], ['yard', YARD, { scrap: 0 }]);
  const depot = play(s, build('yard', HOME));
  expect(units(depot, 1, 'scrap')).toBe(0);
  expect(reasonFor(depot, { type: 'relocate', structure: 1, hex: NEAR })).toBe('Must be empty first. Still holds 20 Scrap for an order');
  const yard = play(base(['yard', YARD, { scrap: 20 }]), build('yard', HOME));
  expect(reasonFor(yard, { type: 'assign', structure: 1, resource: 'metal' })).toBe('Still holds 20 Scrap for an order');
});

// Gathering by hand

test('the robot gathers Scrap by hand on a claimed Scrap Field and keeps it', () => {
  const s = base(['yard', YARD, { scrap: 0 }]);
  const done = settle(play(s, gather(FIELD)));
  expect([bot(done).hex, bot(done).cargo]).toEqual([FIELD, { scrap: 20 * UNIT }]);
  expect(units(done, 1, 'scrap')).toBe(0);
  expect(reasonFor(s, gather(HOME))).toBe('There is nothing to gather by hand here');
  expect(reasonFor(island({ 2: 's' }), gather({ q: 2, r: 0 }))).toBe('Claim this hex first');
  // A cancel halfway gives nothing.
  expect(funds(settle(cancel(run(play(s, gather(FIELD)), 50)))).scrap).toBe(0);
});

test('from nothing at all, not even a yard: gather, build the first yard from the backpack, and start the loop', () => {
  const start = createInitialState(1);
  expect([start.structures, funds(start)]).toEqual([[], {}]);
  let s: SimState = start;
  expect(reasonFor(s, build('yard', YARD))).toBe('Costs 20 Scrap. Missing: 20 Scrap');
  s = settle(play(s, gather(FIELD)), 1);
  expect(bot(s).cargo).toEqual({ scrap: 20 * UNIT });
  const both = settle(play(s, build('yard', YARD), gather(FIELD)), 1);
  expect(both.structures.map((x) => [x.kind, x.stock.scrap])).toEqual([['yard', 0]]);
  expect(bot(both).cargo).toEqual({ scrap: 20 * UNIT });
  // The first power is made by hand, too (D48): 60 Scrap become the 15 Components of a Crystal Focus.
  let lit = both;
  for (let i = 0; i < 3; i++) lit = settle(play(lit, gather(FIELD)), 1);
  for (let i = 0; i < 3; i++) lit = settle(play(lit, { type: 'grind', hex: HOME }), 1);
  lit = settle(play(lit, build('focus', HOME)), 1);
  const loop = run(settle(play(lit, build('extractor', { q: 1, r: -1 })), 1), 50, 1);
  expect(loop.structures).toHaveLength(3);
  const linked = play(loop, { type: 'link', from: buildingAt(loop, { q: 1, r: -1 })!.id, to: buildingAt(loop, YARD)!.id });
  expect(funds(run(linked, 300, 1)).scrap).toBeGreaterThan(funds(linked).scrap!);
});

test('without any storage a cancel keeps everything in the backpack', () => {
  const start = createInitialState(1);
  const s = play({ ...start, bots: [{ ...bot(start), cargo: { scrap: 20 * UNIT } }] }, build('yard', WEST));
  for (let at = run(s, 1, 1); bot(at).job; at = run(at, 1, 1)) expect(bot(cancel(at)).cargo).toEqual({ scrap: 20 * UNIT });
});

test('switches, cancels and sources that go away, in any order, never make or lose goods', () => {
  const gathered = (s: SimState) => {
    const all = [funds(s), ...s.structures.map((x) => x.paid), ...s.structures.filter((x) => x.kind === 'extractor').map((x) => x.stock),
      ...openJobs(s).flatMap((j) => [j.carried, j.delivered, ...j.sources.map((x) => ({ [x.resource]: x.amount }))])];
    return all.reduce((sum, a) => sum + totalOf(a), 0);
  };
  for (const seed of [1, 2, 3, 4]) {
    let s = base(['yard', YARD, { scrap: 60 }], ['extractor', { q: 5, r: 0 }, { scrap: 20 }], ['yard', NEAR, { scrap: 15 }]);
    s = ownAll(s);
    const total = gathered(s);
    let n = seed * 7919;
    const pick = (of: number) => (n = (n * 48271) % 2147483647) % of;
    const spots = [HOME, WEST, { q: 2, r: -1 }, { q: 3, r: 0 }, { q: 1, r: 1 }];
    for (let i = 0; i < 300; i++) {
      const ids = [...s.structures, ...openJobs(s)].map((x) => x.id);
      const commands: Command[] = [
        build('yard', spots[pick(5)]!), build('smelter', spots[pick(5)]!), { type: 'remove', structure: ids[pick(ids.length)]! },
        { type: 'cancel', job: ids[pick(ids.length)]! }, { type: 'relocate', structure: ids[pick(ids.length)]!, hex: spots[pick(5)]! },
        pickup((['yard', 'extractor', 'smelter'] as const)[pick(3)]!, PICKUP_MODES[pick(2)]!),
      ];
      const result = applyCommand(s, commands[pick(commands.length)]!);
      if (result.ok) s = result.state;
      s = run(s, pick(20));
      expect(gathered(s), `seed ${seed}, step ${i}`).toBe(total);
      if (i % 10 === 0) expect(deserialize(serialize(s, SEED)).state).toEqual(s);
    }
  }
});
