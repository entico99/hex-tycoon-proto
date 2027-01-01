import { expect, test } from 'vitest';
import { GAP, placePopup, type Box } from '../src/popup.ts';

const free: Box = { left: 270, top: 8, right: 1492, bottom: 740 };
const goal: Box = { left: 530, top: 8, right: 970, bottom: 170 };
const tileAt = (x: number, y: number): Box => ({ left: x - 40, top: y - 35, right: x + 40, bottom: y + 35 });
const size = { width: 300, height: 400 };
const hits = (a: Box, x: number, y: number, s = size) => x < a.right && x + s.width > a.left && y < a.bottom && y + s.height > a.top;

test('it opens beside the tile, on the side with more room', () => {
  expect(placePopup(tileAt(600, 450), size, free, goal, null)).toMatchObject({ x: 640 + GAP, side: 'right' });
  expect(placePopup(tileAt(1200, 450), size, free, goal, null)).toMatchObject({ x: 1160 - GAP - 300, side: 'left' });
});

test('wherever the tile is, it stays on the screen and does not cover the tile', () => {
  for (let x = 300; x <= 1460; x += 20) {
    for (let y = 40; y <= 700; y += 20) {
      const at = placePopup(tileAt(x, y), size, free, goal, null);
      expect(hits(tileAt(x, y), at.x, at.y), `${x} ${y}`).toBe(false);
      expect(at.x >= free.left && at.x + 300 <= free.right && at.y >= free.top && at.y + 400 <= free.bottom, `${x} ${y}`).toBe(true);
      expect(hits(goal, at.x, at.y), `${x} ${y}`).toBe(false);
    }
  }
});

test('it stays on its side while there is room, and waits at the edge when the tile is gone', () => {
  expect(placePopup(tileAt(1000, 450), size, free, goal, 'right').side).toBe('right');
  expect(placePopup(tileAt(1300, 450), size, free, goal, 'right').side).toBe('left');
  expect(placePopup(tileAt(2500, 450), size, free, goal, 'left').x).toBe(free.right - 300);
  expect(placePopup(tileAt(-900, 450), size, free, goal, null).x).toBe(free.left);
});

test('without room beside it, it goes above or below', () => {
  const narrow = { ...free, right: 780 };
  const at = placePopup(tileAt(520, 100), size, narrow, { ...goal, right: 531, bottom: 9 }, null);
  expect(at.y).toBe(135 + GAP);
});
