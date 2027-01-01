import { expect, test } from 'vitest';
import type { Point } from '../src/layout.ts';
import { newWalker, passes, strideFrame, walk, type Walker } from '../src/walker.ts';

const FRAME = 1 / 60;
const O: Point = { x: 0, y: 0 };
const until = (walker: Walker, target: Point, each: (w: Walker) => void = () => {}) => {
  for (let i = 0; i < 600; i++) {
    const next = walk(walker, target, FRAME);
    if (next === walker) return walker;
    each((walker = next));
  }
  throw new Error('It never arrives');
};

test('a robot turns on the spot first, then walks head first and arrives', () => {
  let wentWhileTurning = 0;
  const end = until(newWalker(O), { x: 0, y: -55 }, (w) => {
    if (Math.abs(Math.cos(w.heading)) > 0.6) wentWhileTurning = Math.max(wentWhileTurning, Math.hypot(w.at.x, w.at.y));
  });
  expect(wentWhileTurning).toBe(0);
  expect(end.at).toEqual({ x: 0, y: -55 });
  expect(Math.sin(end.heading)).toBeCloseTo(-1);
  expect(strideFrame(end, 24, 8)).toBeUndefined();
});

test('it turns the short way round', () => {
  const end = until(newWalker(O, Math.PI * 0.9), { x: -40, y: -20 }, (w) => expect(Math.cos(w.heading)).toBeLessThan(0));
  expect(end.at.x).toBe(-40);
});

test('it goes through the middle of each hex that the robot of the sim passed', () => {
  const corner = { x: 0, y: 55 };
  let nearest = Infinity;
  until(passes(newWalker(O), corner), { x: 48, y: 83 }, ({ at }) => { nearest = Math.min(nearest, Math.hypot(at.x - corner.x, at.y - corner.y)); });
  expect(nearest).toBeLessThan(4);
});

test('it keeps up with the fastest walk, however often that turns', () => {
  // A hex in 0.4 seconds, with a turn by 60 degrees on each.
  let walker = newWalker(O);
  let at = O;
  for (let hex = 0; hex < 20; hex++) {
    const next = { x: at.x + 48, y: at.y + (hex % 2 ? 28 : -28) };
    for (let i = 1; i <= 24; i++) walker = walk(walker, { x: at.x + (48 * i) / 24, y: at.y + ((next.y - at.y) * i) / 24 }, FRAME);
    walker = passes(walker, (at = next));
  }
  expect(Math.hypot(walker.at.x - at.x, walker.at.y - at.y)).toBeLessThan(75);
});

test('far behind, as after a long pause of the page, it starts again where the robot is', () => {
  let walker = newWalker(O);
  for (let i = 1; i < 8; i++) walker = passes(walker, { x: 0, y: 55 * i });
  expect(walk(walker, { x: 0, y: 400 }, 30).at).toEqual({ x: 0, y: 400 });
});

test('legs go by the distance, and begin where they stand', () => {
  expect(strideFrame({ ...newWalker(O), walked: 0.01 }, 24, 8)).toBe(2);
  expect(strideFrame({ ...newWalker(O), walked: 12 }, 24, 8)).toBe(6);
  expect(strideFrame({ ...newWalker(O), walked: 24.01 }, 24, 8)).toBe(2);
});
