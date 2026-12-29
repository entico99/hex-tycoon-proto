import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { play, run } from './helpers.ts';
import {
  createInitialState,
  deserialize,
  migrate,
  NO_DEPOSIT,
  SAVE_VERSION,
  SaveError,
  serialize,
  UNIT,
} from '../src/index.ts';

/** Mid-build and mid-step, with a corridor, so every part of the state is in the save. */
const busy = () =>
  run(
    play(
      run(play(createInitialState(7), { type: 'build', kind: 'extractor', hex: { q: 1, r: 0 } }), 30),
      { type: 'link', from: 4, to: 2 },
      { type: 'build', kind: 'smelter', hex: { q: -1, r: 0 } },
      { type: 'move', hex: { q: 5, r: 5 } },
    ),
    3,
  );
const good = () => JSON.parse(serialize(busy(), 7));
const broken = (change: (state: any) => void) => {
  const save = good();
  change(save.state);
  return JSON.stringify(save);
};

test('round trip', () => {
  const state = busy();
  expect(state.bot.next).not.toBeNull();
  expect(state.corridors).toHaveLength(1);
  const loaded = deserialize(serialize(state, 7));
  expect(loaded).toEqual({ format: 'hex-tycoon-save', version: SAVE_VERSION, seed: 7, state });
  expect(run(loaded.state, 300)).toEqual(run(state, 300));
});

test.each([
  ['not JSON', '{oops'],
  ['null', 'null'],
  ['another format', '{"format":"other"}'],
  ['no version', JSON.stringify({ ...good(), version: undefined })],
  ['a newer version', JSON.stringify({ ...good(), version: SAVE_VERSION + 1 })],
  ['no state', JSON.stringify({ ...good(), state: null })],
  ['a bad seed', JSON.stringify({ ...good(), seed: 1.5 })],
  ['a bad chunk', broken((s) => (s.map.chunks = [{}]))],
  ['unknown terrain', broken((s) => (s.map.chunks[0].terrain = '?'.repeat(64)))],
  ['short fog data', broken((s) => (s.map.chunks[0].seen = '1'))],
  ['an unknown structure', broken((s) => (s.structures[0].kind = 'turret'))],
  ['a missing stock entry', broken((s) => delete s.structures[1].stock.scrap)],
  ['a fractional amount', broken((s) => (s.structures[1].stock.scrap = 0.5))],
  ['a structure off the map', broken((s) => (s.structures[0].hex = { q: 99, r: 0 }))],
  ['a corridor to nowhere', broken((s) => (s.corridors[0].to = 99))],
  ['a bad tier', broken((s) => (s.corridors[0].tier = 9))],
  ['an unknown deposit', broken((s) => (s.map.chunks[0].deposits = '?'.repeat(64)))],
  ['an unknown technology', broken((s) => (s.techs = ['magic']))],
  ['no purchase price', broken((s) => delete s.structures[2].paid)],
  ['a repeated id', broken((s) => (s.corridors[0].id = 1))],
  ['a bad task', broken((s) => (s.bot.tasks[0].kind = null))],
  ['a bot off the map', broken((s) => (s.bot.hex = null))],
])('rejects %s', (_name, json) => {
  expect(() => deserialize(json)).toThrow(SaveError);
});

test('migrations run in order, one version at a time', () => {
  const steps = {
    1: (s: Record<string, unknown>) => ({ ...s, log: ['1to2'] }),
    2: (s: Record<string, unknown>) => ({ ...s, log: [...(s['log'] as string[]), '2to3'] }),
  };
  expect(migrate({ version: 1 }, steps, 3)).toEqual({ version: 3, log: ['1to2', '2to3'] });
  expect(migrate({ version: 3 }, steps, 3)).toEqual({ version: 3 });
});

test('a missing migration is an error', () => {
  expect(() => migrate({ version: 1 }, {}, 2)).toThrow(SaveError);
});

test('a Phase 0 save gets a region from its seed and keeps its clock', () => {
  const old =
    '{"format":"hex-tycoon-save","version":1,"seed":7,"state":{"tick":42,"elapsedMs":4200,' +
    '"probe":123,"map":{"chunkSize":8,"chunks":[{"cq":0,"cr":0}]}}}';
  expect(deserialize(old).state).toEqual({ ...createInitialState(7), tick: 42, elapsedMs: 4200 });
});

test('a Phase 1 save from before deposits keeps everything and stays playable', () => {
  const json = readFileSync(join(import.meta.dirname, 'fixtures/save-v2.json'), 'utf8');
  const old = JSON.parse(json).state;
  const { state, seed } = deserialize(json);
  expect(state.techs).toEqual([]);
  expect(state.structures.map((s) => s.paid)).toEqual([{}, {}, {}, { scrap: 30 * UNIT }]);
  expect(state).toMatchObject({ ...old });

  // Deposits come from the seed, but never under land that was already seen.
  const fresh = createInitialState(seed).map;
  state.map.chunks.forEach((chunk, c) => {
    [...chunk.deposits].forEach((code, i) => {
      expect(code).toBe(chunk.seen[i] === '0' ? fresh.chunks[c]!.deposits[i] : NO_DEPOSIT);
    });
  });
  expect(deserialize(serialize(run(state, 500), seed)).state).toEqual(run(state, 500));
});

test.each([
  ['Phase 0', '{"format":"hex-tycoon-save","version":1,"seed":7,"state":null}'],
  ['Phase 1', '{"format":"hex-tycoon-save","version":2,"seed":7,"state":{"map":{}}}'],
])('a damaged %s save is refused, not migrated', (_name, json) => {
  expect(() => deserialize(json)).toThrow(SaveError);
});
