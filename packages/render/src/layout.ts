import type { Axial } from '@hex/sim';

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Centre-to-corner distance of a hex, in world units. */
export const HEX_SIZE = 32;

const SQRT3 = Math.sqrt(3);

// Pointy-top layout. Orientation lives in this file only, see docs/SPEC_V1.md.

export const hexToWorld = ({ q, r }: Axial): Point => ({
  x: HEX_SIZE * SQRT3 * (q + r / 2),
  y: HEX_SIZE * 1.5 * r,
});

const ring = (radius: number, offsetDeg: number): Point[] =>
  Array.from({ length: 6 }, (_, i) => {
    const angle = ((60 * i + offsetDeg) * Math.PI) / 180;
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
  });

/** Corners of a hex, relative to its centre. */
export const HEX_CORNERS: readonly Point[] = ring(HEX_SIZE, 30);

/** Placeholder bot: six points, each aimed at the middle of a hex edge. */
export const BOT_POINTS: readonly Point[] = ring(HEX_SIZE * 0.6, 0);
