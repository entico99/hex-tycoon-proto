import { equals, hexKey, neighbors, type Axial } from './hex.ts';
import { checkPiecePlace, openJobs } from './jobs.ts';
import type { SimState } from './state.ts';

/**
 * The shortest way for new pieces to go on from a hex to another one, over hexes that are free for
 * them (D42). `to` is part of the way only if it is free itself. Of several ways it takes the one
 * nearest to a straight line. Undefined if there is none.
 */
export function pieceWay(state: SimState, from: Axial, to: Axial, avoid: readonly Axial[] = []): Axial[] | undefined {
  const jobs = openJobs(state);
  const isFree = (hex: Axial) => !avoid.some((h) => equals(h, hex)) && checkPiecePlace(state, hex, jobs) === undefined;
  const isEndFree = isFree(to);
  if (neighbors(from).some((n) => equals(n, to))) return isEndFree ? [to] : [];

  // Counted from the end, so that the way can be followed from the start.
  const steps = new Map([[hexKey(to), 0]]);
  const open = [to];
  for (const hex of open) {
    if (steps.has(hexKey(from))) break;
    for (const n of neighbors(hex)) {
      if (steps.has(hexKey(n)) || !(equals(n, from) || isFree(n))) continue;
      steps.set(hexKey(n), steps.get(hexKey(hex))! + 1);
      open.push(n);
    }
  }
  if (!steps.has(hexKey(from))) return undefined;

  const offLine = (hex: Axial) =>
    Math.abs((hex.q - from.q) * (to.r - from.r) - (hex.r - from.r) * (to.q - from.q));
  const way: Axial[] = [];
  for (let at = from; !equals(at, to);) {
    const left = steps.get(hexKey(at))!;
    at = neighbors(at).filter((n) => steps.get(hexKey(n)) === left - 1)
      .reduce((a, b) => (offLine(b) < offLine(a) ? b : a));
    way.push(at);
  }
  return isEndFree ? way : way.slice(0, -1);
}
