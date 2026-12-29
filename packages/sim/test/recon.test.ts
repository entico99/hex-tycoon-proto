import { expect, test } from 'vitest';
import {
  createInitialState, distance, hexesOf, isClaimed, isNearClaim, isSeen, MAX_WALK_TICKS, ORIGIN,
  RECON_TIERS, reconTier, scoutRange, tick,
} from '../src/index.ts';
import type { Axial, SimState, TechId } from '../src/index.ts';
import { base, ownAll, play, reasonFor, run, SEED, settle } from './helpers.ts';

const east = (q: number): Axial => ({ q, r: 0 });
const scout = (hex: Axial) => ({ type: 'scout', hex }) as const;
const TOO_FAR = 'Too far: bots scout up to 2 hexes from your land';

/** Distance to the nearest claimed hex, the slow and obvious way. */
const reachOf = (state: SimState, hex: Axial): number =>
  Math.min(...hexesOf(state.map).filter((h) => isClaimed(state.map, h)).map((h) => distance(h, hex)));

test('claiming shows the hex and its border, and nothing more', () => {
  const start = createInitialState(SEED);
  const rich = { ...start, structures: base(['yard', { q: 0, r: -1 }, { metal: 200 }]).structures };
  const s = settle(play(rich, { type: 'claim', hex: east(2) }));
  for (const hex of hexesOf(s.map)) {
    // The bot walked there over land it could already see.
    expect(isSeen(s.map, hex)).toBe(reachOf(s, hex) <= 1);
  }
});

test('the sim itself refuses to scout beyond the range', () => {
  const s = createInitialState(SEED);
  expect(reasonFor(s, scout(east(4)))).toBe(TOO_FAR);
  expect(reasonFor(s, scout(east(99)))).toBe('Outside the region');
  const seen = settle(play(s, scout(east(3))));
  expect(isSeen(seen.map, east(3))).toBe(true);
  // Standing at the edge of its range, it does not look past it.
  for (const hex of hexesOf(seen.map)) if (isSeen(seen.map, hex)) expect(reachOf(seen, hex)).toBeLessThanOrEqual(2);
});

test('the range counts from any claimed hex, and grows with each claim', () => {
  const s = base(['yard', ORIGIN, { metal: 200 }]);
  const claim = { type: 'claim', hex: east(2) } as const;
  // A claim in the queue counts for the plan, but the scout waits for it.
  const planned = play(s, claim, scout(east(4)));
  expect(settle(planned).jobs).toEqual([]);
  expect(isSeen(settle(planned).map, east(4))).toBe(true);
  expect(play(planned, { type: 'cancel', job: planned.jobs[0]!.id }).jobs).toEqual([]);
  for (const hex of hexesOf(s.map)) {
    for (const range of [0, 2, 4]) expect(isNearClaim(s.map, hex, range)).toBe(reachOf(s, hex) <= range);
  }
});

test('research extends the range, 2 to 3 to 4', () => {
  const start = createInitialState(SEED);
  const steps: TechId[][] = [[], ['improved-sensors'], ['improved-sensors', 'long-range-sensors']];
  expect(steps.map((techs) => scoutRange({ techs }))).toEqual([2, 3, 4]);
  expect(steps.map(reconTier)).toEqual([0, 1, 2]);
  expect(RECON_TIERS[0]!.tech).toBeUndefined();
  for (const techs of steps) {
    const s = { ...start, techs };
    const range = scoutRange(s);
    expect(isSeen(settle(play(s, scout(east(1 + range)))).map, east(1 + range))).toBe(true);
    expect(reasonFor(s, scout(east(2 + range)))).toMatch(/^Too far/);
  }
});

test('a scout trip has a longest time, however far the walk and however bad the ground', () => {
  const start = ownAll(createInitialState(SEED));
  const far = hexesOf(start.map).reduce((a, b) => (distance(ORIGIN, b) > distance(ORIGIN, a) ? b : a));
  expect(distance(ORIGIN, far)).toBeGreaterThan(20);
  let s = play(start, scout(far));
  let ticks = 0;
  for (; s.jobs.length > 0 || s.bots[0]!.job; ticks++) s = tick(s, 100, SEED);
  expect(s.bots[0]!.hex).toEqual(far);
  expect(ticks).toBeLessThanOrEqual(MAX_WALK_TICKS.scout! + 6);
});

test('a scout can be recalled on the way, and the bot takes its next job', () => {
  const s = run(play(ownAll(createInitialState(SEED)), scout({ q: 9, r: 3 }), scout(east(1))), 10);
  const { job } = s.bots[0]!;
  expect(job).toMatchObject({ type: 'scout', hex: { q: 9, r: 3 } });
  const back = play(s, { type: 'cancel', job: job!.id });
  expect(back.bots[0]!.job).toBeNull();
  const done = settle(back);
  expect(done.jobs).toEqual([]);
  expect(done.bots[0]!.hex).toEqual(east(1));
});
