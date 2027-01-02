import { add, distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import { SIGNAL, STEP_MS } from './waste-data.ts';
import { canWalk, type Land } from './waste-land.ts';

/** Where the signal of the base reaches, and how Rocky walks by it (D90). */

const START: Axial = { q: 0, r: 0 };

export interface Signal {
  /** Every tile that can be seen, the nearest to the base first. */
  readonly seen: readonly Axial[];
  /** How many of them have signal. Those come first. */
  readonly clear: number;
  /** Tiles from here to the nearest source, for all that can be seen. */
  readonly steps: ReadonlyMap<string, number>;
  /** How far out the last of them lies. */
  readonly far: number;
}

/** The sources that are joined to the place where Rocky woke, each within range of another one. Only those count. */
function joined(sources: readonly Axial[]): readonly Axial[] {
  // Squares as wide as the range, so that only the nine around a source have to be looked at.
  const squareOf = ({ q, r }: Axial): Axial => ({ q: Math.floor(q / SIGNAL.range), r: Math.floor(r / SIGNAL.range) });
  const left = new Map<string, Axial[]>();
  for (const hex of sources) {
    const key = hexKey(squareOf(hex));
    const here = left.get(key);
    if (here) here.push(hex);
    else left.set(key, [hex]);
  }
  const found = [START];
  for (const hex of found) {
    const square = squareOf(hex);
    for (let q = -1; q <= 1; q++) {
      for (let r = -1; r <= 1; r++) {
        const key = hexKey(add(square, { q, r }));
        const others = left.get(key);
        if (!others) continue;
        const isNear = (h: Axial) => distance(h, hex) <= SIGNAL.range;
        found.push(...others.filter(isNear));
        left.set(key, others.filter((h) => !isNear(h)));
      }
    }
  }
  return found;
}

export function makeSignal(sources: readonly Axial[]): Signal {
  const steps = new Map<string, number>();
  const seen: Axial[] = [];
  let clear = 0;
  let far = 0;
  let edge = joined(sources);
  for (let step = 0; step <= SIGNAL.range + SIGNAL.sight; step++) {
    const next: Axial[] = [];
    for (const hex of edge) {
      const key = hexKey(hex);
      if (steps.has(key)) continue;
      steps.set(key, step);
      seen.push(hex);
      far = Math.max(far, distance(START, hex));
      next.push(...neighbors(hex));
    }
    if (step === SIGNAL.range) clear = seen.length;
    edge = next;
  }
  return { seen, clear, steps, far };
}

/** How many tiles beyond the signal this is: 0 within it, and Infinity where nobody can see. */
export const pastSignal = ({ steps }: Signal, hex: Axial): number => Math.max(0, (steps.get(hexKey(hex)) ?? Infinity) - SIGNAL.range);

/** How long Rocky takes for a step onto a tile. */
export const stepTime = (signal: Signal, hex: Axial): number =>
  Math.floor((STEP_MS * (100 + SIGNAL.slower * Math.min(SIGNAL.past, pastSignal(signal, hex)))) / 100);

/** So many tiles are looked at for one way, at most. Nothing on the land takes nearly as many to walk around. */
const MOST = 50_000;

/**
 * The next tile on the quickest way, or undefined if there is none. To a tile that nobody can walk on it goes until beside it.
 * It never leads further than Rocky can go, unless Rocky is out there already, because the base has lost a part.
 */
export function stepToward(land: Land, signal: Signal, from: Axial, to: Axial): Axial | undefined {
  const isLost = pastSignal(signal, from) > SIGNAL.past;
  const isOpen = (hex: Axial) => canWalk(land, hex) && (isLost || pastSignal(signal, hex) <= SIGNAL.past);
  const near = canWalk(land, to) ? 0 : 1;
  interface Step { readonly hex: Axial; readonly spent: number; readonly left: number; readonly total: number; readonly first: Axial | undefined }
  const isSooner = (a: Step, b: Step) => a.total < b.total || (a.total === b.total && a.left < b.left);
  // A heap, the best step at the top.
  const open: Step[] = [];
  const push = (step: Step) => {
    let i = open.push(step) - 1;
    for (let up = (i - 1) >> 1; i > 0 && isSooner(step, open[up]!); up = (i - 1) >> 1) {
      open[i] = open[up]!;
      i = up;
    }
    open[i] = step;
  };
  const pop = (): Step => {
    const top = open[0]!;
    const last = open.pop()!;
    if (open.length === 0) return top;
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= open.length) break;
      if (down + 1 < open.length && isSooner(open[down + 1]!, open[down]!)) down++;
      if (!isSooner(open[down]!, last)) break;
      open[i] = open[down]!;
      i = down;
    }
    open[i] = last;
    return top;
  };
  const stepOn = (hex: Axial, spent: number, first: Axial | undefined) => {
    const left = Math.max(0, distance(hex, to) - near) * STEP_MS;
    push({ hex, spent, left, total: spent + left, first });
  };
  const done = new Set<string>();
  stepOn(from, 0, undefined);
  while (open.length > 0 && done.size < MOST) {
    const { hex, spent, first } = pop();
    if (distance(hex, to) <= near && !equals(hex, from)) return first;
    const key = hexKey(hex);
    if (done.has(key)) continue;
    done.add(key);
    for (const next of neighbors(hex)) if (!done.has(hexKey(next)) && isOpen(next)) stepOn(next, spent + stepTime(signal, next), first ?? next);
  }
  return undefined;
}
