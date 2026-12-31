import { add, DIRECTIONS, equals, hexKey, type Axial } from './hex.ts';
import { checkPiecePlace, openJobs } from './jobs.ts';
import { bendReason, oppositeSide, sideToward } from './lines.ts';
import type { SimState } from './state.ts';

/** The sides that a way may leave a hex by, if it came with this heading (D64). */
const onward = (heading: number): number[] =>
  DIRECTIONS.flatMap((_, out) => (bendReason({ in: oppositeSide(heading), out }) ? [] : [out]));

/**
 * The shortest way for new pieces to go on from a hex to another one, over hexes that are free for
 * them (D42), without a turn that no piece can make (D64). `to` is part of the way only if it is free
 * itself. Of several ways it takes the one nearest to a straight line. Undefined if there is none.
 * `before` is the hex from which the corridor comes to `from`, if it lies already.
 */
export function pieceWay(state: SimState, from: Axial, to: Axial, avoid: readonly Axial[] = [], before?: Axial): Axial[] | undefined {
  const jobs = openJobs(state);
  const known = new Map<string, boolean>();
  const isFree = (hex: Axial): boolean => {
    const key = hexKey(hex);
    const free = known.get(key) ?? (!avoid.some((h) => equals(h, hex)) && checkPiecePlace(state, hex, jobs) === undefined);
    known.set(key, free);
    return free;
  };
  const back = (hex: Axial, side: number): Axial => add(hex, DIRECTIONS[oppositeSide(side)]!);

  // Counted from the end, by the hex and the side that the way leaves it by.
  const keyOf = (hex: Axial, side: number) => `${hexKey(hex)}>${side}`;
  const steps = new Map<string, number>();
  const open: { readonly hex: Axial; readonly side: number }[] = [];
  const reach = (hex: Axial, side: number, count: number) => {
    const key = keyOf(hex, side);
    if (steps.has(key) || equals(hex, to) || !(equals(hex, from) || isFree(hex))) return;
    steps.set(key, count);
    open.push({ hex, side });
  };
  const starts = before ? onward(sideToward(before, from)) : DIRECTIONS.map((_, side) => side);
  DIRECTIONS.forEach((_, side) => reach(back(to, side), side, 1));
  for (const { hex, side } of open) {
    if (equals(hex, from)) {
      if (starts.includes(side)) break;
      continue;
    }
    // Turns are alike both ways: what may follow a heading may also come before it.
    for (const heading of onward(side)) reach(back(hex, heading), heading, steps.get(keyOf(hex, side))! + 1);
  }

  const offLine = (hex: Axial) =>
    Math.abs((hex.q - from.q) * (to.r - from.r) - (hex.r - from.r) * (to.q - from.q));
  const way: Axial[] = [];
  let sides = starts;
  for (let at = from; !equals(at, to);) {
    const ways = sides.flatMap((side) => {
      const left = steps.get(keyOf(at, side));
      return left === undefined ? [] : [{ side, left, next: add(at, DIRECTIONS[side]!) }];
    });
    if (ways.length === 0) return undefined;
    const best = ways.reduce((a, b) => (b.left < a.left || (b.left === a.left && offLine(b.next) < offLine(a.next)) ? b : a));
    at = best.next;
    // A way with little room could only turn by crossing itself.
    if (way.some((h) => equals(h, at))) return undefined;
    way.push(at);
    sides = onward(best.side);
  }
  return isFree(to) ? way : way.slice(0, -1);
}
