import {
  applyCommand, buildingAt, createInitialState, depositAt, hexesOf, newStructure, reveal, tick, type SimState,
} from '@hex/sim';
import { expect, test } from 'vitest';
import { describePanel, modeTargets, NO_FOCUS, stockItems, tapCommand, type Focus } from '../src/panel.ts';

const SEED = 7;
const at = (q: number, r: number): Focus => ({ ...NO_FOCUS, hex: { q, r } });
const labels = (state: SimState, focus: Focus) =>
  describePanel(state, focus).view!.actions.map((a) => [a.label, a.enabled]);

const press = (state: SimState, focus: Focus, label: string): SimState => {
  const { view, intents } = describePanel(state, focus);
  const intent = intents.get(view!.actions.find((a) => a.label === label)!.id)!;
  if (intent.type === 'mode') return expect.unreachable();
  const result = applyCommand(state, intent);
  return result.ok ? result.state : expect.unreachable(result.reason);
};

test('own land offers every structure, with its price, time and what it waits for', () => {
  const panel = describePanel(createInitialState(SEED), at(1, 0)).view!;
  expect(panel.title).toBe('Scrap Field (1,0)');
  expect(panel.actions).toMatchObject([
    { label: 'Salvage Extractor', enabled: true, detail: 'Free, 2.0 s' },
    { label: 'Basic Smelter', enabled: true, detail: '30 Scrap, 4.0 s' },
    { label: 'Storage Yard', enabled: true, detail: '20 Scrap, 3.0 s' },
    { label: 'Basic Waste Processor', enabled: true, detail: 'Free, 3.0 s' },
    { label: 'Send bot here' },
  ]);
});

test('neighbouring land offers a claim, and fog hides the terrain', () => {
  const state = createInitialState(SEED);
  expect(labels(state, at(2, 0))).toEqual([['Claim', true], ['Send bot here', true]]);
  expect(describePanel(state, at(5, 0)).view!.title).toBe('Unexplored (5,0)');
  expect(describePanel(state, at(5, 0)).view!.actions).toMatchObject([
    { label: 'Send bot here', enabled: false, detail: 'Too far: bots scout up to 2 hexes from your land' },
  ]);
  expect(describePanel(state, at(99, 0)).view).toBeNull();
});

test('building from the panel, then linking', () => {
  let state = press(createInitialState(SEED), at(1, 0), 'Salvage Extractor');
  expect(labels(state, at(1, 0))).toEqual([
    ['Cancel: Build Salvage Extractor (1,0)', true], ['Link to…', true],
    ['Send bot here', true],
  ]);
  for (let i = 0; i < 40; i++) state = tick(state, 100, SEED);
  const from = buildingAt(state, { q: 1, r: 0 })!.id;
  const mode = { type: 'link', from } as const;
  expect(modeTargets(state, mode)).toEqual([{ q: 0, r: -1 }]);
  expect(describePanel(state, { ...NO_FOCUS, mode }).view!.title).toBe('New corridor');
});

test('the job list shows work, tools and the plan', () => {
  let state = press(createInitialState(SEED), at(1, 0), 'Salvage Extractor');
  state = tick(state, 100, SEED);
  const result = applyCommand(state, { type: 'claim', hex: { q: 2, r: 0 }, staged: true });
  state = result.ok ? result.state : expect.unreachable();
  const { lines, actions } = describePanel(state, { ...NO_FOCUS, jobs: true }).view!;
  expect(lines).toEqual([
    'Tools: Salvaged tools', 'Now: Build Salvage Extractor (1,0), 2.0 s of work left',
    'Waiting: 0. Planned: 1.', '1. Claim (2,0): planned, not started',
  ]);
  expect(actions.map((a) => a.label)).toEqual([
    'Cancel: Build Salvage Extractor (1,0)', 'Start the plan', 'Discard the plan',
    'Reforged tools', 'Cancel: Claim (2,0)',
  ]);
});

test('a job without materials says so, and can be moved up or cancelled', () => {
  let state = createInitialState(SEED);
  for (const hex of [{ q: 2, r: 0 }, { q: 2, r: -1 }]) {
    const result = applyCommand(state, { type: 'claim', hex });
    state = result.ok ? result.state : expect.unreachable();
  }
  for (let i = 0; i < 20; i++) state = tick(state, 100, SEED);
  const jobs = { ...NO_FOCUS, jobs: true };
  expect(describePanel(state, jobs).view!.lines).toEqual([
    'Tools: Salvaged tools', 'The bot is waiting for goods (30 / 75 EU).', 'Waiting: 2. Planned: 0.',
    '1. Claim (2,0): waiting for goods (30 / 75 EU)', '2. Claim (2,-1): waiting for goods (30 / 75 EU)',
  ]);
  expect(describePanel(state, at(2, 0)).view!.lines).toContain('Claim (2,0): waiting for goods (30 / 75 EU)');
  const moved = press(state, jobs, 'First: Claim (2,-1)');
  expect(moved.jobs.map((j) => j.id)).toEqual([...state.jobs.map((j) => j.id)].reverse());
  expect(press(moved, jobs, 'Cancel: Claim (2,-1)').jobs).toHaveLength(1);
});

test('a building with waste shows what is left, for how long, and how to stop the supply', () => {
  const start = createInitialState(SEED);
  const hex = { q: -1, r: 0 };
  const state: SimState = {
    ...start,
    nextId: 4,
    structures: [...start.structures, newStructure(2, 'smelter', hex, { slag: 9 })],
    corridors: [
      { id: 3, from: 1, to: 2, channel: 'solids', tier: 0, flow: 0, status: 'idle', paid: {} },
    ],
  };
  const { lines, actions } = describePanel(state, at(-1, 0)).view!;
  expect(lines).toContain(
    'To remove it, empty it first: 9.0 Waste left, about 1:30 after you unlink what comes in (←).',
  );
  expect(actions).toContainEqual(
    expect.objectContaining({ label: 'Unlink ← Storage Yard (0,-1)', enabled: true }),
  );
  for (const label of ['Move Basic Smelter', 'Remove Basic Smelter']) {
    expect(actions).toContainEqual(
      expect.objectContaining({ label, enabled: false, detail: 'Must be empty of Waste first' }),
    );
  }
});

test('an unreadable signal shows its name and nothing that spoils it', () => {
  const start = createInitialState(SEED);
  const hex = hexesOf(start.map).find((h) => depositAt(start.map, h))!;
  const state = { ...start, map: reveal(start.map, hex, 1, []) };
  const { view } = describePanel(state, { ...NO_FOCUS, hex });
  expect(view).toMatchObject({
    title: `Unreadable Signal (${hex.q},${hex.r})`, lines: ['It cannot be read yet.'],
    actions: [
      { label: 'Re-scan the signal', enabled: false, detail: 'Unreadable Signal' },
      { label: 'Send bot here' },
    ],
  });
  expect(JSON.stringify(view)).not.toMatch(/uranium|electricity|tech|metal|ash|scrap|rock/i);
});

test('a signal can be scanned again once it can be read, without saying how', () => {
  const start = createInitialState(SEED);
  const hex = hexesOf(start.map).find((h) => depositAt(start.map, h))!;
  const map = reveal(start.map, hex, 1, []);
  const claimed = '1'.repeat(64);
  const state: SimState = {
    ...start, techs: ['electricity'],
    map: { ...map, chunks: map.chunks.map((c) => ({ ...c, claimed })) },
  };
  const { view } = describePanel(state, { ...NO_FOCUS, hex });
  expect(view!.lines).toEqual(['Your sensors can read this now. Scan it again.']);
  expect(view!.actions[0]).toMatchObject({ label: 'Re-scan the signal', enabled: true });
  expect(JSON.stringify(view)).not.toMatch(/uranium|electricity/i);
});

test('a claim shows its budget, what storage gives, and what remains', () => {
  const start = createInitialState(SEED);
  const metal = (n: number): SimState => ({
    ...start, structures: [newStructure(1, 'yard', { q: 0, r: -1 }, { scrap: 60, metal: n })],
  });
  const lines = (state: SimState) => describePanel(state, at(2, 0)).view!.lines;
  expect(lines(metal(13))).toEqual(expect.arrayContaining([
    'Budget: 75 EU. Remaining: 0 EU.',
    'From storage: 10 Scrap (10 EU) + 13 Metal (65 EU).',
  ]));
  expect(lines(metal(0))).toContain('Budget: 75 EU. Remaining: 45 EU.');
  expect(describePanel(metal(0), at(2, 0)).view!.actions[0]).toMatchObject({
    label: 'Claim', enabled: true, detail: '75 EU, 3.0 s, waits for 45 more EU',
  });
});

test('claim mode offers the frontier, and a tap there claims', () => {
  const state = createInitialState(SEED);
  const mode = { type: 'claim' } as const;
  expect(modeTargets(state, mode)).toHaveLength(12);
  expect(describePanel(state, { ...NO_FOCUS, mode }).view!.title).toBe('Claim land');
  expect(applyCommand(state, tapCommand(state, mode, { q: 2, r: 0 })!).ok).toBe(true);
  expect(applyCommand(state, tapCommand(state, mode, { q: 5, r: 0 })!).ok).toBe(false);
});

test('the stock bar shows spendable goods in whole units', () => {
  expect(stockItems(createInitialState(SEED))).toEqual([
    { label: 'Scrap', value: '60' },
    { label: 'Metal', value: '0' },
  ]);
});
