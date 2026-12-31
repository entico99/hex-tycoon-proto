import { CORRIDOR_TIERS, UNIT, type Corridor, type ResourceId } from '@hex/sim';
import { HEX_SIZE, type Point } from './layout.ts';

/**
 * Cargo Mites (D64): a picture of what corridors moved, and nothing else. The sim knows no mites, goods
 * arrive there at once, and no mite is ever saved.
 */

/** How far a mite reaches along the track, in world units. */
export const MITE_LENGTH = 17;
/** From one mite to the next, middle to middle. A full Haul just has room for a mite for each unit. */
export const MITE_GAP = 17.9;
/** Milliseconds to cross a hex, for each corridor tier. */
export const CROSSING_MS: readonly number[] = [1850, 1700, 1500];
/** How many mites wait at a dock that takes nothing. */
export const MAX_WAITING = 2;
/** How far a mite gets in one round of its legs. */
const STRIDE = 11;
/** From one side of a hex to the one across, in world units. */
const HEX_ACROSS = HEX_SIZE * Math.sqrt(3);
/** The points of a path are this far apart. */
const PATH_STEP = 1;

/** The way over a corridor, in points at equal distances. It is worked out once for each layout. */
export interface Path {
  readonly length: number;
  /** A place on it and where it heads there. Before its start and after its end it goes straight on. */
  at(distance: number): { readonly x: number; readonly y: number; readonly angle: number };
}

/** Joins the ways through all pieces. Each tells its point at a share from 0 to 1. */
export function pathOf(ways: readonly ((share: number) => Point)[]): Path {
  const dense = ways.flatMap((way, i) => Array.from({ length: 33 }, (_, k) => way(k / 32)).slice(i > 0 ? 1 : 0));
  const points: Point[] = [dense[0]!];
  let length = 0;
  for (let i = 1; i < dense.length; i++) {
    const [a, b] = [dense[i - 1]!, dense[i]!];
    const part = Math.hypot(b.x - a.x, b.y - a.y);
    while (points.length * PATH_STEP <= length + part) {
      const share = (points.length * PATH_STEP - length) / part;
      points.push({ x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share });
    }
    length += part;
  }
  return {
    length,
    at(distance) {
      const i = Math.max(0, Math.min(points.length - 2, Math.floor(distance / PATH_STEP)));
      const [a, b] = [points[i]!, points[i + 1]!];
      const share = distance / PATH_STEP - i;
      return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    },
  };
}

export interface Mite {
  readonly resource: ResourceId;
  /** Its middle, along the path. It starts and ends hidden behind a wall. */
  at: number;
  /** How far it got in the last tick. 0 while it waits. */
  step: number;
}

export interface Traffic {
  /** From the first to the last. */
  readonly mites: Mite[];
  /** What was moved and has no mite yet, in micro-units. */
  readonly owed: Partial<Record<ResourceId, number>>;
}

export const newTraffic = (): Traffic => ({ mites: [], owed: {} });

/** The good that waits for a mite in the largest amount, if there is a whole unit of it. */
function nextLoad(owed: Traffic['owed']): ResourceId | undefined {
  let best: ResourceId | undefined;
  for (const id of Object.keys(owed) as ResourceId[]) {
    if (owed[id]! >= UNIT && (best === undefined || owed[id]! > owed[best]!)) best = id;
  }
  return best;
}

/**
 * One tick on one corridor. A mite sets out for each whole unit that was accepted. Where the next one
 * would step on the one before it, it waits for its turn and carries all that came together until then,
 * so a fast corridor is full of mites but never a heap of them. Without supply those on the way go on to
 * the end. If the far end takes nothing, the last ones wait at the dock and the others go in.
 */
export function advance(
  { mites, owed }: Traffic, { moved, status, tier }: Pick<Corridor, 'moved' | 'status' | 'tier'>, isLit: boolean, length: number, dt: number,
): void {
  const half = MITE_LENGTH / 2;
  const step = (HEX_ACROSS * dt) / CROSSING_MS[Math.min(tier, CORRIDOR_TIERS.length - 1)]!;
  const isJammed = !isLit && (status === 'blocked' || status === 'filtered');
  let dock = length - half;
  mites.forEach((mite, i) => {
    const waits = isJammed && i >= mites.length - MAX_WAITING && mite.at <= dock;
    const next = waits ? Math.min(mite.at + step, dock) : mite.at + step;
    mite.step = next - mite.at;
    mite.at = next;
    if (waits) dock = next - MITE_GAP;
  });
  // Drawn a little late, so it goes only once it is out of sight for sure.
  while (mites.length > 0 && mites[0]!.at > length + half + 2 * step) mites.shift();

  for (const id of Object.keys(moved) as ResourceId[]) owed[id] = (owed[id] ?? 0) + moved[id]!;
  if (isJammed || (mites.length > 0 && mites.at(-1)!.at < MITE_GAP - half)) return;
  const resource = nextLoad(owed);
  if (!resource) return;
  owed[resource] = owed[resource]! % UNIT;
  mites.push({ resource, at: -half, step: 0 });
}

/** The frame of the legs, by the way it has gone. One that stands still has all of them on the ground. */
export const gaitFrame = ({ step }: Mite, at: number, frames: number): number =>
  (step === 0 ? 0 : Math.floor(((((at % STRIDE) + STRIDE) % STRIDE) / STRIDE) * frames) % frames);
