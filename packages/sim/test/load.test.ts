import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  applyCommand, BACKPACK_SLOTS, buildingAt, claimHex, deserialize, funds, loadAmount, openJobs, packSlots, SAVE_VERSION, serialize,
  slotsTaken, sumAmounts, UNIT, waitOf,
} from '../src/index.ts';
import type { Amounts, Axial, Command, ResourceId, SimState, StructureKind } from '../src/index.ts';
import { base, ownAll, play, reasonFor, run, SEED, settle, units, inFrom } from './helpers.ts';

// Load from and unload into any building that gives or takes the good (D55)

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const WEST = { q: -1, r: 0 };
const NEAR = { q: -1, r: 1 };
const FIELD = { q: 1, r: 0 };
const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;
const load = (structure: number, resource: ResourceId) => ({ type: 'load', structure, resource }) as const;
const unload = (structure: number, resource: ResourceId) => ({ type: 'unload', structure, resource }) as const;
const cargo = (s: SimState) => s.bots[0]!.cargo;
const holding = (s: SimState, goods: Amounts): SimState => ({
  ...s, bots: [{ ...s.bots[0]!, cargo: Object.fromEntries(Object.entries(goods).map(([id, n]) => [id, n * UNIT])) }],
});
const cancelLast = (s: SimState) => play(s, { type: 'cancel', job: openJobs(s).at(-1)!.id });
const until = (s: SimState, is: (s: SimState) => boolean): SimState => {
  for (let i = 0; i < 2000; i++, s = run(s, 1)) if (is(s)) return s;
  return expect.unreachable('it never came to that');
};

test('a load takes what fits from storage and from what a machine has made', () => {
  const s = base(['yard', YARD, { scrap: 120 }], ['smelter', WEST, { metal: 15 }], ['hub', NEAR, { metal: 30 }], ['extractor', FIELD, { scrap: 10 }]);
  const one = settle(play(s, load(1, 'scrap')));
  expect([units(one, 1, 'scrap'), cargo(one)]).toEqual([0, { scrap: 120 * UNIT }]);
  const all = settle(play(s, load(2, 'metal'), load(3, 'metal'), load(4, 'scrap')));
  expect([units(all, 2, 'metal'), units(all, 3, 'metal'), units(all, 4, 'scrap'), cargo(all)])
    .toEqual([0, 0, 0, { scrap: 10 * UNIT, metal: 45 * UNIT }]);
});

test('a click sets the goods aside, so no order, corridor or depot takes them', () => {
  const s = base(['yard', YARD, { scrap: 60 }], ['depot', HOME]);
  const order = play({ ...s, nextId: 10, corridors: [{ id: 9, from: 1, to: 2, channel: 'solids', pieces: [], tier: 0, flow: 0, moved: {}, status: 'idle' }] }, load(1, 'scrap'));
  expect(units(order, 1, 'scrap')).toBe(0);
  expect(order.jobs).toMatchObject([{ type: 'load', paid: { scrap: 60 * UNIT }, sources: [{ from: 1, resource: 'scrap', amount: 60 * UNIT }] }]);
  expect(reasonFor(order, build('yard', WEST))).toContain('Missing: 20 Scrap');
  expect(reasonFor(order, load(1, 'scrap'))).toBe('All Scrap here is set aside for orders');
  expect(cargo(settle(order))).toEqual({ scrap: 60 * UNIT });
});

test('goods reserved for a building cannot be loaded, and a switch does not stop a load', () => {
  const s = base(['yard', YARD, { scrap: 50 }]);
  const order = play(s, build('yard', WEST), load(1, 'scrap'));
  const done = settle(order);
  expect(buildingAt(done, WEST)?.kind).toBe('yard');
  expect(cargo(done)).toEqual({ scrap: 30 * UNIT });
  const off = play(s, build('yard', WEST), { type: 'pickup', kind: 'yard', mode: 'block' });
  // What was set aside before is still fetched.
  expect(buildingAt(settle(off), WEST)?.kind).toBe('yard');
  expect(cargo(settle(play(off, load(1, 'scrap'))))).toEqual({ scrap: 30 * UNIT });
});

test('a load is refused with the reason', () => {
  const start = base(['yard', YARD, { scrap: 60 }], ['smelter', WEST, { scrap: 10 }], ['hub', NEAR, { slag: 5 }], ['hub', { q: 5, r: 0 }, { scrap: 9 }], ['depot', HOME]);
  const s = { ...start, map: claimHex(start.map, { q: 5, r: 0 }, []) };
  expect(reasonFor(s, load(1, 'metal'))).toBe('No Components here');
  expect(reasonFor(s, load(2, 'scrap'))).toBe('Grinder has no Scrap to give');
  expect(reasonFor(s, load(2, 'metal'))).toBe('No Components here');
  expect(reasonFor(s, load(3, 'slag'))).toBe('The robot carries no Waste');
  expect(reasonFor(s, load(4, 'scrap'))).toBe('No claimed path');
  expect(reasonFor(s, load(5, 'scrap'))).toBe('Exploration Depot has no Scrap to give');
  expect(reasonFor(s, load(99, 'scrap'))).toBe('That structure is gone');
  expect(reasonFor(holding(s, { scrap: 100, metal: 200 }), load(1, 'scrap'))).toBe('The robot has no room for Scrap');
});

test('slots that are partly full are filled first, and earlier orders count', () => {
  const s = holding(base(['yard', YARD, { scrap: 200 }], ['hub', NEAR]), { scrap: 30, metal: 210 });
  expect(loadAmount(s, 1, 'scrap')).toBe(20 * UNIT);
  // Gathering brings another 20, so nothing is left for the load.
  expect(reasonFor(play(s, { type: 'gather', hex: FIELD }), load(1, 'scrap'))).toBe('The robot has no room for Scrap');
  // Goods that are on their way out make room.
  const swap = settle(play(s, unload(2, 'metal'), load(1, 'scrap')));
  expect([cargo(swap), units(swap, 1, 'scrap'), units(swap, 2, 'metal')]).toEqual([{ scrap: 200 * UNIT }, 30, 210]);
});

test('a cancel before pickup leaves everything where it was, and a building that goes takes the load along', () => {
  const s = base(['yard', YARD, { scrap: 60 }], ['yard', WEST, { metal: 20 }]);
  const order = play(s, load(2, 'metal'));
  expect(cancelLast(order).structures).toEqual(s.structures);
  const under = until(order, (x) => x.bots[0]!.job !== null);
  const gone = play(under, { type: 'remove', structure: 1 });
  expect(openJobs(gone).map((j) => j.type)).toContain('load');
  const left = play(under, { type: 'remove', structure: 2 });
  expect(openJobs(left)).toEqual([]);
  expect(funds(left)).toMatchObject({ scrap: 60 * UNIT, metal: 20 * UNIT });
});

test('a load holds up only itself when the robot is full by then', () => {
  const s = base(['yard', YARD, { scrap: 200 }]);
  const order = holding(play(s, load(1, 'scrap')), { metal: 400 });
  expect(waitOf(order, order.jobs[0]!)).toEqual({ type: 'blocked', reason: 'The backpack is full and no storage has room' });
  // With one slot free it takes what fits, and the rest is back in the yard.
  const part = settle(holding(play(s, load(1, 'scrap')), { metal: 300 }));
  expect([cargo(part), units(part, 1, 'scrap')]).toEqual([{ scrap: 50 * UNIT, metal: 300 * UNIT }, 150]);
});

test('goods go into a machine, a Studio and a depot as far as they fit', () => {
  const s = holding(base(['yard', YARD], ['smelter', WEST], ['studio', NEAR], ['depot', HOME]), { scrap: 60, metal: 50 });
  const fed = settle(play(s, unload(2, 'scrap'), unload(3, 'metal')));
  expect([units(fed, 2, 'scrap'), units(fed, 3, 'metal'), cargo(fed)]).toEqual([20, 20, { scrap: 40 * UNIT, metal: 30 * UNIT }]);
  expect(reasonFor(fed, unload(2, 'scrap'))).toBe('No room for Scrap');
  // A depot turns all of it into EU at once.
  const sold = settle(play(fed, unload(4, 'metal'), unload(4, 'scrap')));
  expect(cargo(sold)).toEqual({});
  expect(sold.expansion.bankedEu - fed.expansion.bankedEu).toBe((30 * 10 + 40) * UNIT);
  const blocked = play(fed, { type: 'filter', structure: 4, resource: 'scrap', allow: false });
  expect(reasonFor(blocked, unload(4, 'scrap'))).toBe('It blocks Scrap. Allow it there first');
});

test('a machine about to be moved takes nothing', () => {
  const s = holding(base(['yard', YARD], ['smelter', WEST]), { scrap: 20 });
  expect(reasonFor(play(s, { type: 'relocate', structure: 2, hex: NEAR }), unload(2, 'scrap'))).toBe('It takes nothing until it is moved');
});

test('the robot makes room only in storage, never in a machine or a depot', () => {
  const s = holding(base(['yard', YARD, { metal: 400 }], ['smelter', WEST], ['depot', HOME]), { scrap: 200 });
  const order = play(s, { type: 'gather', hex: FIELD });
  expect(waitOf(order, order.jobs[0]!)).toMatchObject({ type: 'blocked' });
  expect(run(order, 200).structures).toEqual(run(s, 200).structures);
});

test('after a cancel the robot brings back only what it carried for that job', () => {
  const s = holding(ownAll(base(['yard', { q: -3, r: 0 }, { scrap: 100 }], ['yard', { q: 2, r: 0 }, { metal: 10 }])), { metal: 15 });
  const under = until(play(s, build('smelter', HOME)), (x) => (x.bots[0]!.job?.carried.scrap ?? 0) > 0);
  const back = play(under, { type: 'cancel', job: under.bots[0]!.job!.id });
  const home = settle(back);
  expect([cargo(home), units(home, 1, 'scrap'), units(home, 2, 'metal')]).toEqual([{ metal: 15 * UNIT }, 100, 10]);
  // The player may keep the goods on the robot instead, or use them at once.
  expect(cargo(settle(cancelLast(back)))).toEqual({ scrap: 30 * UNIT, metal: 15 * UNIT });
  expect(play(back, build('yard', HOME)).jobs.at(-1)!.sources).toEqual([{ from: null, resource: 'scrap', amount: 20 * UNIT }]);
});

test('without room in storage they stay on the robot', () => {
  const s = base(['yard', YARD, { scrap: 200 }]);
  const under = until(play(s, build('smelter', NEAR)), (x) => (x.bots[0]!.job?.carried.scrap ?? 0) > 0);
  const full = { ...under, structures: under.structures.map((x) => ({ ...x, stock: { ...x.stock, scrap: 200 * UNIT } })) };
  const back = play(full, { type: 'cancel', job: full.bots[0]!.job!.id });
  expect([openJobs(back), cargo(settle(back))]).toEqual([[], { scrap: 30 * UNIT }]);
});

test('a planned load sets nothing aside until the plan starts', () => {
  const s = base(['yard', YARD, { scrap: 60 }]);
  const plan = play(s, { ...load(1, 'scrap'), staged: true });
  expect(units(plan, 1, 'scrap')).toBe(60);
  expect(units(play(plan, { type: 'release' }), 1, 'scrap')).toBe(0);
});

test('a save keeps a load, and version 22 goes on with its orders to unload', () => {
  const order = play(base(['yard', YARD, { scrap: 60 }], ['yard', WEST, { metal: 5 }]), load(1, 'scrap'), load(2, 'metal'));
  for (const s of [order, run(order, 3)]) expect(deserialize(serialize(s, SEED)).state).toEqual(s);

  const text = readFileSync(join(import.meta.dirname, 'fixtures/save-v22.json'), 'utf8');
  const before = JSON.parse(text).state as SimState;
  const { state, version } = deserialize(text);
  expect(version).toBe(SAVE_VERSION);
  expect(state.structures).toEqual(before.structures.map((x) => ({ ...x, source: null, facing: x.kind === 'smelter' ? inFrom(x.facing) : x.kind === 'extractor' ? expect.any(Number) : x.facing })));
  expect(state.bots).toEqual(before.bots);
  expect(state.jobs).toEqual(before.jobs.map((j) => (j.type === 'unload' ? { ...j, amount: null } : j)));
  const done = settle(state);
  expect([cargo(done).metal, buildingAt(done, WEST)?.kind, buildingAt(done, FIELD)?.kind]).toEqual([undefined, 'depot', 'yard']);
  expect(() => deserialize(text.replace('"version":22', `"version":${SAVE_VERSION + 1}`))).toThrow();
});

test('any mix of orders, loads, cancels, switches and removals keeps every good and never fills more than the slots', () => {
  // Grinding by hand is left out, so every good can only change its place, or become EU.
  const count = (s: SimState) => {
    const all = sumAmounts(funds(s), ...s.structures.map((x) => x.paid), ...s.structures.filter((x) => !['yard', 'hub'].includes(x.kind)).map((x) => x.stock),
      ...openJobs(s).flatMap((j) => [j.carried, j.delivered, ...j.sources.map((x) => ({ [x.resource]: x.amount }))]));
    return (all.scrap ?? 0) + 10 * (all.metal ?? 0) + s.expansion.bankedEu;
  };
  let orders = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    // Nothing has power, so machines keep what they get.
    let s = base(['yard', YARD, { scrap: 150 }], ['yard', WEST, { metal: 120 }], ['hub', NEAR, { scrap: 20 }], ['smelter', { q: 0, r: 1 }, { metal: 10 }], ['depot', { q: 1, r: -1 }]);
    let n = seed * 7919;
    const pick = (of: number) => (n = (n * 48271) % 2147483647) % of;
    const start = count(s);
    for (let i = 0; i < 400; i++) {
      const id = s.structures[pick(s.structures.length)]!.id;
      const good = (['scrap', 'metal'] as const)[pick(2)]!;
      const jobs = openJobs(s);
      const built = [HOME, FIELD].flatMap((hex) => buildingAt(s, hex) ?? []);
      const commands: Command[] = [
        load(id, good), load(id, good), unload(id, good), unload(id, good), build('studio', HOME), build('smelter', FIELD),
        { type: 'pickup', kind: 'yard', mode: pick(2) ? 'block' : 'allow' },
        ...(jobs.length > 0 ? [{ type: 'cancel', job: jobs[pick(jobs.length)]!.id } as const] : []),
        ...built.map((x) => ({ type: 'remove', structure: x.id }) as const),
      ];
      const result = applyCommand(s, commands[pick(commands.length)]!);
      if (result.ok) [s, orders] = [result.state, orders + 1];
      for (let t = pick(12); t >= 0; t--) {
        expect(count(s) - start, `seed ${seed}, step ${i}`).toBe(0);
        expect(slotsTaken(cargo(s))).toBeLessThanOrEqual(BACKPACK_SLOTS);
        expect(packSlots(s, s.bots[0]!)).toHaveLength(BACKPACK_SLOTS);
        s = run(s, 1);
      }
      expect(deserialize(serialize(s, SEED)).state).toEqual(s);
    }
  }
  expect(orders).toBeGreaterThan(500);
});
