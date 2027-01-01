import { newStructure, type Structure } from '@hex/sim';
import { expect, test } from 'vitest';
import { frameOf, turn, type Machine } from '../src/machines.ts';

const grinder = (status: Structure['status'], speed: number, more: Partial<Structure> = {}): Structure =>
  ({ ...newStructure(1, 'smelter', { q: 0, r: 0 }), status, speed, wants: speed, ...more });
const run = (structure: Structure, ticks: number, before?: Machine) => {
  let machine = before ?? turn(undefined, structure, 0);
  for (let i = 0; i < ticks; i++) machine = turn(machine, structure, 1);
  return machine;
};
const MOTION = { src: '', frames: 4, ticks: 2, box: [0, 0, 1, 1] } as const;

test('whatever holds a building up stops its parts, also while a little still gets through', () => {
  for (const status of ['short-input', 'output-full', 'waste-full'] as const) {
    expect(run(grinder(status, 0), 1).isOn).toBe(false);
    expect(run(grinder(status, 300), 30).isOn).toBe(false);
    expect(run(grinder(status, 300), 30, run(grinder('running', 1000), 30)).isOn).toBe(false);
  }
  expect(run(grinder('idle', 0), 1).isOn).toBe(false);
  expect(run(grinder('off-grid', 0), 1).isOn).toBe(false);
  expect(run(grinder('packed', 1000), 1).isOn).toBe(false);
  expect(run(grinder('running', 300, { venting: true }), 1).isOn).toBe(false);
});

test('one that gets most of its work done moves, at the speed that it works', () => {
  expect(run(grinder('running', 1000), 30).turned).toBeCloseTo(30);
  expect(run(grinder('short-input', 800), 30).turned).toBeCloseTo(24);
  // A shortage of power slows a machine down, but does not stop it. Parts never just twitch.
  const short = run(grinder('short-power', 200, { kind: 'recycler', wants: 1000 }), 30);
  expect(short.isOn).toBe(true);
  expect(short.turned).toBeCloseTo(10);
  // A jam in a shortage stays a jam.
  expect(run(grinder('output-full', 100, { kind: 'recycler', wants: 300 }), 30).isOn).toBe(false);
  // A source of power works, however little of it is used.
  expect(run(grinder('spare-power', 100), 30).turned).toBeCloseTo(30);
});

test('parts stop where they are, and go on from there', () => {
  const on = run(grinder('running', 1000), 5);
  expect(frameOf(MOTION, on)).toBe(2);
  const off = run(grinder('off-grid', 0), 50, on);
  expect(frameOf(MOTION, off)).toBe(2);
  expect(run(grinder('output-full', 0), 10, on).isOn).toBe(false);
  expect(run(grinder('idle', 0), 20, on).isOn).toBe(false);
  expect(frameOf(MOTION, run(grinder('running', 1000), 1, off))).toBe(2);
  expect(frameOf(MOTION, run(grinder('running', 1000), 8, off))).not.toBe(2);
});

test('a building around half its speed does not flicker', () => {
  let machine = run(grinder('running', 1000), 30);
  let flips = 0;
  for (let i = 0; i < 200; i++) {
    const next = turn(machine, grinder('short-input', i % 2 ? 0 : 1000), 1);
    if (next.isOn !== machine.isOn) flips++;
    machine = next;
  }
  expect(flips).toBe(0);
});
