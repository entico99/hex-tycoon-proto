import { applyCommand, createInitialState, portsOf, portViews, tick, UNIT, type Command, type SimState } from '@hex/sim';
import { expect, test } from 'vitest';
import { opened } from '../../sim/test/helpers.ts';
import { createPortCache, sameLayout } from '../src/ports.ts';

const SEED = 7;
const order = (state: SimState, command: Command): SimState => {
  const result = applyCommand(state, command);
  return result.ok ? result.state : expect.unreachable(result.reason);
};

test('the remembered sides are always those that the sim gives, while a base is built and changed', () => {
  const ports = createPortCache();
  const start = opened(SEED);
  let state: SimState = { ...start, structures: start.structures.map((s) => ({ ...s, stock: { ...s.stock, scrap: 100 * UNIT } })) };
  const check = () => {
    for (const { id } of state.structures) {
      expect(ports.of(state, id)).toEqual(portsOf(state, id));
      expect(ports.views(state, id)).toEqual(portViews(state, id));
    }
  };
  state = order(state, { type: 'place', kind: 'smelter', hex: { q: 0, r: 0 }, facing: 5, connect: true });
  state = order(state, { type: 'place', kind: 'extractor', hex: { q: 1, r: 0 }, facing: 0, connect: true });
  state = order(state, { type: 'place', kind: 'yard', hex: { q: -1, r: 0 }, facing: 0, connect: true });
  for (let i = 0; i < 400; i++) {
    state = tick(state, 100, SEED);
    check();
  }
  expect(state.corridors.length).toBeGreaterThan(0);
  const yard = state.structures.find((s) => s.kind === 'yard' && s.hex.q === -1)!;
  state = order(state, { type: 'side', structure: yard.id, side: 3, way: 'out' });
  check();
  const grinder = state.structures.find((s) => s.kind === 'smelter')!;
  for (const facing of [0, 1, 2, 3, 4, 5]) {
    state = order(state, { type: 'rotate', structure: grinder.id, facing });
    check();
  }
  state = order(state, { type: 'unlink', corridor: state.corridors[0]!.id });
  check();
});

test('a tick without a finished job keeps the layout', () => {
  const state = createInitialState(SEED);
  expect(sameLayout(state, tick(state, 100, SEED))).toBe(true);
});
