import type { Axial } from '@hex/sim';
import { EDGES, HEX_SIZE, type Point } from './layout.ts';

/** One layer of a rift, from the scorched ground to the hottest lava: how wide it is, against the crack itself. */
export interface RiftLayer {
  readonly width: number;
  readonly color: string;
  readonly alpha: number;
}

/** Half as wide as the crack is at the wall between two hexes, in world units. */
const HALF_WIDTH = HEX_SIZE * 0.2;
const STEPS = 8;
const OVERLAP = 0.2;

interface Rib {
  readonly at: Point;
  /** To the left of the way, one unit long. */
  readonly left: Point;
  /** Half widths to both sides, and what they would be without any notches. */
  readonly widths: readonly [number, number];
  readonly smooth: number;
}

/** What a crack looks like on one hex: its ribs, and thin cracks that run off it. */
export interface RiftShape {
  readonly ribs: readonly Rib[];
  readonly twigs: readonly (readonly [Point, Point, Point])[];
}

/** Small numbers that look random and are always the same for a hex. For looks only. */
function noiseOf({ q, r }: Axial): (n: number) => number {
  return (n) => {
    let x = Math.imul(q + 211, 0x9e3779b1) ^ Math.imul(r + 977, 0x85ebca6b) ^ Math.imul(n + 1, 0xc2b2ae35);
    x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
    return ((x ^ (x >>> 13)) >>> 0) / 2 ** 32;
  };
}

const wallOf = (side: number): Point => {
  const [a, b] = EDGES[side]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

/**
 * The crack on a hex, around its middle (D69). `sides` are those where it goes on. There it always has the
 * same width and crosses the wall at a right angle, so hexes fit together. Elsewhere it ends in a point.
 */
export function riftShape(hex: Axial, sides: readonly number[]): RiftShape {
  const noise = noiseOf(hex);
  const first = sides[0] ?? Math.floor(noise(90) * 6);
  const tip = (side: number, n: number): Point => {
    const wall = wallOf(side);
    return { x: wall.x * 0.72 + (noise(n) - 0.5) * 9, y: wall.y * 0.72 + (noise(n + 1) - 0.5) * 9 };
  };
  const isOpen = [sides.length > 0, sides.length > 1];
  const a = isOpen[0] ? wallOf(first) : tip(first, 80);
  const b = isOpen[1] ? wallOf(sides[1]!) : tip((first + 3) % 6, 84);
  const ribs = Array.from({ length: STEPS + 1 }, (_, i): Rib => {
    const t = i / STEPS;
    // A curve by way of the middle, like a corridor that bends.
    const [dx, dy] = [(1 - t) * -a.x + t * b.x, (1 - t) * -a.y + t * b.y];
    const length = Math.hypot(dx, dy) || 1;
    const left = { x: dy / length, y: -dx / length };
    const isEnd = i === 0 || i === STEPS;
    // A hair over the wall, so that no seam shows between two hexes.
    const over = i === 0 && isOpen[0] ? -OVERLAP : i === STEPS && isOpen[1] ? OVERLAP : 0;
    const sway = isEnd ? 0 : (noise(i) - 0.5) * 9 * Math.min(1, 2 * t, 2 - 2 * t);
    const fade = Math.min(1, isOpen[0] ? 1 : t * 2.6, isOpen[1] ? 1 : (1 - t) * 2.6);
    const width = (n: number) => HALF_WIDTH * fade * (isEnd ? 1 : 0.7 + 0.6 * noise(n));
    return {
      at: { x: (1 - t) ** 2 * a.x + t ** 2 * b.x + left.x * sway + (dx / length) * over, y: (1 - t) ** 2 * a.y + t ** 2 * b.y + left.y * sway + (dy / length) * over },
      left, widths: [width(20 + i), width(40 + i)], smooth: HALF_WIDTH * fade,
    };
  });
  const twigs = [2, 4, 6].flatMap((i) => {
    if (noise(60 + i) < 0.25) return [];
    const { at, left } = ribs[i]!;
    const way = (noise(70 + i) < 0.5 ? 1 : -1) * (9 + 7 * noise(50 + i));
    const ahead = ribs[i + 1]!.at;
    const along = { x: ahead.x - at.x, y: ahead.y - at.y };
    return [[at, { x: at.x + along.x * 0.7, y: at.y + along.y * 0.7 }, { x: at.x + left.x * way + along.x, y: at.y + left.y * way + along.y }] as const];
  });
  return { ribs, twigs };
}

/** The outline of a layer that is this much wider than the crack. A glow has no notches. */
export const riftOutline = ({ ribs }: RiftShape, width: number, isGlow = false): Point[] => {
  const side = (way: 0 | 1) => ribs.map(({ at, left, widths, smooth }) => {
    const by = (isGlow ? smooth : widths[way]) * width * (way === 0 ? 1 : -1);
    return { x: at.x + left.x * by, y: at.y + left.y * by };
  });
  return [...side(0), ...side(1).reverse()];
};
