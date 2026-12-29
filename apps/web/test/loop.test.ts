import { expect, test } from 'vitest';
import { takeSteps } from '../src/loop.ts';

test('keeps the remainder for the next update', () => {
  expect(takeSteps(250, 100)).toEqual({ steps: 2, pendingMs: 50 });
  expect(takeSteps(99, 100)).toEqual({ steps: 0, pendingMs: 99 });
});

test('drops time beyond the cap instead of building a backlog', () => {
  expect(takeSteps(60_030, 100, 5)).toEqual({ steps: 5, pendingMs: 30 });
});
