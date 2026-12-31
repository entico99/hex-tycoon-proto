import { applyCommand, tick, UNIT, type Command, type SimState } from '@hex/sim';
import { expect, test } from 'vitest';
import { lit, opened, outTo } from '../../../packages/sim/test/helpers.ts';
import { createHoverCache, describeHover } from '../src/hover.ts';
import { buildItems, describePanel, moveGhost, NO_FOCUS, placeMode, rotateAt, tapMode, type Mode } from '../src/panel.ts';

const SEED = 7;
const START = opened(SEED);
const [HOME, FIELD, YARD] = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: -1 }];

function order(state: SimState, command: Command): SimState {
  const result = applyCommand(state, command);
  return result.ok ? result.state : expect.unreachable(result.reason);
}
const run = (state: SimState, ticks: number) => {
  for (let i = 0; i < ticks; i++) state = tick(state, 100, SEED);
  return state;
};
const lines = (state: SimState, hex = HOME, mode: Mode | null = null) => describeHover(state, mode, hex).tooltip?.lines;

test('the tooltip tells what stands on a hex, and what land costs', () => {
  expect(describeHover(START, null, YARD).tooltip).toMatchObject({ title: 'Storage Yard', lines: ['60.0 Scrap'] });
  expect(lines(START)).toEqual(['Your land']);
  expect(lines(START, { q: 2, r: 0 })![0]).toMatch(/^Costs \d+ EU\. Missing: \d+ EU$/);
  const rich = { ...START, expansion: { ...START.expansion, bankedEu: 500 * UNIT } };
  expect(lines(rich, { q: 2, r: 0 })![0]).toMatch(/^Can be claimed for \d+ EU$/);
  expect(describeHover(START, null, { q: 5, r: 0 }).tooltip!.title).toBe('Unexplored');
  expect(describeHover(START, null, { q: 99, r: 0 })).toEqual({ tooltip: null, refused: false });
});

test('a running building shows its state and its corridors', () => {
  const state = run(order(lit(START), { type: 'place', kind: 'extractor', hex: { q: 1, r: -1 }, facing: outTo(3), connect: true }), 100);
  expect(lines(state, { q: 1, r: -1 })![0]).toMatch(/^Running.*\(\d+% speed\)$/);
  expect(lines(state, { q: 1, r: -1 })!.some((l) => l.startsWith('→ Storage Yard (0,-1): Haul'))).toBe(true);
});

test('while placing, the reason why a click would be refused shows, and nothing where it fits', () => {
  const mode = { ...placeMode(START, 'extractor', FIELD, false), follows: true as const };
  expect(describeHover(START, mode, FIELD)).toEqual({ tooltip: null, refused: false });
  const onYard = moveGhost(START, mode, YARD, false);
  expect(describeHover(START, onYard, YARD)).toMatchObject({ refused: true, tooltip: { title: 'Not here' } });
});

test('a click on the ghost builds it, one elsewhere takes it there', () => {
  const mode = placeMode(START, 'extractor', FIELD, false);
  expect(tapMode(START, mode, { q: 0, r: 1 })).toMatchObject({ type: 'mode', mode: { hex: { q: 0, r: 1 } } });
  const tap = tapMode(START, mode, FIELD);
  if (tap.type !== 'command') return expect.unreachable();
  expect(order(START, tap.command).jobs).toMatchObject([{ type: 'build', kind: 'extractor', hex: FIELD }]);
});

test('a ghost from the build bar has no Build button, which the mouse could not reach without moving it', () => {
  const mode = { ...placeMode(START, 'smelter', HOME, false), follows: true as const };
  const labels = (m: Mode) => describePanel(START, { ...NO_FOCUS, mode: m }).view!.actions.map((a) => a.label);
  expect(labels(mode)).toEqual(['Rotate', 'Auto-connect: on']);
  expect(labels(placeMode(START, 'smelter', HOME, false))[0]).toBe('Build');
});

test('a ghost from the build bar shows where its goods come from, and what a switch leaves out', () => {
  const mode = { ...placeMode(START, 'extractor', FIELD, false), follows: true as const };
  const about = (state: SimState) => describePanel(state, { ...NO_FOCUS, mode }).view!.lines;
  expect(about(START)).toContain('Takes 20 Scrap from Storage Yard (0,-1).');
  const off = order(START, { type: 'pickup', kind: 'yard', mode: 'block' });
  const refusal = 'Costs 20 Scrap. Missing: 20 Scrap. Not used: 60 Scrap in Storage Yard (build pickup is off)';
  expect(about(off)).toContain(`${refusal}.`);
  expect(describeHover(off, mode, FIELD)).toEqual({ refused: true, tooltip: { title: 'Not here', lines: [refusal] } });
});

test('once the player turned the ghost, it keeps its rotation on the way', () => {
  const mode = { ...placeMode(START, 'smelter', HOME, false), follows: true as const };
  const turned = rotateAt(START, mode, null, -1);
  if (turned.type !== 'mode' || turned.mode.type !== 'place') return expect.unreachable();
  expect(turned.mode.facing).toBe((mode.facing + 1) % 6);
  expect(moveGhost(START, turned.mode, { q: -1, r: 0 }, false).facing).toBe(turned.mode.facing);
});

test('the rotate key shows the building under the mouse turned, both ways and on from there, and leaves the rest alone', () => {
  const state = run(order(START, { type: 'build', kind: 'smelter', hex: HOME, facing: 0 }), 200);
  const facing = (way: 1 | -1) => {
    const turn = rotateAt(state, null, HOME, way);
    return turn.type === 'mode' && turn.mode.type === 'turn' ? turn.mode : undefined;
  };
  // R goes round clockwise, and `facing` counts the other way.
  expect([facing(1), facing(-1)]).toMatchObject([{ facing: 5 }, { facing: 1 }]);
  // The mouse may be anywhere by then.
  expect(rotateAt(state, facing(1)!, null, 1)).toMatchObject({ mode: { type: 'turn', facing: 4 } });
  expect(describeHover(state, null, HOME).tooltip!.lines).toContain('R rotates it: 1 joins');
  expect(rotateAt(state, null, { q: -1, r: 0 }, 1)).toEqual({ type: 'none' });
});

test('the build bar has a key for every building, and says what is still locked', () => {
  const items = buildItems(START, null);
  expect(items.every((i) => i.key !== '')).toBe(true);
  expect(items[0]).toMatchObject({ key: '1', label: 'Salvage Extractor', detail: '20 Scrap', enabled: true });
  expect(items.find((i) => i.id === 'pylon')).toMatchObject({ enabled: false, detail: 'Needs Power Network: tap a heat vent first' });
  expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  expect(items.find((i) => i.id === 'clamp')).toMatchObject({ enabled: true, detail: '40 Scrap' });
});

test('a remembered tooltip is the same as a new one, also after a game step or in another mode', () => {
  const remembered = createHoverCache();
  const place: Mode = { ...placeMode(START, 'yard', HOME, false), follows: true };
  for (const state of [START, run(START, 1)]) {
    for (const mode of [null, place]) {
      for (const hex of [HOME, YARD, FIELD, HOME]) expect(remembered(state, mode, hex)).toEqual(describeHover(state, mode, hex));
    }
  }
  expect(remembered(START, null, HOME)).toBe(remembered(START, null, HOME));
});

test('a Grinder with a waste jam says that nothing takes its waste away, and names the corridor that is not finished', () => {
  const placed = lit(run(order(START, { type: 'place', kind: 'smelter', hex: HOME, facing: outTo(0), connect: false }), 300));
  const jam = { ...placed, structures: placed.structures.map((s) => (s.kind === 'smelter' ? { ...s, venting: true } : s)) };
  const id = jam.structures.find((s) => s.kind === 'smelter')!.id;
  expect(lines(jam)).toContain('⚠ Venting: waste is backing up, because no corridor takes it away');
  const open = { ...jam, pieces: [{ id: 900, hex: FIELD, in: 3, out: 0, channel: 'solids' as const, tier: 0 }] };
  expect(lines(open)!.some((l) => l.startsWith('→ Unfinished corridor, 1 piece.'))).toBe(true);
  const slow = { ...jam, corridors: [{ id: 901, from: id, to: 1, channel: 'waste' as const, pieces: [], tier: 0, flow: 0, moved: {}, status: 'limited' as const }] };
  expect(lines(slow)).toContain('⚠ Venting: waste is backing up faster than its corridor takes it');
});
