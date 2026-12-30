import { expect, test } from 'vitest';
import {
  buildingAt, captureBlueprint, createInitialState, distance, equals, FLEET, funds, isSeen,
  JOB_PERCENT, JOB_TICK_MS, jobTicks, neighbors, newBot, openJobs, quoteJob, structureById, terrainAt,
  structureDef, tick, ticksLeft, TOOL_TIERS, toolTicks, UNIT, waitOf,
} from '../src/index.ts';
import type { Axial, Command, Job, SimState, StructureKind } from '../src/index.ts';
import { base, link, networked, ownAll, play, reasonFor, run, SEED, settle, turned, units } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const SCRAP = { q: 1, r: 0 };
const FREE = { q: -1, r: 0 };
const NEAR = { q: -1, r: 1 };

const rich = () => base(['yard', YARD, { scrap: 200, metal: 200 }]);
const build = (kind: StructureKind, hex: Axial, staged = false) =>
  ({ type: 'build', kind, hex, staged }) as const;

/** Ticks from the order until the bot is idle. */
function ticksFor(state: SimState, ...commands: Command[]): number {
  let s = play(state, ...commands);
  for (let i = 1; i < 5000; i++) {
    s = tick(s, JOB_TICK_MS, SEED);
    if (openJobs(s).length === 0) return i;
  }
  return expect.unreachable();
}

// Walking

test('a bot walks edge by edge along a shortest path and lifts the fog', () => {
  const target = { q: 5, r: 4 };
  let s = play(ownAll(createInitialState(SEED)), { type: 'scout', hex: target });
  const path = [s.bots[0]!.hex];
  for (let i = 0; i < 200 && openJobs(s).length > 0; i++) {
    s = tick(s, 100, SEED);
    if (!equals(s.bots[0]!.hex, path.at(-1)!)) path.push(s.bots[0]!.hex);
  }
  expect(path.at(-1)).toEqual(target);
  expect(path).toHaveLength(distance(HOME, target) + 1);
  path.slice(1).forEach((hex, i) => expect(distance(hex, path[i]!)).toBe(1));
  for (const hex of neighbors(target)) expect(isSeen(s.map, hex)).toBe(true);
});

test('the seed decides between equally short paths', () => {
  const visited = (seed: number) => {
    let s = play(ownAll(createInitialState(SEED)), { type: 'scout', hex: { q: 6, r: 6 } });
    const hexes: Axial[] = [];
    for (let i = 0; i < 200; i++) hexes.push((s = tick(s, 100, seed)).bots[0]!.hex);
    return JSON.stringify(hexes);
  };
  expect(visited(1)).toBe(visited(1));
  expect(new Set([1, 2, 3, 4, 5].map(visited)).size).toBeGreaterThan(1);
});

// Timing

test('the sim step does not change how long jobs take', () => {
  const start = play(rich(), build('yard', FREE), build('yard', NEAR));
  let coarse = start;
  let fine = start;
  for (let i = 0; i < 5; i++) coarse = tick(coarse, 700, SEED);
  for (let i = 0; i < 70; i++) fine = tick(fine, 50, SEED);
  expect(coarse.bots).toEqual(fine.bots);
  expect(coarse.structures).toEqual(fine.structures);
});

test('a job counts its remaining ticks down to zero', () => {
  const extractor = play(rich(), build('extractor', SCRAP));
  let s = extractor;
  while (!equals(s.bots[0]!.hex, SCRAP)) s = run(s, 1);
  const left: number[] = [];
  for (; s.bots[0]!.job; s = run(s, 1)) left.push(s.bots[0]!.job.remainingTicks);
  expect(left).toEqual(Array.from({ length: 20 }, (_, i) => 20 - i));
  expect(buildingAt(s, SCRAP)?.kind).toBe('extractor');
});

test('rearranging is cheaper than building, and building is cheaper than the frontier', () => {
  const { link: relink, relocate, build: normal, claim, signal } = JOB_PERCENT;
  expect(Math.max(relink, relocate)).toBeLessThan(normal);
  expect(Math.min(claim, signal)).toBeGreaterThan(normal);

  const s = settle(play(rich(), build('yard', FREE)));
  const id = buildingAt(s, FREE)!.id;
  const jobs = openJobs(play(
    s, { type: 'relocate', structure: id, hex: NEAR }, build('yard', SCRAP),
  ));
  expect(jobs.map((j) => jobTicks(s, j, []))).toEqual([15, 30]);
});

test('better tools cut the ticks of work and walking, never below one', () => {
  const at = (tooling: number): SimState => ({ ...rich(), tooling });
  const job = openJobs(play(rich(), build('extractor', SCRAP)))[0]!;
  expect([0, 1, 2].map((t) => jobTicks(at(t), job))).toEqual([20, 10, 2]);
  expect(toolTicks(10, 100, 2)).toBe(1); // 10 ticks become 1
  expect(toolTicks(1, 50, 2)).toBe(1);
  const times = [0, 1, 2].map((t) => ticksFor(at(t), build('extractor', SCRAP)));
  expect(times).toEqual([26, 13, 3]);
});

test('tools need materials, and the last tier needs a technology', () => {
  const s = settle(play(rich(), { type: 'retool' }));
  expect(s.tooling).toBe(1);
  expect(funds(s).metal).toBe((200 - TOOL_TIERS[1]!.cost.metal!) * UNIT);
  expect(reasonFor(s, { type: 'retool' })).toBe('Needs Electricity');
  const powered = settle(play({ ...s, techs: ['electricity'] }, { type: 'retool' }));
  expect(powered.tooling).toBe(2);
  expect(reasonFor(powered, { type: 'retool' })).toBe('Already the best tools');
  const queued = play(rich(), { type: 'retool' });
  expect(reasonFor(queued, { type: 'retool' })).toBe('Already being upgraded');
});

// Queue

test('a job that waits for land or a building does not hold up the others', () => {
  const claim = { type: 'claim', hex: { q: 2, r: 0 } } as const;
  let s = play(rich(), claim, build('yard', { q: 2, r: 0 }), { type: 'link', from: 1, to: 3 }, build('smelter', FREE));
  s = play(s, { type: 'prioritize', job: 3 });
  s = play(s, { type: 'prioritize', job: 4 });
  expect(s.jobs.map((j) => j.type)).toEqual(['link', 'build', 'claim', 'build']);
  const started = run(s, 1);
  expect(started.bots[0]!.job).toMatchObject({ type: 'claim' });
  expect(started.jobs.map((j) => waitOf(started, j).type)).toEqual(['earlier-job', 'earlier-job', 'next']);
  expect(settle(s).jobs).toEqual([]);
});

test('every waiting job says what it waits for', () => {
  const claim = { type: 'claim', hex: { q: 2, r: 0 } } as const;
  const s = run(play(
    rich(), build('yard', NEAR), claim, build('extractor', SCRAP), build('yard', claim.hex), build('yard', FREE, true),
  ), 1);
  expect(s.jobs.map((j) => waitOf(s, j))).toEqual([
    { type: 'next' }, { type: 'next' }, { type: 'earlier-job' }, { type: 'planned' },
  ]);

  const smelting = link(base(['yard', YARD], ['smelter', FREE, { slag: 5 }]), 2, 1);
  const move = play(base(['yard', YARD], ['smelter', FREE]), { type: 'relocate', structure: 2, hex: NEAR });
  const stuck = { ...move, structures: smelting.structures };
  expect(waitOf(stuck, stuck.jobs[0]!)).toEqual({
    type: 'blocked', reason: 'Must be empty of Waste first',
  });
});

test('prioritize puts a job first', () => {
  const s = play(rich(), build('yard', FREE), build('yard', NEAR));
  const first = play(s, { type: 'prioritize', job: s.jobs[1]!.id });
  expect(run(first, 1).bots[0]!.job).toMatchObject({ hex: NEAR });
});

test('cancelling a job also drops what depended on it', () => {
  const s = play(
    rich(),
    { type: 'claim', hex: { q: 2, r: 0 } },
    { type: 'claim', hex: { q: 3, r: 0 } },
    { ...build('smelter', { q: 2, r: 0 }), facing: 3 },
    { type: 'link', from: 1, to: 4 },
    build('yard', FREE),
  );
  const left = play(s, { type: 'cancel', job: s.jobs[0]!.id });
  expect(left.jobs).toMatchObject([{ type: 'build', hex: FREE }]);
});

test('claims that only lean on each other are dropped together', () => {
  // The second and third claims touch each other, and own land only through the first.
  const s = play(
    rich(),
    { type: 'claim', hex: { q: 2, r: 0 } },
    { type: 'claim', hex: { q: 3, r: 0 } },
    { type: 'claim', hex: { q: 3, r: -1 } },
  );
  expect(play(s, { type: 'cancel', job: s.jobs[0]!.id }).jobs).toEqual([]);
});

// Planning

test('staged jobs wait for release, cost nothing until then, and can be discarded', () => {
  const plan = play(rich(), build('yard', FREE, true), build('yard', NEAR));
  expect(funds(plan).scrap).toBe(180 * UNIT);
  const waiting = settle(plan);
  expect(waiting.jobs).toMatchObject([{ hex: FREE, staged: true }]);
  expect(funds(waiting).scrap).toBe(180 * UNIT);
  const released = settle(play(waiting, { type: 'release' }));
  expect(buildingAt(released, FREE)?.kind).toBe('yard');
  expect(play(waiting, { type: 'discard' }).jobs).toEqual([]);
  expect(reasonFor(released, { type: 'release' })).toBe('Nothing is planned');
});

test('a blueprint repeats a layout with its corridors, or nothing at all', () => {
  const site = turned(link(base(['yard', HOME, { scrap: 200 }], ['smelter', FREE]), 2, 1), 2, 3);
  const blueprint = captureBlueprint(site, HOME, 1);
  expect(blueprint).toEqual({
    structures: [{ kind: 'yard', hex: HOME, facing: 0 }, { kind: 'smelter', hex: FREE, facing: 3 }],
    links: [{ from: 1, to: 0, channel: 'solids' }],
  });
  const target = { q: 1, r: 0 }; // its west neighbour is HOME, which is taken
  expect(reasonFor(site, { type: 'stamp', blueprint, hex: target })).toBe('This hex is taken');
  const fits = { q: 1, r: -1 };
  const s = settle(play(site, { type: 'stamp', blueprint, hex: fits }));
  expect(buildingAt(s, fits)?.kind).toBe('yard');
  expect(buildingAt(s, YARD)?.kind).toBe('smelter');
  expect(s.corridors.at(-1)).toMatchObject({
    from: buildingAt(s, YARD)!.id, to: buildingAt(s, fits)!.id,
  });
});

test('a plan of several hundred jobs stays fast', () => {
  const start = rich();
  const claimed = '1'.repeat(64);
  let s: SimState = { ...start, map: { ...start.map, chunks: start.map.chunks.map((c) => ({ ...c, claimed })) } };
  for (let r = -8; r < 16; r++) {
    for (let q = -8; q < 16; q++) {
      if (!buildingAt(s, { q, r }) && terrainAt(s.map, { q, r })!.id !== 'water') s = play(s, build('yard', { q, r }, true));
    }
  }
  expect(s.jobs.length).toBeGreaterThan(500);
  const time = (work: () => void) => {
    const started = performance.now();
    work();
    return performance.now() - started;
  };
  // The job list asks this for its button, with only enough for ten of them.
  let part!: SimState;
  expect(time(() => (part = play(s, { type: 'release' })))).toBeLessThan(250);
  expect(part.jobs.filter((j) => !j.staged)).toHaveLength(10);
  const all = { ...s, structures: s.structures.map((x) => ({ ...x, stock: { scrap: 1e12, metal: 0 } })) };
  const paid = play(all, { type: 'release' });
  expect(paid.jobs.some((j) => j.staged)).toBe(false);
  expect(time(() => run(paid, 20)) / 20).toBeLessThan(50); // half a tick, on a slow machine
});

// Moving a building

test('moving keeps corridors and goods, and charges only for what gets longer', () => {
  const start = play(rich(), build('yard', FREE), { type: 'link', from: 2, to: 1 });
  let s = settle(start);
  const [moving, corridor] = [structureById(s, 2)!, s.corridors[0]!];
  expect(corridor.paid).toEqual({ scrap: UNIT });
  const held = funds(s).scrap!;
  const order = { type: 'relocate', structure: 2, hex: NEAR } as const;
  expect(quoteJob(s, openJobs(play(s, order))[0]!, []).pays).toEqual({ scrap: 1 });
  s = settle(play(s, order));
  expect(structureById(s, 2)).toMatchObject({ hex: NEAR, paid: moving.paid });
  expect(s.corridors[0]!.paid).toEqual({ scrap: 2 * UNIT });
  expect(funds(s).scrap).toBe(held - UNIT);
  // Nothing was gained or lost on the way.
  expect(funds(play(s, { type: 'remove', structure: 2 })).scrap).toBe(200 * UNIT);
});

test('a building about to be moved stops work and deliveries, a planned move changes nothing', () => {
  const s = link(base(
    ['yard', YARD, { scrap: 100 }], ['smelter', FREE, { scrap: 10 }],
  ), 1, 2);
  const far = { ...s, bots: [{ ...s.bots[0]!, hex: { q: 12, r: 12 } }] };
  const order = { type: 'relocate', structure: 2, hex: NEAR } as const;
  const packed = run(play(far, order), 20);
  expect(structureById(packed, 2)).toMatchObject({ status: 'packed', speed: 0 });
  expect(units(packed, 2, 'scrap')).toBe(10);
  expect(units(packed, 2, 'slag')).toBe(0);

  const planned = run(play(far, { ...order, staged: true }), 20);
  expect(structureById(planned, 2)!.status).not.toBe('packed');
  // Waste made since then has to clear before the plan can start, like any other move (D14).
  expect(units(planned, 2, 'slag')).toBeGreaterThan(0);
  expect(reasonFor(planned, { type: 'release' })).toBe('Must be empty of Waste first');
  const cleared = run(play(planned, { type: 'unlink', corridor: planned.corridors[0]!.id }), 1500);
  expect(structureById(settle(play(cleared, { type: 'release' })), 2)!.hex).toEqual(NEAR);
});

test('unlinking while a building is on the move returns what was paid for the longer corridor', () => {
  let s = settle(play(rich(), build('yard', FREE), { type: 'link', from: 2, to: 1 }));
  s = run(play(s, { type: 'relocate', structure: 2, hex: NEAR }), 1);
  expect(s.bots[0]!.job).toMatchObject({ type: 'relocate', paid: { scrap: UNIT } });
  s = settle(play(s, { type: 'unlink', corridor: s.corridors[0]!.id }));
  expect(funds(s).scrap).toBe(180 * UNIT);
});

// Fleet rules (stubs)

test('fleet: a slot is permanent and worth the same, bought or earned', () => {
  expect(createInitialState(SEED).bots).toHaveLength(FLEET.startingBots);
  expect(FLEET.extraSlots.map((s) => s.source)).toEqual(['charter', 'purchase']);
  expect(FLEET.extraSlots.every((s) => s.permanent && s.bots === FLEET.extraSlots[0].bots)).toBe(true);
  expect(FLEET.maxBots).toBe(FLEET.startingBots + FLEET.extraSlots[0].bots);
});

test('fleet: a second bot works in parallel and speeds up nothing else', () => {
  const two = (s: SimState): SimState => ({ ...s, bots: [...s.bots, newBot(HOME)] });
  const orders = [build('yard', FREE), build('yard', NEAR)];
  expect(ticksFor(two(rich()), ...orders)).toBeLessThan(ticksFor(rich(), ...orders));
  expect(ticksFor(two(rich()), orders[0]!)).toBe(ticksFor(rich(), orders[0]!));

  const factory = link(link(base(['extractor', SCRAP], ['smelter', FREE], ['yard', YARD]), 1, 2), 2, 3);
  expect(run(two(factory), 500).structures).toEqual(run(factory, 500).structures);
});

test('fleet: two bots never pull at the same corridor and building', () => {
  let s = settle(play(rich(), build('yard', FREE), build('yard', SCRAP)));
  s = { ...s, bots: [...s.bots, newBot(HOME)] };
  s = run(
    play(s, { type: 'relocate', structure: 2, hex: NEAR }, { type: 'link', from: 2, to: 3 }), 1,
  );
  expect(s.bots.map((b) => (b.job as Job | null)?.type)).toEqual(['relocate', undefined]);
  s = settle(s);
  expect(s.corridors[0]!.paid).toEqual({ scrap: distance(NEAR, SCRAP) * UNIT });
  expect(structureDef('yard').cost).toEqual({ scrap: 20 });
});

test('a yard that waits for land to be moved to keeps working', () => {
  const start = { ...link(base(['yard', YARD, { scrap: 10 }], ['extractor', { q: 1, r: 0 }]), 2, 1), jobs: [] };
  const far = { ...start, bots: [{ ...start.bots[0]!, hex: { q: 12, r: 12 } }] };
  const s = run(play(
    far, { type: 'claim', hex: { q: 2, r: 0 } }, { type: 'relocate', structure: 1, hex: { q: 2, r: 0 } },
  ), 50);
  expect(structureById(s, 1)!.status).not.toBe('packed');
  expect(funds(s).scrap).toBeGreaterThan(10 * UNIT);
  expect(settle(s).structures[0]!.hex).toEqual({ q: 2, r: 0 });
});

test('the time a bot still needs counts down to zero, walk included', () => {
  const start = networked(ownAll(base(['yard', { q: 0, r: 0 }, { metal: 5 }])));
  let s = run(play(start, { type: 'build', kind: 'pylon', hex: { q: 3, r: 0 } }), 1);
  // On a straight line there is only one way, so the guess is exact.
  let left = ticksLeft(s, s.bots[0]!);
  expect(left).toBeGreaterThan(20);
  while (s.bots[0]!.job) {
    s = run(s, 1);
    expect(ticksLeft(s, s.bots[0]!)).toBe(--left);
  }
  expect(left).toBe(0);
});
