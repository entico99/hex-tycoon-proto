import { expect, test } from 'vitest';
import {
  createInitialState,
  deserialize,
  migrate,
  SAVE_VERSION,
  SaveError,
  serialize,
  tick,
} from '../src/index.ts';

const good = () => JSON.parse(serialize(createInitialState(), 7));

test('round trip', () => {
  const state = tick(createInitialState(), 100, 7);
  expect(deserialize(serialize(state, 7))).toMatchObject({ version: SAVE_VERSION, seed: 7, state });
});

test.each([
  ['not JSON', '{oops'],
  ['null', 'null'],
  ['another format', '{"format":"other"}'],
  ['no version', JSON.stringify({ ...good(), version: undefined })],
  ['a newer version', JSON.stringify({ ...good(), version: SAVE_VERSION + 1 })],
  ['no state', JSON.stringify({ ...good(), state: null })],
  ['a bad seed', JSON.stringify({ ...good(), seed: 1.5 })],
  ['a bad chunk', JSON.stringify({ ...good(), state: { ...good().state, map: { chunkSize: 8, chunks: [{}] } } })],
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
