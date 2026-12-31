import { expect, test } from 'vitest';
import { applyCommand, buildingAt, claimHex, deserialize, isAtWork, serialize, tick, UNIT } from '../src/index.ts';
import type { Axial, SimState } from '../src/index.ts';
import { base, island, ownAll, play, reasonFor, run, SEED, settle, units } from './helpers.ts';

// A right click sends the robot to a hex (D65)

const YARD = { q: 0, r: -1 };
const FAR = { q: -3, r: 2 };
const SITE = { q: 3, r: 0 };
const walk = (hex: Axial) => ({ type: 'walk', hex }) as const;
const robot = (s: SimState) => s.bots[0]!;
const until = (s: SimState, is: (s: SimState) => boolean): SimState => {
  for (let i = 0; i < 2000; i++, s = run(s, 1)) if (is(s)) return s;
  return expect.unreachable('it never came to that');
};
const start = () => ownAll(base(['yard', YARD, { scrap: 60 }]));

test('the robot walks there and stays, over buildings too', () => {
  const s = settle(play(start(), walk(FAR)));
  expect(robot(s)).toMatchObject({ hex: FAR, next: null, job: null });
  expect(run(s, 50).bots[0]!.hex).toEqual(FAR);
  expect(robot(settle(play(s, walk(YARD)))).hex).toEqual(YARD);
});

test('a new walk takes the place of the last, on the way and in the queue', () => {
  const s = play(run(play(start(), walk(FAR)), 6), walk(SITE));
  expect(s.jobs.map((j) => j.type)).toEqual(['walk']);
  expect(robot(settle(s)).hex).toEqual(SITE);
});

test('a robot that carries goods turns around at once, and brings them afterwards', () => {
  const order = play(start(), { type: 'build', kind: 'yard', hex: SITE });
  const loaded = until(order, (s) => robot(s).job?.carried.scrap === 20 * UNIT && robot(s).next !== null);
  const sent = play(loaded, walk(FAR));
  expect(sent.jobs).toMatchObject([
    { type: 'walk' }, { type: 'build', carried: {}, sources: [{ from: null, resource: 'scrap', amount: 20 * UNIT }] },
  ]);
  // Nothing else may use them meanwhile, and a save keeps them.
  expect(robot(sent).cargo.scrap ?? 0).toBe(0);
  expect(deserialize(serialize(sent, SEED)).state).toEqual(sent);
  const there = until(sent, (s) => robot(s).hex.q === FAR.q && robot(s).hex.r === FAR.r);
  expect(buildingAt(there, SITE)).toBeUndefined();
  const done = settle(there);
  expect(buildingAt(done, SITE)?.kind).toBe('yard');
  expect(units(done, 1, 'scrap')).toBe(40);
});

test('cancelling the job that waits behind a walk leaves its goods on the robot', () => {
  const order = play(start(), { type: 'build', kind: 'yard', hex: SITE });
  const sent = play(until(order, (s) => robot(s).job?.carried.scrap === 20 * UNIT), walk(FAR));
  const s = settle(play(sent, { type: 'cancel', job: sent.jobs[1]!.id }));
  expect([units(s, 1, 'scrap'), robot(s).cargo.scrap]).toEqual([40, 20 * UNIT]);
});

test('work that has begun is finished first', () => {
  const s = until(play(start(), { type: 'build', kind: 'yard', hex: SITE }), (x) => isAtWork(x, robot(x)));
  const sent = play(run(s, 5), walk(FAR));
  expect(robot(sent).job).toEqual(robot(run(s, 5)).job);
  const built = until(sent, (x) => buildingAt(x, SITE) !== undefined);
  expect(built.tick - s.tick).toBeLessThanOrEqual(31);
  expect(robot(settle(built)).hex).toEqual(FAR);
});

test('the walk goes before waiting jobs, which follow in their order', () => {
  const s = play(start(), { type: 'build', kind: 'yard', hex: SITE }, { type: 'grind', hex: { q: 0, r: 0 } }, walk(FAR));
  expect(s.jobs.map((j) => j.type)).toEqual(['walk', 'build', 'grind']);
});

test('it is refused off the claimed land, on water and outside the region', () => {
  const s = island({ 0: 'a', 1: 'a', 2: 'w' });
  expect(reasonFor(s, walk({ q: 2, r: 0 }))).toBe('The robot walks only on your land');
  expect(reasonFor(s, walk({ q: 99, r: 0 }))).toBe('Outside the region');
  const wet = { ...s, map: claimHex(s.map, { q: 2, r: 0 }, []) };
  expect(reasonFor(wet, walk({ q: 2, r: 0 }))).toBe('The robot cannot walk onto Water');
  const across = { ...wet, map: claimHex(wet.map, { q: 3, r: 0 }, []) };
  expect(reasonFor(across, walk({ q: 3, r: 0 }))).toBe('No claimed path');
});

test('it needs no storage', () => {
  const s = play(ownAll(base()), walk(FAR));
  expect(robot(settle(s)).hex).toEqual(FAR);
  expect(applyCommand(tick(s, 100, SEED), walk(SITE)).ok).toBe(true);
});
