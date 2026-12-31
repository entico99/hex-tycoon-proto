import { UNIT, type Corridor } from '@hex/sim';
import { expect, test } from 'vitest';
import { advance, gaitFrame, MAX_WAITING, MITE_GAP, MITE_LENGTH, newTraffic, pathOf, type Traffic } from '../src/mites.ts';

const HEX = 32 * Math.sqrt(3);
const LENGTH = 4 * HEX;
const DOCK = LENGTH - MITE_LENGTH / 2;
/** So many units a second of one good, tick after tick. */
const run = (traffic: Traffic, ticks: number, perSecond: number, { status = 'flowing', tier = 0, resource = 'scrap' as 'scrap' | 'slag', isLit = perSecond > 0 } = {}) => {
  let sent = 0;
  for (let i = 0; i < ticks; i++) {
    const last = traffic.mites.at(-1);
    const moved = perSecond > 0 ? { [resource]: Math.round((perSecond * UNIT) / 10) } : {};
    advance(traffic, { moved, status: status as Corridor['status'], tier }, isLit, LENGTH, 100);
    if (traffic.mites.at(-1) !== last && traffic.mites.length > 0) sent++;
  }
  return sent;
};
const gaps = ({ mites }: Traffic) => mites.slice(1).map((m, i) => mites[i]!.at - m.at);

test('one mite sets out for each unit that was accepted, with its good, and crosses a hex in 1.85 seconds', () => {
  const traffic = newTraffic();
  expect(run(traffic, 9, 1)).toBe(0);
  expect(run(traffic, 1, 1)).toBe(1);
  expect(run(traffic, 100, 1)).toBe(10);
  expect(traffic.mites.every((m) => m.resource === 'scrap')).toBe(true);
  const first = traffic.mites.at(-1);
  const at = first!.at;
  run(traffic, 5, 1);
  expect(first!.at - at).toBeCloseTo((HEX * 0.5) / 1.85);
  // A full Haul has room for a mite for every unit.
  expect(run(newTraffic(), 1000, 1.5)).toBe(150);
});

test('mites never walk into each other, however fast the corridor is, and then one stands for several units', () => {
  for (const [tier, rate] of [[0, 1.5], [1, 4], [2, 10]] as const) {
    const traffic = newTraffic();
    const sent = run(traffic, 200, rate, { tier });
    expect(Math.min(...gaps(traffic))).toBeGreaterThanOrEqual(MITE_GAP - 0.01);
    expect(sent).toBeGreaterThan(25);
    // Nothing piles up behind them either.
    expect(traffic.owed.scrap).toBeLessThan(rate * UNIT);
  }
});

test('when supply stops, no mite sets out, and those on the way walk on until the track is empty', () => {
  const traffic = newTraffic();
  run(traffic, 60, 1.5);
  const before = traffic.mites.length;
  expect(before).toBeGreaterThan(3);
  expect(run(traffic, 60, 0, { status: 'idle' })).toBe(0);
  expect(traffic.mites.length).toBeLessThan(before);
  run(traffic, 60, 0, { status: 'idle' });
  expect(traffic.mites).toEqual([]);
});

test('at a full building two mites wait at the dock, the rest of the track clears, and they go in once it takes goods', () => {
  const traffic = newTraffic();
  run(traffic, 60, 1.5);
  expect(run(traffic, 200, 0, { status: 'blocked' })).toBe(0);
  expect(traffic.mites).toHaveLength(MAX_WAITING);
  expect(traffic.mites[0]!.at).toBeCloseTo(DOCK);
  expect(traffic.mites[1]!.at).toBeCloseTo(DOCK - MITE_GAP);
  expect(traffic.mites.map((m) => [m.step, gaitFrame(m, m.at, 4)])).toEqual([[0, 0], [0, 0]]);
  // One that is held up but still takes a little lets them in.
  run(traffic, 40, 0.1, { status: 'blocked' });
  expect(traffic.mites).toHaveLength(0);
});

test('two goods on one corridor have mites of their own', () => {
  const traffic = newTraffic();
  for (let i = 0; i < 40; i++) advance(traffic, { moved: { scrap: UNIT / 20, metal: UNIT / 20 }, status: 'flowing', tier: 0 }, true, LENGTH, 100);
  expect(new Set(traffic.mites.map((m) => m.resource))).toEqual(new Set(['scrap', 'metal']));
});

test('the legs go through all frames on the way', () => {
  const mite = { resource: 'scrap', at: 0, step: 1 } as const;
  expect(new Set([-7, -2, 0, 3, 6, 9].map((at) => gaitFrame(mite, at, 4)))).toEqual(new Set([0, 1, 2, 3]));
});

test('a path keeps its pace through a bend, and goes straight on past its ends', () => {
  const bend = (t: number) => ({ x: 40 * t * t, y: 40 * (1 - (1 - t) ** 2) });
  const path = pathOf([bend, (t) => ({ x: 40 + 30 * t, y: 40 })]);
  const points = Array.from({ length: Math.floor(path.length / 5) }, (_, i) => path.at(i * 5));
  points.slice(1).forEach((p, i) => expect(Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y)).toBeCloseTo(5, 0));
  expect(path.at(path.length)).toMatchObject({ angle: expect.closeTo(0) });
  expect(path.at(path.length + 10).x).toBeCloseTo(80, 0);
  expect(path.at(-10).y).toBeCloseTo(-10, 0);
});
