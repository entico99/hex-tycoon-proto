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
 * On which side of a straight line between two centres each corner of a hex lies: the sign says the
 * side, and zero is on the line. Undefined for the two ends, and for hexes off the way.
 */
function cornerSides(from: Axial, to: Axial, hex: Axial): number[] | undefined {
  if (equals(hex, from) || equals(hex, to)) return undefined;
  if (distance(from, hex) + distance(hex, to) !== distance(from, to)) return undefined;
  const [q, r] = [to.q - from.q, to.r - from.r];
  return CORNERS.map((c) => q * (3 * (hex.r - from.r) + c.r) - r * (3 * (hex.q - from.q) + c.q));
}

/**
 * Whether a straight line between two centres runs through the inside of a hex on the way. The
 * ends do not count, and neither does a line that only follows an edge. Whole numbers only.
 */
export function crosses(from: Axial, to: Axial, hex: Axial): boolean {
  const sides = cornerSides(from, to, hex);
  return sides !== undefined && Math.min(...sides) < 0 && Math.max(...sides) > 0;
}

/**
 * What a straight line between two centres passes on the way, from the start on: a hex that it
 * crosses, or the two hexes on both sides of an edge that it follows.
 */
export function wayBetween(from: Axial, to: Axial): Axial[][] {
  const way: Axial[][] = [];
  const beside: Axial[] = [];
  for (let q = Math.min(from.q, to.q); q <= Math.max(from.q, to.q); q++) {
    for (let r = Math.min(from.r, to.r); r <= Math.max(from.r, to.r); r++) {
      const hex = { q, r };
      const sides = cornerSides(from, to, hex);
      if (!sides) continue;
      if (Math.min(...sides) < 0 && Math.max(...sides) > 0) way.push([hex]);
      else if (sides.filter((s) => s === 0).length === 2) {
        const other = beside.find((b) => distance(b, hex) === 1 && distance(from, b) === distance(from, hex));
        if (other) way.push([other, hex]);
        else beside.push(hex);
      }
    }
  }
  return way.sort((a, b) => distance(from, a[0]!) - distance(from, b[0]!));
}

/** Stable string key for maps and logs. */
export const hexKey = (hex: Axial): string => `${hex.q},${hex.r}`;
