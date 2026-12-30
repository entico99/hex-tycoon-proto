import { applyCommand, tick, type SimState } from '@hex/sim';
import { expect, test } from 'vitest';
import { opened } from '../../sim/test/helpers.ts';
import { badgeStyle, compactEu, updateFrontier } from '../src/frontier.ts';

const start = opened(7);
const later = (state: SimState, ticks: number): SimState => {
  for (let i = 0; i < ticks; i++) state = tick(state, 100, 7);
  return state;
};

test('prices are worked out again at most once a second while only the stock changes', () => {
  const first = updateFrontier(undefined, start);
  expect(updateFrontier(first, later(start, 9))).toBe(first);
  const second = updateFrontier(first, later(start, 10));
  expect(second).not.toBe(first);
  // Nothing in it changed, so there is nothing to draw again.
  expect(second.hexes).toBe(first.hexes);
});

test('EU that trickle into the bank do not make the map work harder', () => {
  const first = updateFrontier(undefined, start);
  const richer = { ...start, expansion: { ...start.expansion, bankedEu: 9e9 } };
  expect(updateFrontier(first, { ...richer, elapsedMs: 900 })).toBe(first);
  expect(updateFrontier(first, { ...richer, elapsedMs: 1000 }).hexes).not.toBe(first.hexes);
});

test('orders and loaded saves show at once', () => {
  const rich = { ...start, expansion: { claims: 0, bankedEu: 1e9 } };
  const first = updateFrontier(undefined, rich);
  const ordered = applyCommand(rich, { type: 'claim', hex: { q: 2, r: 0 } });
  if (!ordered.ok) return expect.unreachable();
  expect(updateFrontier(first, ordered.state).hexes).not.toBe(first.hexes);
  const old = updateFrontier(undefined, later(start, 50));
  expect(updateFrontier(old, start)).not.toBe(old);
});

test('the badge style changes only at the zoom band, and claiming always shows numbers', () => {
  expect([0.3, 0.69, 0.7, 2].map((zoom) => badgeStyle(zoom, 0.7, false))).toEqual([
    'chevrons', 'chevrons', 'numbers', 'numbers',
  ]);
  expect(badgeStyle(0.3, 0.7, true)).toBe('numbers');
});

test('prices stay short', () => {
  expect([7, 999, 1000, 1290, 12_345].map(compactEu)).toEqual(['7', '999', '1.0k', '1.2k', '12k']);
});
