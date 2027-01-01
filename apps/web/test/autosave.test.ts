import { applyCommand, deserialize, serialize, tick, type SimState } from '@hex/sim';
import { expect, test } from 'vitest';
import { opened } from '../../../packages/sim/test/helpers.ts';
import { AUTO_KEY, BROKEN_KEY, createAutoSave, restore, SAVE_KEY, type Store } from '../src/autosave.ts';

const SEED = 7;

/** Storage in memory. `isFull` makes it refuse writes. */
function memory(items: Record<string, string> = {}) {
  const store = {
    items, isFull: false,
    getItem: (key: string) => items[key] ?? null,
    setItem(key: string, value: string) {
      if (store.isFull) throw new Error('QuotaExceededError');
      items[key] = value;
    },
  };
  return store;
}

const played = (ticks: number): SimState => {
  let state = opened(SEED);
  for (const command of [
    { type: 'build', kind: 'extractor', hex: { q: 1, r: 0 } },
    { type: 'build', kind: 'recycler', hex: { q: 0, r: 0 }, staged: true },
    { type: 'claim', hex: { q: 2, r: 0 }, staged: true },
  ] as const) {
    const result = applyCommand(state, command);
    state = result.ok ? result.state : expect.unreachable();
  }
  for (let i = 0; i < ticks; i++) state = tick(state, 100, SEED);
  return state;
};

test('the game goes on exactly where the auto-save left it, plan included', () => {
  const store = memory();
  const state = played(5);
  createAutoSave(store, 'a', () => serialize(state, SEED), expect.unreachable).save();
  const { save, problem } = restore(store);
  expect(problem).toBeUndefined();
  expect(save).toMatchObject({ seed: SEED, state });
  // The plan could not be paid for. It stays a preview, and the paid job still gets done.
  let [a, b] = [state, save!.state];
  for (let i = 0; i < 100; i++) [a, b] = [tick(a, 100, SEED), tick(b, 100, SEED)];
  expect(b).toEqual(a);
  expect(b.structures).toHaveLength(2);
  expect(b.jobs.map((j) => j.staged)).toEqual([true, true]);
});

test('auto-save never touches what the Save button stored', () => {
  const manual = serialize(played(1), SEED);
  const store = memory({ [SAVE_KEY]: manual });
  createAutoSave(store, 'a', () => serialize(played(9), SEED), expect.unreachable).save();
  expect(store.items[SAVE_KEY]).toBe(manual);
  expect(restore(store).save!.state.tick).toBe(9);
});

test('without an auto-save the game goes on from the Save button, else it is new', () => {
  expect(restore(memory())).toEqual({ save: null });
  expect(restore(memory({ [SAVE_KEY]: serialize(played(4), SEED) })).save!.state.tick).toBe(4);
});

test('an unreadable auto-save is kept aside, and the last good save is used', () => {
  const newer = JSON.stringify({ ...JSON.parse(serialize(played(3), SEED)), version: 999 });
  for (const broken of ['{oops', newer]) {
    const store = memory({ [AUTO_KEY]: broken, [SAVE_KEY]: serialize(played(4), SEED) });
    const { save, problem } = restore(store);
    expect(save!.state.tick).toBe(4);
    expect(problem).toBe('The last game could not be read');
    expect(store.items[BROKEN_KEY]).toBe(broken);
  }
  const all = memory({ [AUTO_KEY]: 'x', [SAVE_KEY]: 'y' });
  all.isFull = true;
  expect(restore(all)).toEqual({ save: null, problem: 'The last game could not be read' });
});

test('a game from before the new sides of buildings starts a new one, says why, and is kept (D67)', () => {
  const old = JSON.stringify({ ...JSON.parse(serialize(played(5), SEED)), version: 27 });
  const store = memory({ [AUTO_KEY]: old });
  expect(restore(store)).toEqual({ save: null, problem: 'That game is from before the new sides of buildings and cannot go on. This is a new one' });
  expect(store.items[BROKEN_KEY]).toBe(old);
});

test('a failure is reported once, and again only after saving has worked', () => {
  const store = memory();
  const heard: string[] = [];
  const autoSave = createAutoSave(store, 'a', () => serialize(played(1), SEED), (text) => heard.push(text));
  store.isFull = true;
  autoSave.save();
  autoSave.save();
  expect(heard).toEqual(['Auto-save does not work: browser storage is full or blocked']);
  store.isFull = false;
  autoSave.save();
  expect(deserialize(store.items[AUTO_KEY]!).state.tick).toBe(1);
  store.isFull = true;
  autoSave.save();
  expect(heard).toHaveLength(2);
});

test('blocked storage starts a new game instead of an error', () => {
  const blocked: Store = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('SecurityError'); },
  };
  expect(restore(blocked)).toEqual({ save: null });
});

test('the tab opened last saves, and the other one leaves it alone', () => {
  const store = memory();
  const tab = (name: string) => createAutoSave(store, name, () => name, expect.unreachable);
  const [first, second] = [tab('a'), tab('b')];
  first.takeOver();
  first.save();
  second.takeOver();
  // The first one has heard of nothing yet, and still must not write.
  first.save();
  second.save();
  first.save();
  expect(store.items[AUTO_KEY]).toBe('b');
  expect([first.hasYielded(), second.hasYielded()]).toEqual([true, false]);
});
