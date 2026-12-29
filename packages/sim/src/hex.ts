/** Axial hex coordinates. The implied cube coordinate is s = -q - r. */
export interface Axial {
  readonly q: number;
  readonly r: number;
}

/**
 * The six edge directions, in rotational order.
 * Index i and (i + 3) % 6 are opposite edges.
 */
export const DIRECTIONS: readonly Axial[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export const add = (a: Axial, b: Axial): Axial => ({ q: a.q + b.q, r: a.r + b.r });

export const equals = (a: Axial, b: Axial): boolean => a.q === b.q && a.r === b.r;

/** The six neighbours, in DIRECTIONS order. */
export const neighbors = (hex: Axial): Axial[] => DIRECTIONS.map((d) => add(hex, d));

/** Number of steps between two hexes. */
export function distance(a: Axial, b: Axial): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

/** Corners of a hex around its centre, in thirds of an axial step. */
const CORNERS = DIRECTIONS.map((d, i) => add(d, DIRECTIONS[(i + 1) % 6]!));

/**
 * Whether a straight line between two centres runs through the inside of a hex on the way. The
 * ends do not count, and neither does a line that only follows an edge. Whole numbers only.
 */
export function crosses(from: Axial, to: Axial, hex: Axial): boolean {
  if (equals(hex, from) || equals(hex, to)) return false;
  if (distance(from, hex) + distance(hex, to) !== distance(from, to)) return false;
  const [q, r] = [to.q - from.q, to.r - from.r];
  const sides = CORNERS.map((c) => q * (3 * (hex.r - from.r) + c.r) - r * (3 * (hex.q - from.q) + c.q));
  return Math.min(...sides) < 0 && Math.max(...sides) > 0;
}

/** Stable string key for maps and logs. */
export const hexKey = (hex: Axial): string => `${hex.q},${hex.r}`;
