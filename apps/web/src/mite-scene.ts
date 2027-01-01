import {
  add, addMites, carryOf, DIRECTIONS, FEEDS, HOPPER_MS, MITE_SPEED, miteCount, newHopper, newTrack, removeMites, tickTrack, trackEnd,
  type Axial, type FeedId, type HarnessId, type Mite, type MiteTrack,
} from '@hex/sim';

/** What the test page for Worker Mites (D71) plays with. It stands in for the machines at both ends of a track. */

const CAPACITY = 200;
/** The delivery shown is that of whole rounds of the mites, over at least this long. */
const WINDOW_MS = 30_000;

export const SUPPLIES = [
  { label: 'Never empty', perMinute: null },
  { label: '1 rig, 20 a minute', perMinute: 20 },
  { label: '3 rigs, 60 a minute', perMinute: 60 },
  { label: 'Nothing', perMinute: 0 },
] as const;

export interface Line {
  readonly track: MiteTrack;
  /** What is dug for it each minute, or null if its first hopper is never empty. */
  readonly supply: number | null;
  /** Items that are due to it, in parts of a minute's milliseconds. */
  readonly due: number;
  readonly delivered: number;
  /** Until mites that set out after the last change are all on their way. Nothing is measured before. */
  readonly warmMs: number;
  /** What had been delivered at the end of each step in the time that is measured. */
  readonly history: readonly number[];
}

export interface Scene {
  readonly tick: number;
  readonly lines: readonly Line[];
}

const walk = (start: Axial, steps: readonly number[]): Axial[] =>
  steps.reduce((hexes, side) => [...hexes, add(hexes.at(-1)!, DIRECTIONS[side]!)], [start]);
/** East, up and down by turns. */
const zigzag = (length: number): number[] => Array.from({ length: length - 1 }, (_, i) => i % 2);

/** From one visit to a hopper to the next. With many mites their turn there takes longer than the walk. */
const roundMs = (track: MiteTrack): number => Math.max(
  HOPPER_MS, miteCount(track) * HOPPER_MS,
  Math.ceil((2 * trackEnd(track)) / (MITE_SPEED * FEEDS.find((f) => f.id === track.feed)!.percent / 100)),
);
const windowMs = (track: MiteTrack): number => Math.ceil(WINDOW_MS / roundMs(track)) * roundMs(track);

const newLine = (track: MiteTrack): Line => ({ track, supply: null, due: 0, delivered: 0, warmMs: roundMs(track), history: [] });
const lineOn = (id: number, hexes: readonly Axial[]): Line => newLine(newTrack(id, hexes, newHopper(CAPACITY, CAPACITY), newHopper(0, CAPACITY)));

/** Three tracks to try things on. */
export const smallScene = (): Scene => ({
  tick: 0,
  lines: [
    lineOn(1, walk({ q: -3, r: -3 }, zigzag(6))),
    lineOn(2, walk({ q: -3, r: 0 }, zigzag(6))),
    lineOn(3, walk({ q: -6, r: 4 }, [0, 0, 5, 5, 0, 1, 1, 1, 0, 0, 5, 0, 0])),
  ].map((line, i) => ({ ...line, track: addMites(line.track, [1, 5, 6][i]!) })),
});

const CROWD = { columns: 3, rows: 34, length: 20 };

/** Mites spread over the whole way, as if they had walked for a while. */
function spread(track: MiteTrack, count: number): MiteTrack {
  const end = trackEnd(track);
  const on = (share: number, load: number): Mite[] =>
    Array.from({ length: share }, (_, i) => ({ at: Math.round((end * (share - i - 0.5)) / share), load }));
  const out = count >> 1;
  return { ...track, out: on(out, carryOf(track.harness)), back: on(count - out, 0) };
}

/** Enough tracks for thousands of mites, all on one screen. */
export function crowdScene(mites: number): Scene {
  const tracks = CROWD.columns * CROWD.rows;
  return {
    tick: 0,
    lines: Array.from({ length: tracks }, (_, i) => {
      const column = i % CROWD.columns;
      const q = column * (CROWD.length + 2);
      const line = lineOn(i + 1, walk({ q, r: Math.floor(i / CROWD.columns) - q / 2 }, zigzag(CROWD.length)));
      const count = Math.floor((mites * (i + 1)) / tracks) - Math.floor((mites * i) / tracks);
      return { ...line, track: spread(line.track, count) };
    }),
  };
}

function stepLine(line: Line, dt: number): Line {
  const { supply } = line;
  const due = supply === null ? 0 : line.due + supply * dt;
  const dug = Math.floor(due / 60_000);
  const { from } = line.track;
  const stock = supply === null ? from.capacity : Math.min(from.capacity, from.stock + dug);
  const track = tickTrack({ ...line.track, from: { ...from, stock } }, dt);
  const delivered = line.delivered + track.to.stock;
  return {
    ...line, due: due - dug * 60_000, delivered,
    // What arrives is used at once.
    track: track.to.stock > 0 ? { ...track, to: { ...track.to, stock: 0 } } : track,
    warmMs: Math.max(0, line.warmMs - dt),
    history: line.warmMs > 0 ? [] : [...line.history.slice(-Math.floor(windowMs(line.track) / dt)), delivered],
  };
}

export const stepScene = ({ tick, lines }: Scene, dt: number): Scene => ({ tick: tick + 1, lines: lines.map((line) => stepLine(line, dt)) });

/** Items a minute, as measured. Null until there is enough to measure. */
export function deliveryOf({ history, track }: Line, dt: number): number | null {
  if (history.length <= Math.floor(windowMs(track) / dt)) return null;
  return Math.round(((history.at(-1)! - history[0]!) * 60_000) / ((history.length - 1) * dt));
}

export type Change =
  | { readonly mites: number }
  | { readonly harness: HarnessId }
  | { readonly feed: FeedId }
  | { readonly supply: number | null }
  | { readonly isFull: boolean };

const MOST = 200;

/** Changes one line. Its delivery is measured anew from then on. */
export function changeLine(scene: Scene, id: number, change: Change): Scene {
  return {
    ...scene,
    lines: scene.lines.map((line) => {
      if (line.track.id !== id) return line;
      const changed = applyTo(line, change);
      return { ...changed, warmMs: roundMs(changed.track), history: [] };
    }),
  };
}

function applyTo(line: Line, change: Change): Line {
  const { track } = line;
  if ('mites' in change) {
    const wanted = Math.max(0, Math.min(MOST, miteCount(track) + change.mites));
    const by = wanted - miteCount(track);
    return { ...line, track: by > 0 ? addMites(track, by) : removeMites(track, -by) };
  }
  if ('supply' in change) {
    return { ...line, supply: change.supply, due: 0, track: { ...track, from: { ...track.from, stock: 0 } } };
  }
  // A full hopper takes nothing at all.
  if ('isFull' in change) return { ...line, track: { ...track, to: { ...track.to, capacity: change.isFull ? 0 : CAPACITY } } };
  return { ...line, track: { ...track, ...change } };
}
