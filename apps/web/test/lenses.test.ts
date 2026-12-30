import { readdirSync, readFileSync } from 'node:fs';
import { BLOCKERS, blockersOf, CHANNELS, createInitialState, deserialize, newStructure, tick, type SimState, type StructureKind, type Amounts } from '@hex/sim';
import { isShown } from '@hex/render';
import { expect, test } from 'vitest';
import { keyAction } from '../src/keys.ts';
import { describeLens, LENSES } from '../src/lenses.ts';

const SEED = 7;
/** These buildings and links between them, one tick later. Ids go up from 1. */
function base(list: [StructureKind, number, number, Amounts?][], links: [number, number, ('solids' | 'waste')?][] = []): SimState {
  const start = createInitialState(SEED);
  return tick({
    ...start, nextId: 100,
    structures: list.map(([kind, q, r, units], i) => newStructure(i + 1, kind, { q, r }, units)),
    corridors: links.map(([from, to, channel = 'solids'], i) => (
      { id: 50 + i, from, to, channel, tier: 0, flow: 0, status: 'idle', pieces: [] } as const
    )),
  }, 100, SEED);
}
const lines = (state: SimState, id: Parameters<typeof describeLens>[1]) => describeLens(state, id)!.lines;
/** The number behind each mark in the legend. */
const counts = (state: SimState) => lines(state, 'blockers').map((l) => Number(l.split(': ')[1]));
/** A Focus gives 2.0 to whatever stands around it. */
const [FAR, BESIDE] = [[8, 0], [8, 1]] as const;

test('every channel has a lens, and each lens is there once', () => {
  const ids = LENSES.map((l) => l.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toEqual(expect.arrayContaining(['throughput', 'blockers', ...CHANNELS.map((c) => c.id)]));
  for (const [code, id] of [['KeyZ', 'power'], ['KeyX', 'throughput'], ['KeyV', 'blockers']] as const) {
    expect(keyAction({ code, key: '', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false })).toEqual({ type: 'lens', id });
    expect(keyAction({ code, key: '', shiftKey: false, ctrlKey: true, metaKey: false, altKey: false })).toBeUndefined();
  }
  expect(describeLens(createInitialState(SEED), null)).toBeNull();
});

test('one base for each blocker gets its own mark and no other', () => {
  const bases: [string, SimState][] = [
    ['unpowered', base([['extractor', ...FAR]])],
    ['deficit', base([['focus', ...FAR], ['pump', ...BESIDE], ['pump', 9, 0], ['pump', 7, 1]])],
    ['input', base([['focus', ...FAR], ['smelter', ...BESIDE]])],
    ['output', base([['focus', ...FAR], ['extractor', 8, 1, { scrap: 20 }]])],
    ['waste', base([['focus', ...FAR], ['smelter', 8, 1, { scrap: 10, slag: 30 }]])],
  ];
  expect(bases.map(([b]) => b)).toEqual(BLOCKERS);
  bases.forEach(([blocker, state], i) => {
    expect([...new Set(state.structures.flatMap(blockersOf))]).toEqual([blocker]);
    expect(counts(state).map((n) => n > 0)).toEqual(BLOCKERS.map((_, j) => i === j));
    // The lens points out just those buildings.
    expect(state.structures.filter((s) => isShown(s, 'blockers'))).toEqual(state.structures.filter((s) => blockersOf(s).length > 0));
  });
});

test('a waste jam in a shortage shows both', () => {
  const state = base([['focus', ...FAR], ['smelter', 8, 1, { scrap: 10, slag: 29.98 }], ['pump', 9, 0], ['pump', 7, 1]]);
  expect(blockersOf(state.structures[1]!)).toEqual(expect.arrayContaining(['deficit', 'waste']));
});

test('the power lens lists grids, the shortest first, and what is out of reach', () => {
  const state = base([['focus', ...FAR], ['pump', ...BESIDE], ['pump', 9, 0], ['pump', 7, 1], ['focus', 0, 0], ['extractor', 1, 0], ['pump', -9, 0]]);
  expect(lines(state, 'power')).toEqual([
    '2 grids together: 4.0 made, 4.0 needed per s',
    '⚡ Grid at (8,0): 2.0 made, 3.0 needed, 66% speed, 3 users',
    'Grid at (0,0): 2.0 made, 1.0 needed, 1 user',
    'P Out of reach: 1 building',
  ]);
});

test('the throughput lens adds up what is made, used and brought to depots', () => {
  let state = base([['extractor', 1, 0], ['smelter', 0, 0, { scrap: 10 }], ['depot', -1, 0]], [[1, 2], [2, 3]]);
  for (let i = 0; i < 20; i++) state = tick(state, 100, SEED);
  const [extractor, grinder] = state.structures;
  const text = lines(state, 'throughput');
  expect(text[0]).toBe(`Scrap: ${((extractor!.speed * 2) / 1000).toFixed(1)} made, ${((grinder!.speed * 2) / 1000).toFixed(1)} used per s`);
  expect(text).toEqual(expect.arrayContaining([
    expect.stringMatching(/^Components: \d\.\d made, 0\.0 used per s$/),
    `Brought to Exploration Depots: ${(state.corridors[1]!.flow / 1000).toFixed(1)} per s`,
    expect.stringMatching(/^Corridors: \d of 2 at their limit, 0 blocked$/),
  ]));
});

test('before the first Crystal Focus the power lens says so, and counts what waits for one', () => {
  expect(lines(createInitialState(SEED), 'power')).toEqual(['Nothing makes power yet. A Crystal Focus does']);
  expect(lines(base([['extractor', 1, 0]]), 'power')).toEqual(['Nothing makes power yet. A Crystal Focus does', 'P Out of reach: 1 building']);
});

test('every lens works on every older save, from the first moment on', () => {
  const fixtures = new URL('../../../packages/sim/test/fixtures/', import.meta.url);
  const files = readdirSync(fixtures).filter((f) => /^save-v\d+\.json$/.test(f));
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) {
    let { state, seed } = deserialize(readFileSync(new URL(file, fixtures), 'utf8'));
    for (let i = 0; i < 20; i++) {
      for (const { id } of LENSES) expect(describeLens(state, id)!.lines.join(), `${file} ${id}`).not.toMatch(/NaN|undefined/);
      state = tick(state, 100, seed);
    }
  }
});
