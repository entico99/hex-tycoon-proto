import type { ChannelId } from './channels.ts';
import { add, DIRECTIONS, equals, hexKey, type Axial } from './hex.ts';
import type { Job, Piece, SimState } from './state.ts';

/** The side of a hex that borders a hex beside it, in DIRECTIONS order, or -1 if they do not touch. */
export const sideToward = (from: Axial, to: Axial): number =>
  DIRECTIONS.findIndex((d) => equals(add(from, d), to));

export const oppositeSide = (side: number): number => (side + 3) % 6;

export interface PieceShape {
  readonly id: string;
  readonly label: string;
  /** Sides from IN to OUT, in DIRECTIONS order. */
  readonly turn: number;
}

/**
 * Every way that OUT can lie from IN (D42). A corridor turns by 60 degrees at most on one hex, so a
 * sharper turn takes two bends (D64). "Shape" steps through them in this order.
 */
export const PIECE_SHAPES: readonly PieceShape[] = [
  { id: 'straight', label: 'Straight', turn: 3 },
  { id: 'wide-left', label: 'Bend left', turn: 2 },
  { id: 'wide-right', label: 'Bend right', turn: 4 },
];

/** The two sides of a piece. */
export type Bend = Pick<Piece, 'in' | 'out'>;

/** Undefined for a sharp bend, which only games from before D64 can have. */
export const shapeOf = (bend: Bend): PieceShape | undefined =>
  PIECE_SHAPES.find((s) => s.turn === (bend.out - bend.in + 6) % 6);

/** Why no piece can be made that way. */
export const bendReason = (bend: Bend): string | undefined =>
  (bend.in === bend.out ? 'IN and OUT need two different sides'
    : shapeOf(bend) ? undefined : 'A corridor turns by 60° at most on one hex. Take two hexes for a sharper turn');

/** The same shape, turned by one side. */
export const turnBend = (bend: Bend): Bend => ({ in: (bend.in + 1) % 6, out: (bend.out + 1) % 6 });

/** The next shape, with IN where it was. */
export function nextShape(bend: Bend): Bend {
  const next = PIECE_SHAPES[(PIECE_SHAPES.findIndex((s) => s === shapeOf(bend)) + 1) % PIECE_SHAPES.length]!;
  return { in: bend.in, out: (bend.in + next.turn) % 6 };
}

/** The hex that a piece takes from, and the one it gives to. */
export const hexBefore = (piece: Pick<Piece, 'hex' | 'in'>): Axial => add(piece.hex, DIRECTIONS[piece.in]!);
export const hexAfter = (piece: Pick<Piece, 'hex' | 'out'>): Axial => add(piece.hex, DIRECTIONS[piece.out]!);

/** The pieces that lie, and those that are ordered or planned in these jobs. One under a planned Junction is gone (D63). */
export const piecesOf = (state: SimState, others: readonly Job[]): readonly Piece[] => {
  const laid = others.flatMap((j): Piece[] =>
    (j.type === 'lay' ? [{ id: j.id, hex: j.hex, in: j.in, out: j.out, channel: j.channel, tier: 0 }] : []));
  const under = others.filter((j) => j.type === 'build');
  const left = under.length === 0 ? state.pieces : state.pieces.filter((p) => !under.some((j) => equals(j.hex, p.hex)));
  return laid.length > 0 ? [...left, ...laid] : left;
};

export const pieceAt = (state: SimState, hex: Axial): Piece | undefined =>
  state.pieces.find((p) => equals(p.hex, hex));

/** Pieces that hand on to each other, in the order that goods go (D42). */
export interface Line {
  readonly pieces: readonly Piece[];
  readonly channel: ChannelId;
  /** The building at each end, or null where the line is open. */
  readonly from: number | null;
  readonly to: number | null;
  /** It has no ends, because it runs in a circle. */
  readonly isRing: boolean;
}

export type JoinedLine = Line & { readonly from: number; readonly to: number };

/** Whether there is a building at both ends. Whether they fit is another matter. */
export const hasBothEnds = (line: Line): line is JoinedLine => line.from !== null && line.to !== null;

/**
 * Follows the pieces from OUT to IN. Each has one of both, so a line never splits or merges, and
 * every piece is in exactly one line.
 */
export function traceLines(
  pieces: readonly Piece[], sites: readonly { readonly id: number; readonly hex: Axial }[],
): Line[] {
  if (pieces.length === 0) return [];
  const byHex = new Map(pieces.map((p) => [hexKey(p.hex), p]));
  const siteAt = new Map(sites.map((s) => [hexKey(s.hex), s.id]));
  const after = (p: Piece): Piece | undefined => {
    const next = byHex.get(hexKey(hexAfter(p)));
    return next && next.channel === p.channel && next.in === oppositeSide(p.out) ? next : undefined;
  };
  const hasBefore = new Set(pieces.map(after));
  const seen = new Set<Piece>();
  const follow = (first: Piece, isRing: boolean): Line => {
    const line: Piece[] = [];
    for (let at: Piece | undefined = first; at && !seen.has(at); at = after(at)) {
      seen.add(at);
      line.push(at);
    }
    return {
      pieces: line, channel: first.channel, isRing,
      from: isRing ? null : (siteAt.get(hexKey(hexBefore(first))) ?? null),
      to: isRing ? null : (siteAt.get(hexKey(hexAfter(line.at(-1)!))) ?? null),
    };
  };
  const lines = pieces.filter((p) => !hasBefore.has(p)).map((p) => follow(p, false));
  // Whatever is left has a piece before every piece.
  for (const p of pieces) if (!seen.has(p)) lines.push(follow(p, true));
  return lines;
}
