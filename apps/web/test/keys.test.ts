import { expect, test } from 'vitest';
import { keyAction } from '../src/keys.ts';

const press = (code: string, key: string, more = {}) =>
  keyAction({ code, key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...more });

test('digits pick a building by their place, also where they need Shift', () => {
  expect(press('Digit1', '1')).toEqual({ type: 'build', index: 0 });
  expect(press('Digit1', '&')).toEqual({ type: 'build', index: 0 });
  expect(press('Digit0', '0')).toEqual({ type: 'build', index: 9 });
  expect(press('Minus', '-')).toEqual({ type: 'build', index: 10 });
  expect(press('Equal', '=')).toEqual({ type: 'build', index: 11 });
  expect(press('BracketLeft', 'ü')).toEqual({ type: 'build', index: 12 });
});

test('R turns one way, and with Shift the other', () => {
  expect(press('KeyR', 'r')).toEqual({ type: 'rotate', way: 1 });
  expect(press('KeyR', 'R', { shiftKey: true })).toEqual({ type: 'rotate', way: -1 });
});

test('I opens the robot and its cargo', () => {
  expect(press('KeyI', 'i')).toEqual({ type: 'cargo' });
});

test('W and arrow up move the same way, opposite to S', () => {
  expect(press('KeyW', 'w')).toEqual(press('ArrowUp', 'ArrowUp'));
  expect(press('KeyS', 's')).toMatchObject({ x: 0, y: -1 });
});

test('shortcuts of the browser stay with the browser', () => {
  expect(press('KeyR', 'r', { ctrlKey: true })).toBeUndefined();
  expect(press('Digit1', '1', { metaKey: true })).toBeUndefined();
  expect(press('KeyG', 'g')).toBeUndefined();
});
