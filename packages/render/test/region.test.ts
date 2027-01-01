import { claimHex, createInitialState, hexesOf, hexKey, newStructure, neighbors, type SimState } from '@hex/sim';
import { expect, test } from 'vitest';
import { MIN_ZOOM, minZoomFor, screenToWorld } from '../src/camera.ts';
import { hexToWorld } from '../src/layout.ts';
import { cellAt, cellsIn, openCells, sizeOf, updateRegion } from '../src/region.ts';

// The land as it is drawn, chunk by chunk (D68)

const start = createInitialState(7);
const { region } = updateRegion(undefined, start, []);

test('every hex of the region has a cell, and nothing beyond its edge', () => {
  expect(region.tiles.flatMap((t) => t.cells)).toHaveLength(hexesOf(start.map).length);
  expect(cellAt(region, { q: 59, r: 0 })!.ground).toBe('fog');
  expect(cellAt(region, { q: 59, r: 1 })).toBeUndefined();
  expect(openCells(region).every((c) => c.ground !== 'fog')).toBe(true);
});

test('a claim looks again at the chunks around it only, and the result is the same as from scratch', () => {
  const hex = { q: 6, r: -3 };
  const next: SimState = { ...start, map: claimHex(start.map, hex, []) };
  const { region: after, changed } = updateRegion(region, next, []);
  expect(after.tiles.map((t) => t.cells)).toEqual(updateRegion(undefined, next, []).region.tiles.map((t) => t.cells));
  expect(after.tiles.filter((t, i) => t !== region.tiles[i]).length).toBeLessThanOrEqual(14);
  // What looks different lies close by: the hex, its neighbours and what they show.
  const near = [hex, ...neighbors(hex)].map(hexToWorld);
  expect(changed).not.toBe('all');
  expect(changed.length).toBeGreaterThan(0);
  for (const p of changed as readonly { x: number; y: number }[]) expect(near).toContainEqual(p);
  expect(updateRegion(after, next, []).changed).toEqual([]);
});

test('a tap hides its source, and the rift runs on under it', () => {
  const hex = { q: 0, r: -1 };
  const tapped: SimState = { ...start, structures: [newStructure(1, 'clamp', hex)] };
  const { region: after, changed } = updateRegion(region, tapped, [hex]);
  expect(changed).toEqual([hexToWorld(hex)]);
  expect(cellAt(region, hex)!.source).toBeDefined();
  expect(cellAt(after, hex)!.source).toBeUndefined();
  expect(cellAt(after, hex)!.crack).toHaveLength(1);
});

test('only what lies within is looked up', () => {
  const box = { left: -100, right: 100, top: -80, bottom: 80 };
  const within = ({ x, y }: { x: number; y: number }) => x > box.left && x < box.right && y > box.top && y < box.bottom;
  const found = cellsIn(region, [box], within).map((c) => hexKey(c.hex)).sort();
  expect(found).toEqual(hexesOf(start.map).filter((h) => within(hexToWorld(h))).map(hexKey).sort());
});

test('zooming out goes on until the whole region shows', () => {
  const view = { width: 1920, height: 1080 };
  const zoom = minZoomFor(sizeOf(region), view);
  expect(zoom).toBeLessThan(MIN_ZOOM);
  const corner = screenToWorld({ x: 0, y: 0, zoom }, view, { x: 0, y: 0 });
  for (const h of hexesOf(start.map)) {
    const { x, y } = hexToWorld(h);
    expect(Math.abs(x) < -corner.x && Math.abs(y) < -corner.y).toBe(true);
  }
  expect(minZoomFor({ width: 500, height: 500 }, view)).toBe(MIN_ZOOM);
});
