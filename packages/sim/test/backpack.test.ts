import { expect, test } from 'vitest';
import {
  BACKPACK_UNITS, buildingAt, deserialize, equals, funds, handleLoad, loadOf, openJobs, serialize, stageOf, TOOL_TIERS, totalOf, tripsFor, UNIT, goalOf,
} from '../src/index.ts';
import type { Axial, Job, SimState, StructureKind } from '../src/index.ts';
import { base, networked, ownAll, play, run, SEED, settle } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const EAST = { q: 1, r: 0 };
const WEST = { q: -1, r: 0 };
const FAR = { q: 3, r: 0 };

const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;

/** Every stage of the first job, with where the bot was when it began, until the bot is idle. */
function stages(state: SimState): { stage: string; hex: Axial; goods: unknown }[] {
  const seen: { stage: string; hex: Axial; goods: unknown }[] = [];
  let last = '';
  for (let s = run(state, 1); s.bots[0]!.job; s = run(s, 1)) {
    const { job, hex } = s.bots[0]!;
    const stage = stageOf(job!);
    const key = `${stage} ${totalOf(job!.delivered)}`;
    if (key !== last) seen.push({ stage, hex, goods: loadOf(job!)?.goods });
    last = key;
  }
  return seen;
}

test('a bot loads at the yard, brings the goods, and only then builds', () => {
  const s = play(base(['yard', YARD, { scrap: 100 }]), build('yard', EAST));
  const goods = { scrap: 20 * UNIT };
  expect(stages(s)).toEqual([
    { stage: 'fetching', hex: HOME, goods }, { stage: 'bringing', hex: YARD, goods },
    { stage: 'working', hex: EAST, goods: undefined },
  ]);
  expect(buildingAt(settle(s), EAST)!.paid).toEqual(goods);
});

test('a job above the limit takes several trips, and is never impossible', () => {
  const s = play(base(['yard', YARD, { scrap: 100, metal: 200 }]), build('smelter', EAST));
  expect(stages(s).map(({ stage, goods }) => [stage, goods])).toEqual([
    ['fetching', { scrap: 20 * UNIT }], ['bringing', { scrap: 20 * UNIT }],
    ['fetching', { scrap: 10 * UNIT }], ['bringing', { scrap: 10 * UNIT }],
    ['working', undefined],
  ]);
  expect(tripsFor({ scrap: 30 * UNIT })).toBe(2);
  expect(tripsFor({ scrap: BACKPACK_UNITS * UNIT })).toBe(1);
  expect(tripsFor({})).toBe(0);
  // Better tools are made at the yard, far above the limit.
  const ready = { ...base(['yard', YARD, { metal: 200 }]), tooling: 1, techs: ['electricity'] } as SimState;
  expect(TOOL_TIERS[2]!.cost.metal).toBeGreaterThan(BACKPACK_UNITS);
  expect(settle(play(ready, { type: 'retool' })).tooling).toBe(2);
});

test('a load can mix goods, and nothing is counted twice', () => {
  const job = {
    ...openJobs(play(base(['yard', YARD, { metal: 5 }]), build('processor', EAST)))[0]!, paid: { scrap: 15 * UNIT, metal: 10 * UNIT },
    sources: [{ from: 1, resource: 'scrap', amount: 15 * UNIT }, { from: 1, resource: 'metal', amount: 10 * UNIT }],
  } as Job;
  expect(loadOf(job)).toEqual({ goods: { scrap: 15 * UNIT, metal: 5 * UNIT }, trip: 1, trips: 2 });
  const loaded = handleLoad(job);
  expect([stageOf(loaded), loaded.carried]).toEqual(['bringing', { scrap: 15 * UNIT, metal: 5 * UNIT }]);
  const second = handleLoad(loaded);
  expect(loadOf(second)).toEqual({ goods: { metal: 5 * UNIT }, trip: 2, trips: 2 });
  const last = handleLoad(handleLoad(second));
  expect([last.delivered, loadOf(last), stageOf(last)]).toEqual([job.paid, undefined, 'working']);
});

test('jobs without materials go straight to the site', () => {
  const s = play(ownAll(base(['yard', YARD])), { type: 'lay', hex: FAR, in: 3, out: 0, channel: 'solids' }, { type: 'scout', hex: EAST });
  expect(stages(s).every(({ stage }) => stage === 'working')).toBe(true);
  // A claim is paid in EU, which nobody has to carry.
  const claim = play(base(['yard', YARD]), { type: 'claim', hex: { q: 2, r: 0 } });
  expect(stages(claim).map((x) => x.stage)).toEqual(['working']);
});

test('the nearest yard that has the goods is used, whatever it stores', () => {
  const s = networked(ownAll(base(
    ['yard', WEST, { scrap: 100 }], ['yard', HOME, { metal: 100 }], ['yard', { q: -3, r: 0 }, { scrap: 100 }],
  )));
  const at = (state: SimState) => goalOf(state, openJobs(state)[0]!);
  expect(at(play(s, build('yard', FAR)))).toEqual(WEST);
  expect(at(play(s, build('pylon', FAR)))).toEqual(HOME);
  const other = { ...s, structures: s.structures.map((x) => ({ ...x, stores: 'metal' as const })) };
  expect(at(play(other, build('yard', FAR)))).toEqual(WEST);
});

test('a cancel at any moment gives back everything, also what is in the backpack or at the site', () => {
  const start = ownAll(base(['yard', YARD, { scrap: 100 }]));
  const seen = new Set<string>();
  for (let s = run(play(start, build('smelter', FAR)), 1); s.bots[0]!.job; s = run(s, 1)) {
    const { job } = s.bots[0]!;
    seen.add(`${stageOf(job!)} ${totalOf(job!.delivered) / UNIT}`);
    expect(funds(s).scrap).toBe(70 * UNIT);
    const back = play(s, { type: 'cancel', job: job!.id });
    expect(funds(back)).toEqual(funds(start));
    expect(back.bots[0]!.job).toBeNull();
  }
  expect([...seen]).toEqual(['fetching 0', 'bringing 0', 'fetching 20', 'bringing 20', 'working 30']);
});

test('a yard that goes away while the bot is on its way is replaced by the next one', () => {
  const s = ownAll(base(['yard', { q: -3, r: 0 }, { scrap: 100 }], ['yard', { q: 4, r: 0 }, { scrap: 0 }]));
  const near = run(play(s, build('yard', { q: 3, r: 0 })), 5);
  const gone = play(near, { type: 'remove', structure: 2 });
  expect(goalOf(gone, gone.bots[0]!.job!)).toEqual({ q: -3, r: 0 });
  expect(buildingAt(settle(gone), { q: 3, r: 0 })?.kind).toBe('yard');
});

test('the only yard can still be moved, for free, and its corridor stays behind', () => {
  const s = play(ownAll(base(['yard', YARD, { scrap: 50 }], ['extractor', { q: 1, r: -1 }])), { type: 'link', from: 2, to: 1 });
  const moved = settle(play(s, { type: 'relocate', structure: 1, hex: { q: -2, r: 0 } }));
  expect(moved.structures[0]!.hex).toEqual({ q: -2, r: 0 });
  expect(moved.corridors).toEqual([]);
  expect(moved.structures[0]!.paid).toEqual(s.structures[0]!.paid);
  expect(funds(moved).scrap).toBeGreaterThanOrEqual(50 * UNIT);
});

test('saving with a loaded backpack loses nothing', () => {
  let s = play(ownAll(base(['yard', YARD, { scrap: 100 }])), build('smelter', FAR));
  while (totalOf(s.bots[0]!.job?.carried ?? {}) === 0 || equals(s.bots[0]!.hex, YARD)) s = run(s, 1);
  const { state } = deserialize(serialize(s, SEED));
  expect(state).toEqual(s);
  expect(run(state, 300)).toEqual(run(s, 300));
});
