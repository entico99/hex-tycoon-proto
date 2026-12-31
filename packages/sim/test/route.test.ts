import { expect, test } from 'vitest';
import { applyCommand, distance, pieceWay, type Axial, type SimState } from '../src/index.ts';
import { base, ownAll } from './helpers.ts';

const hex = (q: number, r: number): Axial => ({ q, r });
/** Ash everywhere, so that only what a test puts there is in the way. */
const plain = (state: SimState): SimState => ({
  ...state,
  map: { ...state.map, chunks: state.map.chunks.map((c) => ({ ...c, terrain: 'a'.repeat(64), seen: '1'.repeat(64), claimed: '1'.repeat(64) })) },
});

test('a way for pieces runs straight, touches all along, and stops before a building', () => {
  const state = plain(base(['extractor', hex(-3, 0)], ['smelter', hex(2, 0)]));
  const straight = [hex(-2, 0), hex(-1, 0), hex(0, 0), hex(1, 0)];
  expect(pieceWay(state, hex(-3, 0), hex(1, 0))).toEqual(straight);
  expect(pieceWay(state, hex(-3, 0), hex(2, 0))).toEqual(straight);
  expect(pieceWay(state, hex(1, 0), hex(2, 0))).toEqual([]);
  expect(pieceWay(state, hex(-3, 0), hex(-2, 0))).toEqual([hex(-2, 0)]);
});

test('it goes around what is in the way, and what is to be avoided', () => {
  const state = plain(base(['extractor', hex(-2, 0)], ['yard', hex(0, 0)]));
  const around = (avoid: Axial[] = []) => {
    const way = pieceWay(state, hex(-2, 0), hex(2, 0), avoid)!;
    [hex(-2, 0), ...way].slice(0, -1).forEach((h, i) => expect(distance(h, way[i]!)).toBe(1));
    return way;
  };
  expect(around()).toHaveLength(5);
  expect(around()).not.toContainEqual(hex(0, 0));
  const first = around()[1]!;
  expect(around([first])).not.toContainEqual(first);
});

test('it makes no turn that a piece cannot, also right where it goes on (D64)', () => {
  const state = plain(base(['extractor', hex(-3, 0)]));
  const from = hex(0, 0);
  for (const before of [hex(-1, 0), hex(0, 1), hex(1, -1)]) {
    for (const to of [hex(2, 0), hex(-2, 1), hex(1, -2), hex(0, 2), hex(-1, 1)]) {
      const way = pieceWay(state, from, to, [before], before)!;
      const all = [before, from, ...way];
      expect(way.at(-1)).toEqual(to);
      all.slice(2).forEach((h, i) => {
        expect(distance(h, all[i + 1]!)).toBe(1);
        // Hexes two apart never touch: that would be a sharp bend, or the way back.
        expect(distance(h, all[i]!)).toBe(2);
      });
    }
  }
});

test('there is no way over land that is not claimed, and none where the order would be refused', () => {
  const state = base(['extractor', hex(1, 0)]);
  expect(pieceWay(state, hex(1, 0), hex(3, 0))).toBeUndefined();
  const own = ownAll(state);
  for (const to of [hex(-1, 0), hex(0, 1), hex(-2, 2), hex(3, -2)]) {
    const way = pieceWay(own, hex(1, 0), to);
    if (!way?.length) continue;
    // Each hex on its own, whatever the sides of the Extractor say.
    for (const h of way) expect(applyCommand(own, { type: 'lay', hex: h, in: 0, out: 3, channel: 'solids' }).ok).toBe(true);
  }
});
