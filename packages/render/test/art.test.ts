import { newStructure } from '@hex/sim';
import { expect, test } from 'vitest';
import { artState, CHANNEL_SHAPES, channelPiece, frameAt, isMoving, spriteOf, type ChannelShape } from '../src/art.ts';

const building = (change: Partial<ReturnType<typeof newStructure>>) =>
  ({ ...newStructure(1, 'smelter', { q: 0, r: 0 }), ...change });

test('every set of two, three or four sides is one shape and a turn, but for sharp bends', () => {
  const seen = new Set<ChannelShape>();
  for (let mask = 0; mask < 64; mask++) {
    const sides = [0, 1, 2, 3, 4, 5].filter((i) => mask & (1 << i));
    if (sides.length < 2 || sides.length > 4) continue;
    // Two sides next to each other: no piece turns that sharply (D64).
    if (sides.length === 2 && [1, 5].includes(sides[1]! - sides[0]!)) {
      expect(channelPiece(sides)).toBeUndefined();
      continue;
    }
    const { shape, turns } = channelPiece(sides)!;
    seen.add(shape);
    expect(CHANNEL_SHAPES[shape].map((s) => (s + turns) % 6).sort()).toEqual(sides);
  }
  expect([...seen].sort()).toEqual(Object.keys(CHANNEL_SHAPES).sort());
});

test('a corridor piece looks the same whichever way goods go', () => {
  expect(channelPiece([4, 0])).toEqual(channelPiece([0, 4]));
  expect(channelPiece([4, 0])).toEqual({ shape: 'bend', turns: 2 });
});

test('the state of a picture names the worst problem', () => {
  expect(artState(building({ status: 'running', speed: 1000, wants: 1000 }))).toBe('working');
  expect(artState(building({ status: 'short-power', speed: 500, wants: 1000 }))).toBe('throttled');
  expect(artState(building({ status: 'off-grid', speed: 0, wants: 1000, venting: true }))).toBe('no_power');
  expect(artState(building({ status: 'waste-full', speed: 0, wants: 0 }))).toBe('waste_jammed');
  expect(artState({ ...building({ status: 'idle', speed: 0, wants: 0 }), kind: 'depot' })).toBe('working');
  expect(artState(building({ status: 'short-input', speed: 0, wants: 0 }))).toBe('paused');
  expect(artState(building({ status: 'packed', speed: 0, wants: 0 }))).toBe('paused');
});

test('only machines that work move, and throttled ones move slower', () => {
  expect(isMoving(building({ status: 'short-input', speed: 0 }))).toBe(false);
  expect(isMoving(building({ status: 'running', speed: 200 }))).toBe(true);
  const motion = { src: '', frames: 4, ticks: 2, box: [0, 0, 1, 1] } as const;
  expect([0, 1, 2, 7, 8].map((t) => frameAt(motion, t, 'working'))).toEqual([0, 0, 1, 3, 0]);
  expect([0, 5, 6].map((t) => frameAt(motion, t, 'throttled'))).toEqual([0, 0, 1]);
});

test('a state without a picture of its own uses the base, and a missing tier the one below', () => {
  const [base, off] = [{ src: 'base', size: 1 }, { src: 'off', size: 1 }];
  const art = { tiers: [{ base, states: { no_power: off } }] };
  expect(spriteOf(art, 0, 'no_power')).toEqual({ sprite: off, isOwn: true });
  expect(spriteOf(art, 3, 'paused')).toEqual({ sprite: base, isOwn: false });
  expect(spriteOf(null, 0, 'working')).toBeUndefined();
});
