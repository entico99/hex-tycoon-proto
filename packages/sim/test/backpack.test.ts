import { expect, test } from 'vitest';
import {
  BACKPACK_SLOTS, buildingAt, deserialize, equals, funds, handleLoad, loadOf, openJobs, serialize, stageOf, totalOf, tripsFor, UNIT, goalOf,
} from '../src/index.ts';
import type { Axial, Job, SimState, StructureKind } from '../src/index.ts';
import { base, networked, ownAll, play, reasonFor, run, SEED, settle } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const EAST = { q: 1, r: 0 };
const WEST = { q: -1, r: 0 };
const FAR = { q: 3, r: 0 };

const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;

/** A yard that costs 300 Scrap, more than a backpack holds. No price is that high yet. */
function heavy(state: SimState, hex: Axial): SimState {
  const s = play({ ...state, structures: state.structures.map((x) => ({ ...x, stock: { ...x.stock, scrap: 20 * UNIT } })) }, build('yard', hex));
  const goods = 300 * UNIT;
  return { ...s, jobs: s.jobs.map((j) => ({ ...j, paid: { scrap: goods }, sources: [{ from: 1, resource: 'scrap', amount: goods }] })) };
}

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
  const s = heavy(base(['yard', YARD, { scrap: 200 }]), EAST);
  expect(stages(s).map(({ stage, goods }) => [stage, goods])).toEqual([
    ['fetching', { scrap: 200 * UNIT }], ['bringing', { scrap: 200 * UNIT }],
    ['fetching', { scrap: 100 * UNIT }], ['bringing', { scrap: 100 * UNIT }],
    ['working', undefined],
  ]);
  expect(tripsFor({ scrap: 201 * UNIT })).toBe(2);
  expect(tripsFor({ scrap: BACKPACK_SLOTS * 50 * UNIT })).toBe(1);
  // Each good takes slots of its own, and so does what the robot holds already.
  expect(tripsFor({ scrap: 151 * UNIT, metal: UNIT })).toBe(2);
  expect(tripsFor({ scrap: 151 * UNIT }, { metal: UNIT })).toBe(2);
  expect(tripsFor({})).toBe(0);
  // Better tools are made at the yard.
  const ready = { ...base(['yard', YARD, { metal: 200 }]), tooling: 1, techs: ['electricity'] } as SimState;
  expect(settle(play(ready, { type: 'retool' })).tooling).toBe(2);
});

test('a load can mix goods, and nothing is counted twice', () => {
  const job = {
    ...openJobs(play(base(['yard', YARD, { metal: 5 }]), build('processor', EAST)))[0]!, paid: { scrap: 180 * UNIT, metal: 10 * UNIT },
    sources: [{ from: 1, resource: 'scrap', amount: 180 * UNIT }, { from: 1, resource: 'metal', amount: 10 * UNIT }],
  } as Job;
  expect(loadOf(job)).toEqual({ goods: { scrap: 180 * UNIT }, trip: 1, trips: 2 });
  const loaded = handleLoad(job);
  expect([stageOf(loaded), loaded.carried]).toEqual(['bringing', { scrap: 180 * UNIT }]);
  const second = handleLoad(loaded);
  expect(loadOf(second)).toEqual({ goods: { metal: 10 * UNIT }, trip: 2, trips: 2 });
  const last = handleLoad(handleLoad(second));
  // With less Scrap both fit into one load.
  const both = { ...job, paid: { scrap: 150 * UNIT, metal: 10 * UNIT }, sources: [{ ...job.sources[0]!, amount: 150 * UNIT }, job.sources[1]!] };
  expect(loadOf(both)).toMatchObject({ goods: both.paid, trips: 1 });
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
  const start = ownAll(base(['yard', YARD, { scrap: 200 }]));
  const total = 300 * UNIT;
  const seen = new Set<string>();
  for (let s = run(heavy(start, FAR), 1); s.bots[0]!.job; s = run(s, 1)) {
    const { job } = s.bots[0]!;
    seen.add(`${stageOf(job!)} ${totalOf(job!.delivered) / UNIT}`);
    const back = play(s, { type: 'cancel', job: job!.id });
    expect(funds(back).scrap).toBe(total);
    expect(back.bots[0]!.job).toBeNull();
  }
  expect([...seen]).toEqual(['fetching 0', 'bringing 0', 'fetching 200', 'bringing 200', 'working 300']);
});

test('a yard that goes away while the bot is on its way is replaced by the next one', () => {
  const s = ownAll(base(['yard', { q: -3, r: 0 }, { scrap: 100 }], ['yard', { q: 4, r: 0 }, { scrap: 0 }]));
  const near = run(play(s, build('yard', { q: 3, r: 0 })), 5);
  const gone = play(near, { type: 'remove', structure: 2 });
  expect(goalOf(gone, gone.bots[0]!.job!)).toEqual({ q: -3, r: 0 });
  expect(buildingAt(settle(gone), { q: 3, r: 0 })?.kind).toBe('yard');
});

test('the only yard can still be moved, for free, once its corridor is unlinked', () => {
  const s = play(ownAll(base(['yard', YARD, { scrap: 50 }], ['extractor', { q: 1, r: -1 }])), { type: 'link', from: 2, to: 1 });
  const move = { type: 'relocate', structure: 1, hex: { q: -2, r: 0 } } as const;
  expect(reasonFor(s, move)).toBe('It would break Salvage Extractor (1,-1) → Storage Yard (0,-1). Unlink it first');
  const moved = settle(play(s, { type: 'unlink', corridor: s.corridors[0]!.id }, { type: 'relocate', structure: 1, hex: { q: -2, r: 0 } }));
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
