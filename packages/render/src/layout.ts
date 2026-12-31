import { DIRECTIONS, type Axial } from '@hex/sim';

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Centre-to-corner distance of a hex, in world units. */
export const HEX_SIZE = 32;

const SQRT3 = Math.sqrt(3);

// Flat-top layout (D57). Orientation lives in this file only, see docs/SPEC_V1.md.

export const hexToWorld = ({ q, r }: Axial): Point => ({
  x: HEX_SIZE * 1.5 * q,
  y: HEX_SIZE * SQRT3 * (r + q / 2),
});

/** The hex that contains a world point. */
export function worldToHex({ x, y }: Point): Axial {
  const q = x / (HEX_SIZE * 1.5);
  const r = y / (HEX_SIZE * SQRT3) - q / 2;
  const s = -q - r;
  let [rq, rr] = [Math.round(q), Math.round(r)];
  const rs = Math.round(s);
  const [dq, dr, ds] = [Math.abs(rq - q), Math.abs(rr - r), Math.abs(rs - s)];
  // Rounding can break q + r + s = 0. Recompute the coordinate that moved the most.
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return { q: rq || 0, r: rr || 0 }; // `|| 0` turns -0 into 0
}

const ring = (radius: number, offsetDeg: number): Point[] =>
  Array.from({ length: 6 }, (_, i) => {
    const angle = ((60 * i + offsetDeg) * Math.PI) / 180;
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
  });

/** Corners of a hex, relative to its centre. */
export const HEX_CORNERS: readonly Point[] = ring(HEX_SIZE, 0);

/** The two corners of the edge shared with the neighbour in DIRECTIONS[i]. */
export const EDGES: readonly (readonly [Point, Point])[] = DIRECTIONS.map(
  (_, i) => [HEX_CORNERS[(6 - i) % 6]!, HEX_CORNERS[(7 - i) % 6]!],
);

/** Placeholder bot: a body and six feet, each aimed at the middle of a hex edge. */
export const BOT_FEET: readonly Point[] = ring(HEX_SIZE * 0.62, 30);
export const BOT_BODY: readonly Point[] = ring(HEX_SIZE * 0.3, 0);
