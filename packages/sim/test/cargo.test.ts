import { expect, test } from 'vitest';
import {
  applyCommand, BACKPACK_SLOTS, buildingAt, claimHex, deserialize, funds, openJobs, packSlots, serialize, slotsTaken, UNIT, waitOf,
} from '../src/index.ts';
import type { Amounts, Axial, ResourceId, SimState, StructureKind } from '../src/index.ts';
import { base, play, reasonFor, run, SEED, settle, units, seamed } from './helpers.ts';

// Goods stay on the robot until they are used, unloaded or in the way (D50)

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const WEST = { q: -1, r: 0 };
const NEAR = { q: -1, r: 1 };
const FIELD = { q: 1, r: 0 };
const grind = { type: 'grind', hex: HOME } as const;
const gather = { type: 'gather', hex: FIELD } as const;
const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;
const unload = (structure: number, resource: ResourceId) => ({ type: 'unload', structure, resource }) as const;
const cargo = (s: SimState) => s.bots[0]!.cargo;
const holding = (s: SimState, goods: Amounts): SimState => ({
  ...s, bots: [{ ...s.bots[0]!, cargo: Object.fromEntries(Object.entries(goods).map(([id, n]) => [id, n * UNIT])) }],
});

test('ground Components stay on the robot, also beside a yard that would take them', () => {
  const start = seamed(base(['yard', YARD, { scrap: 100 }], ['yard', WEST], ['hub', NEAR]), HOME);
  let s = start;
  for (let i = 1; i <= 3; i++) {
    s = settle(play(s, grind));
    expect(cargo(s)).toEqual({ metal: i * 5 * UNIT });
  }
  expect(run(s, 500).structures.map((x) => x.stock.metal)).toEqual([0, 0, 0]);
  // They pay for the next building from there.
  const order = play(s, build('focus', HOME));
  expect(order.jobs[0]!.sources).toEqual([{ from: null, resource: 'metal', amount: 15 * UNIT }]);
  expect(cargo(settle(order))).toEqual({});
});

test('an order to unload brings one good to the storage it names, and leaves the others', () => {
  const s = holding(base(['yard', YARD, { scrap: 100 }], ['yard', WEST], ['hub', NEAR]), { scrap: 30, metal: 15 });
  const done = settle(play(s, unload(2, 'metal')));
  expect([units(done, 2, 'metal'), cargo(done)]).toEqual([15, { scrap: 30 * UNIT }]);
  expect(done.structures[1]!.stores).toBe('metal');
  const both = settle(play(s, unload(3, 'scrap'), unload(3, 'metal')));
  expect([units(both, 3, 'scrap'), units(both, 3, 'metal'), cargo(both)]).toEqual([30, 15, {}]);
  expect(deserialize(serialize(play(s, unload(3, 'scrap')), SEED)).state).toEqual(play(s, unload(3, 'scrap')));
});

test('unloading is refused with the reason, and what does not fit stays on the robot', () => {
  const s = holding(base(['yard', YARD, { scrap: 190 }], ['smelter', WEST], ['hub', NEAR]), { scrap: 30, metal: 5 });
  expect(reasonFor(s, unload(1, 'metal'))).toBe('This yard stores only Scrap');
  expect(reasonFor(s, unload(2, 'metal'))).toBe('Grinder takes no Components');
  expect(reasonFor(s, unload(9, 'scrap'))).toBe('That structure is gone');
  expect(reasonFor(holding(s, {}), unload(1, 'scrap'))).toBe('The robot holds no free Scrap');
  expect(reasonFor(play(s, { type: 'relocate', structure: 3, hex: HOME }), unload(3, 'scrap'))).toBe('It has to stay empty until it is moved');
  const done = settle(play(s, unload(1, 'scrap')));
  expect([units(done, 1, 'scrap'), cargo(done)]).toEqual([200, { scrap: 20 * UNIT, metal: 5 * UNIT }]);
  expect(reasonFor(done, unload(1, 'scrap'))).toBe('No room for Scrap');
});

test('goods set aside for an order are not unloaded, and an unload order without goods left goes', () => {
  const s = holding(base(['yard', YARD], ['hub', NEAR]), { metal: 15 });
  const part = play(s, build('processor', WEST), unload(2, 'metal'));
  const done = settle(part);
  expect(buildingAt(done, WEST)?.kind).toBe('processor');
  expect([units(done, 2, 'metal'), cargo(done)]).toEqual([10, {}]);
  expect(openJobs(play(holding(s, { metal: 20 }), unload(2, 'metal'), build('recycler', WEST))).map((j) => j.type)).toEqual(['build']);
  // The first of two takes all there is.
  expect(openJobs(settle(play(s, unload(2, 'metal'), unload(1, 'metal'))))).toEqual([]);
});

test('a job that needs the room makes the robot put down just enough, Scrap first', () => {
  const s = holding(base(['yard', YARD], ['hub', NEAR]), { scrap: 150, metal: 95 });
  // Another 5 Components fit in their slot, so nothing moves.
  expect(cargo(settle(play(s, grind)))).toEqual({ scrap: 130 * UNIT, metal: 100 * UNIT });
  const full = holding(s, { scrap: 200 });
  const done = settle(play(full, gather));
  expect(cargo(done)).toEqual({ scrap: 20 * UNIT });
  expect(funds(done).scrap).toBe(220 * UNIT);
  const mixed = settle(play(holding(s, { scrap: 150, metal: 100 }), gather));
  expect(cargo(mixed)).toEqual({ scrap: 20 * UNIT, metal: 100 * UNIT });
});

test('goods that would fit nowhere block the job, and nothing is lost', () => {
  const s = holding(base(['yard', YARD, { scrap: 200 }]), { scrap: 200 });
  const order = play(s, gather);
  expect(waitOf(order, order.jobs[0]!)).toEqual({ type: 'blocked', reason: 'The backpack is full and no storage has room' });
  expect(funds(run(order, 300))).toMatchObject({ scrap: 400 * UNIT });
});

test('a robot that a scouting trip left outside its land still pays with what it holds', () => {
  const s = settle(play(holding(base(['yard', YARD]), { metal: 5 }), { type: 'scout', hex: { q: 3, r: 0 } }));
  expect([s.bots[0]!.hex, cargo(s)]).toEqual([{ q: 3, r: 0 }, { metal: 5 * UNIT }]);
  expect(buildingAt(settle(play(s, build('processor', WEST))), WEST)?.kind).toBe('processor');
  expect(units(settle(play(s, unload(1, 'metal'))), 1, 'metal')).toBe(5);
});

test('unloading needs claimed land between the robot and the storage (D39)', () => {
  const start = base(['yard', YARD], ['hub', { q: 5, r: 0 }]);
  const s = holding({ ...start, map: claimHex(start.map, { q: 5, r: 0 }, []) }, { scrap: 20 });
  expect(reasonFor(s, unload(2, 'scrap'))).toBe('No claimed path');
});

test('the slots show what is reserved, and never more than there are', () => {
  const s = holding(base(['yard', YARD], ['hub', NEAR]), { scrap: 60, metal: 15 });
  const slots = (x: SimState) => packSlots(x, x.bots[0]!).map((p) => [p.resource, p.amount / UNIT, p.reserved / UNIT]);
  expect(slots(s)).toEqual([['scrap', 50, 0], ['scrap', 10, 0], ['metal', 15, 0], [null, 0, 0]]);
  let at = play(s, build('smelter', WEST), build('processor', HOME));
  expect(slots(at)).toEqual([['scrap', 50, 30], ['scrap', 10, 0], ['metal', 15, 5], [null, 0, 0]]);
  for (let i = 0; i < 200; i++) {
    at = run(at, 1);
    expect(packSlots(at, at.bots[0]!)).toHaveLength(BACKPACK_SLOTS);
  }
  expect(slots(at)).toEqual([['scrap', 30, 0], ['metal', 10, 0], [null, 0, 0], [null, 0, 0]]);
});

test('any mix of work by hand, orders, unloading and cancels keeps goods and slots in order', () => {
  // 20 Scrap become 5 Components by hand, so Components count four times.
  const total = (s: SimState) => {
    const jobs = openJobs(s);
    const all = [funds(s), ...s.structures.map((x) => x.paid), ...jobs.flatMap((j) =>
      [j.carried, j.delivered, ...j.sources.map((x) => ({ [x.resource]: x.amount }))])];
    return all.reduce((sum, a) => sum + (a.scrap ?? 0) + 4 * (a.metal ?? 0), 0);
  };
  for (const seed of [1, 2, 3, 4, 5]) {
    let s = holding(base(['yard', YARD, { scrap: 120 }], ['yard', WEST, { metal: 60 }], ['hub', NEAR]), { scrap: 60 });
    let n = seed * 7919;
    const pick = (of: number) => (n = (n * 48271) % 2147483647) % of;
    let gathered = 0;
    const start = total(s);
    for (let i = 0; i < 400; i++) {
      const jobs = openJobs(s);
      const commands = [
        grind, gather, unload(1, 'scrap'), unload(2, 'metal'), unload(3, 'scrap'), unload(3, 'metal'),
        build('focus', HOME), build('smelter', HOME), ...(jobs.length > 0 ? [{ type: 'cancel', job: jobs[pick(jobs.length)]!.id } as const] : []),
        ...s.structures.filter((x) => x.hex === HOME || (x.hex.q === 0 && x.hex.r === 0)).map((x) => ({ type: 'remove', structure: x.id }) as const),
      ];
      const result = applyCommand(s, commands[pick(commands.length)]!);
      if (result.ok) s = result.state;
      for (let t = pick(60); t > 0; t--) {
        const before = s;
        s = run(s, 1);
        const was = before.bots[0]!.job;
        if (was?.type === 'gather' && s.bots[0]!.job?.id !== was.id) gathered += 20 * UNIT;
      }
      expect(total(s) - start - gathered, `seed ${seed}, step ${i}`).toBe(0);
      expect(slotsTaken(cargo(s))).toBeLessThanOrEqual(BACKPACK_SLOTS);
    }
    expect(gathered).toBeGreaterThan(0);
  }
});
