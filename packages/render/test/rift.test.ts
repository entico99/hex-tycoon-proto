import { DIRECTIONS, type Axial } from '@hex/sim';
import { expect, test } from 'vitest';
import { HEX_SIZE, hexToWorld } from '../src/layout.ts';
import { riftOutline, riftShape } from '../src/rift.ts';

const on = (hex: Axial, sides: readonly number[]) => {
  const { x, y } = hexToWorld(hex);
  return riftOutline(riftShape(hex, sides), 1).map((p) => ({ x: p.x + x, y: p.y + y }));
};

test('a rift crosses the wall between two hexes in one piece, whatever lies behind (D69)', () => {
  for (let side = 0; side < 6; side++) {
    const from = { q: 3, r: -2 };
    const to = { q: from.q + DIRECTIONS[side]!.q, r: from.r + DIRECTIONS[side]!.r };
    const back = (side + 3) % 6;
    const [a, b] = [on(from, [side, (side + 2) % 6]), on(to, [back])];
    // The outline begins and ends where the crack leaves by its first side.
    const ends = [[a[0]!, b.at(-1)!], [a.at(-1)!, b[0]!]] as const;
    for (const [p, q] of ends) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(0.5);
  }
});

test('a rift looks the same each time and stays on its hex', () => {
  for (let q = -20; q < 20; q++) {
    for (const sides of [[], [q + 20 > 5 ? 2 : 0], [0, 3], [1, 3]]) {
      const hex = { q, r: 5 };
      expect(riftShape(hex, sides)).toEqual(riftShape(hex, sides));
      for (const { x, y } of riftOutline(riftShape(hex, sides), 1.75)) expect(Math.hypot(x, y)).toBeLessThan(HEX_SIZE * 1.1);
    }
  }
});
