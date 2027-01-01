import { add, DIRECTIONS, equals, hexKey, type Axial } from './hex.ts';
import { carryOf, HOPPER_MS, MITE_SPEED, TILE } from './mites.ts';
import { HUNGRY_PERCENT, PASTE_MS, PEAT_MS, PEAT_PERCENT, type GoodId } from './waste-data.ts';

/** Tracks with real mites in the wasteland (D73). They walk as on the test page (D71), but carry goods between buildings. */

export interface TrackMite {
  /** How far it is on its way to the next hopper, in millionths of a tile. */
  readonly at: number;
  readonly good: GoodId | null;
  readonly load: number;
}

export interface TrackEnd {
  /** Id of the building that the track ends at. The hopper is in its wall, and every track has its own. */
  readonly building: number;
  readonly waitMs: number;
  readonly served: number;
}

/** Mites that live somewhere, on a track or in a machine, and what they have to eat. */
export interface Larder {
  readonly food: number;
  readonly paste: number;
  /** How long the last thing they ate still feeds a single mite, and whether it was paste. */
  readonly fedMs: number;
  readonly isOnPaste: boolean;
}
export const EMPTY_LARDER: Larder = { food: 0, paste: 0, fedMs: 0, isOnPaste: false };

export interface Track extends Larder {
  readonly id: number;
  /** The tiles between the two buildings. */
  readonly hexes: readonly Axial[];
  readonly from: TrackEnd;
  readonly to: TrackEnd;
  /** On the way to `to`, and back. The one in front comes first. */
  readonly out: readonly TrackMite[];
  readonly back: readonly TrackMite[];
}

/** Brine runs through an aqueduct from one building to another (D75). It holds none itself. */
export interface Aqueduct {
  readonly id: number;
  readonly hexes: readonly Axial[];
  readonly from: number;
  readonly to: number;
}

/** What the two ends of a track can do just now. */
export interface Docks {
  /** What the next mite is to carry, or null if it has to wait. */
  load(most: number): { readonly good: GoodId; readonly count: number } | null;
  /** Whether all of this can be put down. It is, if so. */
  unload(good: GoodId, count: number): boolean;
}

export const MITE_LOAD = carryOf('saddlebag');
export const mitesOn = ({ out, back }: Track): number => out.length + back.length;
export const percentOf = ({ fedMs, food, paste, isOnPaste }: Larder): number =>
  paste > 0 || (fedMs > 0 && isOnPaste) ? 100 : fedMs > 0 || food > 0 ? PEAT_PERCENT : HUNGRY_PERCENT;

/** Items a minute if there is always enough to carry, and room for it. */
export const flowOf = (track: Track): number =>
  Math.min((mitesOn(track) * MITE_LOAD * 60 * percentOf(track)) / (100 * 2 * track.hexes.length), (MITE_LOAD * 60_000) / HOPPER_MS);

const turnsGently = (a: number, b: number): boolean => [0, 1, 5].includes((b - a + 6) % 6);

/** Whether a line of tiles goes from one building to another without a gap, a sharp turn or a tile used twice. */
export function isLine(from: Axial, hexes: readonly Axial[], to: Axial): boolean {
  const all = [from, ...hexes, to];
  const ways = all.slice(1).map((hex, i) => DIRECTIONS.findIndex((d) => equals(add(all[i]!, d), hex)));
  return hexes.length > 0 && new Set(all.map(hexKey)).size === all.length && ways.every((w, i) => w >= 0 && (i === 0 || turnsGently(ways[i - 1]!, w)));
}

/** The shortest line through these points that turns by 60 degrees at most, without the first and the last point. */
export function findLine(points: readonly Axial[], isFree: (hex: Axial) => boolean): readonly Axial[] | undefined {
  interface Step { readonly hex: Axial; readonly way: number | null; readonly before: Step | null }
  let end: Step = { hex: points[0]!, way: null, before: null };
  const used = new Set([hexKey(end.hex)]);
  for (const [i, goal] of points.slice(1).entries()) {
    const isLast = i === points.length - 2;
    const seen = new Set<string>();
    const open: Step[] = [end];
    let found: Step | undefined;
    for (const step of open) {
      if (equals(step.hex, goal)) {
        found = step;
        break;
      }
      DIRECTIONS.forEach((d, way) => {
        const hex = add(step.hex, d);
        const key = `${hexKey(hex)}|${way}`;
        // Two buildings side by side need a way around, because a track has a tile at least.
        if (isLast && step === end && equals(hex, goal)) return;
        if (step.way !== null && !turnsGently(step.way, way) || seen.has(key) || used.has(hexKey(hex))) return;
        if (!isFree(hex) && !(isLast && equals(hex, goal))) return;
        seen.add(key);
        open.push({ hex, way, before: step });
      });
    }
    if (!found) return undefined;
    for (let s: Step | null = found; s && s !== end; s = s.before) used.add(hexKey(s.hex));
    end = found;
  }
  const hexes: Axial[] = [];
  for (let s = end.before; s?.before; s = s.before) hexes.unshift(s.hex);
  return new Set(hexes.map(hexKey)).size === hexes.length ? hexes : undefined;
}

/** New mites start empty at the hopper that loads, behind those that wait there. */
export function putMites(track: Track, count: number): Track {
  const end = track.hexes.length * TILE;
  const waiting = track.back.filter((m) => m.at >= end).length;
  const added = Array.from({ length: count }, (): TrackMite => ({ at: end, good: null, load: 0 }));
  return { ...track, back: [...track.back.slice(0, waiting), ...added, ...track.back.slice(waiting)] };
}

/** So many mites eat while they work for `dt`. Gives back the larder, and how fast they are in percent. */
export function eat({ food, paste, fedMs, isOnPaste }: Larder, count: number, dt: number): { readonly larder: Larder; readonly percent: number } {
  // Paste comes first, even if the last Peat is not used up yet.
  if (count > 0 && paste > 0 && (fedMs <= 0 || !isOnPaste)) {
    paste--;
    [fedMs, isOnPaste] = [PASTE_MS, true];
  } else if (count > 0 && fedMs <= 0 && food > 0) {
    food--;
    [fedMs, isOnPaste] = [PEAT_MS, false];
  }
  const percent = fedMs <= 0 ? HUNGRY_PERCENT : isOnPaste ? 100 : PEAT_PERCENT;
  return { larder: { food, paste, fedMs: Math.max(0, fedMs - count * dt), isOnPaste }, percent };
}

/** One step. `docks` takes goods and puts them down as the mites are served. */
export function runTrack(track: Track, dt: number, docks: Docks): Track {
  const end = track.hexes.length * TILE;
  // Those that wait eat nothing.
  const count = [...track.out, ...track.back].filter((m) => m.at < end).length;
  const { larder, percent } = eat(track, count, dt);
  const step = (MITE_SPEED * percent * dt) / 100;
  const walk = (mites: readonly TrackMite[]) => mites.map((m) => (m.at >= end ? m : { ...m, at: Math.min(end, m.at + step) }));
  const [out, back] = [walk(track.out), walk(track.back)];
  const ready = (hopper: TrackEnd): TrackEnd => (hopper.waitMs > 0 ? { ...hopper, waitMs: Math.max(0, hopper.waitMs - dt) } : hopper);
  let [from, to] = [ready(track.from), ready(track.to)];
  // Both look at who waited before either has served.
  const [unloading, loading] = [out[0], back[0]];
  if (unloading && unloading.at >= end && to.waitMs === 0 && (!unloading.good || docks.unload(unloading.good, unloading.load))) {
    to = { ...to, waitMs: HOPPER_MS, served: to.served + 1 };
    out.shift();
    back.push({ at: 0, good: null, load: 0 });
  }
  if (loading && loading.at >= end && from.waitMs === 0) {
    const cargo = docks.load(MITE_LOAD);
    if (cargo) {
      from = { ...from, waitMs: HOPPER_MS, served: from.served + 1 };
      back.shift();
      out.push({ at: 0, good: cargo.good, load: cargo.count });
    }
  }
  return { ...track, from, to, out, back, ...larder };
}

/** The same track the other way round. Mites turn on the spot and go on empty: what they carried is given back. */
export function turnTrack(track: Track): { readonly track: Track; readonly loads: readonly TrackMite[] } {
  const back = track.out.map((m): TrackMite => ({ ...m, good: null, load: 0 }));
  return { track: { ...track, hexes: [...track.hexes].reverse(), from: track.to, to: track.from, out: track.back, back }, loads: track.out.filter((m) => m.good) };
}
