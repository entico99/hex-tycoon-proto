import { expect, test } from 'vitest';
import type { Camera } from '../src/camera.ts';
import { centered, changedAt, MARGIN, shownPart, uncovered, type Part } from '../src/layers.ts';
import { remember } from '../src/remember.ts';

const view = { width: 800, height: 600 };
const camera: Camera = { x: 37.3, y: -12.8, zoom: 1.3 };

test('a new frame has the view in its middle, on whole pixels', () => {
  for (const ratio of [1, 1.25, 1.5, 2]) {
    const frame = centered(camera, view, ratio);
    expect([frame.x, frame.y].every(Number.isInteger)).toBe(true);
    const shown = shownPart(frame, camera, view, ratio);
    expect(Math.abs(shown.left - MARGIN * ratio)).toBeLessThanOrEqual(1);
    expect(Math.abs(shown.top - MARGIN * ratio)).toBeLessThanOrEqual(1);
    expect(shown.right - shown.left).toBeCloseTo(view.width * ratio);
    expect(shown.bottom - shown.top).toBeCloseTo(view.height * ratio);
  }
});

test('moving the camera moves the shown part by the same number of screen pixels', () => {
  const frame = centered(camera, view, 2);
  const before = shownPart(frame, camera, view, 2);
  const after = shownPart(frame, { ...camera, x: camera.x + 10 / camera.zoom }, view, 2);
  expect(after.left - before.left).toBeCloseTo(20);
  expect(after.top).toBeCloseTo(before.top);
});

test('zooming in shows a smaller part of the same layer', () => {
  const frame = centered(camera, view, 1);
  const shown = shownPart(frame, { ...camera, zoom: 2 * camera.zoom }, view, 1);
  expect(shown.right - shown.left).toBeCloseTo(view.width / 2);
});

test('only the strips that come into sight are painted', () => {
  const size = { width: 100, height: 80 };
  expect(uncovered(0, 0, size)).toEqual([]);
  expect(uncovered(10, 0, size)).toEqual([{ left: 0, right: 10, top: 0, bottom: 80 }]);
  expect(uncovered(-10, 20, size)).toEqual([
    { left: 90, right: 100, top: 0, bottom: 80 },
    { left: 0, right: 100, top: 0, bottom: 20 },
  ]);
  expect(uncovered(100, 0, size)).toBeNull();
});

test('a change is found where something is new, gone, moved or looks different', () => {
  const part = (x: number, look: string): Part => ({ x, y: 0, look });
  const before = new Map([['same', part(1, 'a')], ['other', part(2, 'a')], ['gone', part(3, 'a')], ['moved', part(4, 'a')]]);
  const after = new Map([['same', part(1, 'a')], ['other', part(2, 'b')], ['moved', part(5, 'a')], ['new', part(6, 'a')]]);
  expect(changedAt(before, after).map((p) => p.x).sort()).toEqual([2, 3, 4, 5, 6]);
  expect(changedAt(after, after)).toEqual([]);
});

test('a remembered result is worked out again only when something asked changes', () => {
  let runs = 0;
  const sum = remember((a: number, b: number) => (runs++, a + b));
  expect([sum(1, 2), sum(1, 2), sum(2, 2), sum(1, 2)]).toEqual([3, 3, 4, 3]);
  expect(runs).toBe(3);
});
