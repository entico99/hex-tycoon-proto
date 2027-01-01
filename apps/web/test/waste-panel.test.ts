import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { wasteland as w } from '@hex/sim';
import { describe, expect, test } from 'vitest';
import { WASTE_ART } from '../src/waste-art.ts';
import { buildPanel, goalOf, jobText, rockyPanel, slotsOf, tilePanel, type View } from '../src/waste-panel.ts';

const view: View = { chosen: null, picked: null, placing: null, isRestarting: false };
const start = w.newGame(1);
const find = (kind: w.FindKind) => w.landOf(1).finds.find((f) => f.kind === kind && w.isOnLand(f.hex))!.hex;
const kiln: w.Building = { id: 1, kind: 'kiln', hex: { q: 0, r: 1 }, stock: {}, recipe: 'brick', workedMs: 0 };

test('every picture is there', () => {
  const files = [WASTE_ART.clay, WASTE_ART.spire, ...Object.values(WASTE_ART.finds).flat(), ...Object.values(WASTE_ART.goods),
    ...Object.values(WASTE_ART.buildings).flatMap(({ src, glow, part }) => [src, glow, part].filter((f) => f !== undefined))];
  expect(files.filter((f) => !existsSync(join(import.meta.dirname, '../public', f)))).toEqual([]);
});

test('the goals follow the game', () => {
  const discovered: w.State = { ...start, discoveries: ['kiln'] };
  const paid: w.State = { ...discovered, buildings: [{ ...kiln, stock: { brick: 15 } }], rocky: { ...start.rocky, pack: { cord: 10 } } };
  expect([start, { ...start, buildings: [{ ...kiln, kind: 'lab' as const, recipe: null }] }, { ...start, research: { id: 'kiln' as const, leftMs: 30_000 } }, discovered, { ...discovered, buildings: [kiln] }, paid]
    .map((s) => goalOf(s).title)).toEqual(['Build a Research Lab', 'Discover Kiln Firing', 'Discovering Kiln Firing', 'Build a Kiln', 'Fire your first bricks', 'You made it!']);
});

test('the pack shows stacks', () => {
  expect(slotsOf({ basalt: 45, peat: 3 })).toEqual([{ good: 'basalt', count: 20 }, { good: 'basalt', count: 20 }, { good: 'basalt', count: 5 }, { good: 'peat', count: 3 }]);
});

describe('panels', () => {
  test('a find offers what it gives, and a find for later offers nothing', () => {
    const grove = tilePanel(start, { ...view, chosen: find('grove') });
    expect(grove.match(/Gather 20/g)).toHaveLength(2);
    expect(tilePanel(start, { ...view, chosen: find('burrow') })).not.toContain('<button');
    expect(tilePanel(start, { ...view, chosen: w.SPIRE })).toContain('Resonance Spire');
    expect(tilePanel(start, { ...view, chosen: { q: 30, r: 0 } })).toBe('');
  });

  test('what is refused says why', () => {
    expect(buildPanel(start, view)).toContain('title="Needs 10 Basalt Block more"');
    expect(buildPanel(start, view)).toContain('title="Needs the discovery Kiln Firing"');
    expect(rockyPanel(start, view)).toContain('title="Needs 5 Basalt more"');
    expect(tilePanel({ ...start, buildings: [kiln] }, { ...view, chosen: kiln.hex })).toContain('Waits for goods');
  });

  test('jobs are named', () => {
    const state = { ...start, buildings: [kiln] };
    expect(jobText(state, { id: 9, done: 3, type: 'craft', recipe: 'cord', count: 5 })).toBe('Make Fiber Cord, 3 of 5');
    expect(jobText(state, { id: 9, done: 0, type: 'fill', building: 1, goods: { clay: 2, peat: 1 } })).toBe('Bring 2 Clay and 1 Peat to the Kiln');
  });
});
