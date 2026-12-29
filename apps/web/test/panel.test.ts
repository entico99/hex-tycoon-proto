import {
  applyCommand, buildingAt, createInitialState, depositAt, hexesOf, newStructure, reveal, tick,
  type SimState,
} from '@hex/sim';
import { expect, test } from 'vitest';
import { describePanel, linkTargets, stockItems } from '../src/panel.ts';

const SEED = 7;
const at = (q: number, r: number) => ({ hex: { q, r }, linkFrom: null });
const labels = (state: SimState, focus: ReturnType<typeof at>) =>
  describePanel(state, focus).view!.actions.map((a) => [a.label, a.enabled]);

const press = (state: SimState, focus: ReturnType<typeof at>, label: string): SimState => {
  const { view, intents } = describePanel(state, focus);
  const intent = intents.get(view!.actions.find((a) => a.label === label)!.id)!;
  if (intent.type === 'start-link') return expect.unreachable();
  const result = applyCommand(state, intent);
  return result.ok ? result.state : expect.unreachable(result.reason);
};

test('own land offers every structure, with a reason for each one that is not possible', () => {
  const panel = describePanel(createInitialState(SEED), at(1, 0)).view!;
  expect(panel.title).toBe('Scrap Field (1,0)');
  expect(panel.actions).toMatchObject([
    { label: 'Salvage Extractor', enabled: true, detail: 'Build: Free' },
    { label: 'Basic Smelter', enabled: true, detail: 'Build: 30 Scrap' },
    { label: 'Storage Yard', enabled: true, detail: 'Build: 20 Scrap' },
    { label: 'Basic Waste Processor', enabled: true, detail: 'Build: Free' },
    { label: 'Claim Beacon', enabled: false, detail: 'Needs 30 more Metal' },
    { label: 'Send bot here' },
  ]);
});

test('neighbouring land offers a claim, and fog hides the terrain', () => {
  const state = createInitialState(SEED);
  expect(labels(state, at(2, 0))).toEqual([['Claim', false], ['Send bot here', true]]);
  expect(describePanel(state, at(5, 0)).view!.title).toBe('Unexplored (5,0)');
  expect(describePanel(state, at(99, 0)).view).toBeNull();
});

test('building from the panel, then linking', () => {
  let state = press(createInitialState(SEED), at(1, 0), 'Salvage Extractor');
  expect(labels(state, at(1, 0))).toEqual([
    ['Cancel: Build Salvage Extractor', true], ['Claim Beacon', false], ['Send bot here', true],
  ]);
  for (let i = 0; i < 40; i++) state = tick(state, 100, SEED);
  const extractor = buildingAt(state, { q: 1, r: 0 })!.id;
  expect(linkTargets(state, extractor)).toEqual([{ q: 0, r: -1 }]);
  expect(describePanel(state, { hex: null, linkFrom: extractor }).view!.title).toBe('New corridor');
});

test('a building with waste shows what is left, for how long, and how to stop the supply', () => {
  const start = createInitialState(SEED);
  const hex = { q: -1, r: 0 };
  const state: SimState = {
    ...start,
    nextId: 5,
    structures: [...start.structures, newStructure(3, 'smelter', hex, { slag: 9 })],
    corridors: [
      { id: 4, from: 2, to: 3, channel: 'solids', tier: 0, flow: 0, status: 'idle' },
    ],
  };
  const { lines, actions } = describePanel(state, at(-1, 0)).view!;
  expect(lines).toContain(
    'To remove it, empty it first: 9.0 Waste left, about 1:30 after you unlink what comes in (←).',
  );
  expect(actions).toContainEqual(
    expect.objectContaining({ label: 'Unlink ← Storage Yard (0,-1)', enabled: true }),
  );
  expect(actions).toContainEqual(
    expect.objectContaining({ label: 'Remove Basic Smelter', enabled: false }),
  );
});

test('an unreadable signal shows its name and nothing that spoils it', () => {
  const start = createInitialState(SEED);
  const hex = hexesOf(start.map).find((h) => depositAt(start.map, h))!;
  const state = { ...start, map: reveal(start.map, hex, 1, []) };
  const { view } = describePanel(state, { hex, linkFrom: null });
  expect(view).toMatchObject({
    title: `Unreadable Signal (${hex.q},${hex.r})`, lines: [], actions: [{ label: 'Send bot here' }],
  });
  expect(JSON.stringify(view)).not.toMatch(/uranium|electricity|tech|metal|ash|scrap|rock/i);
});

test('the stock bar shows spendable goods in whole units', () => {
  expect(stockItems(createInitialState(SEED))).toEqual([
    { label: 'Scrap', value: '60' },
    { label: 'Metal', value: '0' },
  ]);
});
