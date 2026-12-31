import { DIRECTIONS } from '@hex/sim';
import { expect, test } from 'vitest';
import { BOT_FEET, EDGES, HEX_SIZE, hexToWorld, worldToHex } from '../src/layout.ts';
import { HOME, MAX_ZOOM, MIN_ZOOM, pan, screenToWorld, zoomAt } from '../src/camera.ts';

const view = { width: 800, height: 600 };

test('each bot foot aims at one neighbouring hex, through the shared edge', () => {
  const angle = (p: { x: number; y: number }) =>
    Math.round((Math.atan2(p.y, p.x) * 180) / Math.PI + 360) % 360;
  const sorted = (points: readonly { x: number; y: number }[]) =>
    points.map(angle).sort((a, b) => a - b);
  expect(sorted(BOT_FEET)).toEqual(sorted(DIRECTIONS.map(hexToWorld)));
});

test('zoom keeps the point under the cursor in place', () => {
  const camera = { x: 40, y: -12, zoom: 1.5 };
  const anchor = { x: 100, y: 450 };
  const before = screenToWorld(camera, view, anchor);
  const after = screenToWorld(zoomAt(camera, view, anchor, 1.7), view, anchor);
  expect(after.x).toBeCloseTo(before.x);
  expect(after.y).toBeCloseTo(before.y);
});

test('zoom is clamped', () => {
  expect(zoomAt(HOME, view, { x: 0, y: 0 }, 1e6).zoom).toBe(MAX_ZOOM);
  expect(zoomAt(HOME, view, { x: 0, y: 0 }, 1e-6).zoom).toBe(MIN_ZOOM);
});

test('dragging right moves the view left, scaled by zoom', () => {
  expect(pan({ x: 0, y: 0, zoom: 2 }, 10, -20)).toEqual({ x: -5, y: 10, zoom: 2 });
});

test('worldToHex finds the hex around any point near its centre', () => {
  for (let q = -9; q <= 9; q++) {
    for (let r = -9; r <= 9; r++) {
      const { x, y } = hexToWorld({ q, r });
      for (const [dx, dy] of [[0, 0], [26, 0], [-26, 0], [0, 30], [0, -30], [20, 15]] as const) {
        expect(worldToHex({ x: x + dx, y: y + dy })).toEqual({ q, r });
      }
    }
  }
});

test('edge i lies halfway to neighbour i', () => {
  DIRECTIONS.forEach((d, i) => {
    const [a, b] = EDGES[i]!;
    const n = hexToWorld(d);
    expect((a.x + b.x) / 2).toBeCloseTo(n.x / 2);
    expect((a.y + b.y) / 2).toBeCloseTo(n.y / 2);
  });
});

test('at the closest zoom the edge of a hex is 200 pixels long', () => {
  const { zoom } = zoomAt(HOME, view, { x: 0, y: 0 }, 1000);
  expect(zoom * HEX_SIZE).toBe(200);
});
