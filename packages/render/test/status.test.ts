import { newStructure, type AnyLink, type PortView, type Structure } from '@hex/sim';
import { expect, test } from 'vitest';
import { cuesOf, DEFAULT_THEME, statusMarks } from '../src/renderer.ts';

const grinder = (change: Partial<Structure> = {}): Structure => ({ ...newStructure(1, 'smelter', { q: 0, r: 0 }), speed: 1000, ...change });

test('each state has a mark of its own, and only a machine that runs shows the green one (D62)', () => {
  expect(statusMarks(grinder({ status: 'running' }), false)).toEqual(['working']);
  expect(statusMarks(grinder({ status: 'running', speed: 600 }), true)).toEqual(['throttled']);
  expect(statusMarks(grinder({ status: 'off-grid', speed: 0 }), false)).toEqual(['unpowered']);
  expect(statusMarks(grinder({ status: 'waste-full', speed: 0 }), false)).toEqual(['waste_jammed']);
  expect(statusMarks(grinder({ status: 'packed', speed: 0 }), false)).toEqual(['paused']);
  expect(statusMarks(newStructure(1, 'yard', { q: 0, r: 0 }), false)).toEqual([]);
  // A jam and a shortage at once show both, the power first.
  expect(statusMarks(grinder({ venting: true, speed: 600 }), true)).toEqual(['throttled', 'waste_jammed']);
  const { throttled, waste_jammed: jammed } = DEFAULT_THEME.status;
  expect(throttled).not.toBe(jammed);
});

test('a turn is green where a link joins or stays, a cross where one detaches, and red where a laid corridor is cut', () => {
  const side = (...links: number[]): PortView => ({ way: 'in', links });
  const link = (id: number, pieces: number[] = []) => ({ id, from: 1, to: 2, channel: 'solids', tier: 0, flow: 0, moved: {}, status: 'idle', pieces }) as AnyLink;
  const before = [side(1), side(2), side(3), side(), null, side(4)];
  const after = [side(1), side(), null, side(5), side(), side(6)];
  expect(cuesOf(before, after, { kept: [link(1)], added: [link(5), link(6)], dropped: [link(2), link(3, [9]), link(4)] }))
    .toEqual(['joins', 'detaches', 'blocked', 'joins', undefined, 'detaches']);
});
