import type { Axial } from './hex.ts';

/**
 * Worker Mites (D71). Each is a real unit on one track, and walks between the hoppers at its two ends.
 * The game has no tracks for them yet: only the test page uses this.
 */

/** Places on a track are in millionths of a tile, so that they stay whole numbers. */
export const TILE = 1_000_000;
/** Of a mite with paste, in thousandths of a tile per second. */
export const MITE_SPEED = 1000;
/** A hopper serves one mite in this time. Mites pass each other on the way, so this is what limits a track. */
export const HOPPER_MS = 1000;

export const HARNESSES = [
  { id: 'saddlebag', label: 'Fiber Saddlebag', load: 2 },
  { id: 'pannier', label: 'Ceramic Pannier', load: 5 },
] as const satisfies readonly { readonly id: string; readonly label: string; readonly load: number }[];
export type HarnessId = (typeof HARNESSES)[number]['id'];

/** What mites eat, and how fast they are with it. They never die. */
export const FEEDS = [
  { id: 'paste', label: 'Nutrient Paste', percent: 100 },
  { id: 'peat', label: 'Raw peat', percent: 50 },
  { id: 'none', label: 'Nothing', percent: 25 },
] as const satisfies readonly { readonly id: string; readonly label: string; readonly percent: number }[];
export type FeedId = (typeof FEEDS)[number]['id'];

export interface Mite {
  /** How far it is on its way to the next hopper. */
  readonly at: number;
  /** How many items it carries. */
  readonly load: number;
}

export interface Hopper {
  readonly stock: number;
  readonly capacity: number;
  /** Until it can serve the next mite. */
  readonly waitMs: number;
  /** How many mites it has served. */
  readonly served: number;
}

export interface MiteTrack {
  readonly id: number;
  /** The tiles between the two hoppers. */
  readonly hexes: readonly Axial[];
  readonly harness: HarnessId;
  readonly feed: FeedId;
  readonly from: Hopper;
  readonly to: Hopper;
  /** On the way to `to`, and back to `from`. The one in front comes first. All walk equally fast, so none overtakes. */
  readonly out: readonly Mite[];
  readonly back: readonly Mite[];
}

export const carryOf = (harness: HarnessId): number => HARNESSES.find((h) => h.id === harness)!.load;
const percentOf = (feed: FeedId): number => FEEDS.find((f) => f.id === feed)!.percent;

export const trackEnd = ({ hexes }: Pick<MiteTrack, 'hexes'>): number => hexes.length * TILE;
export const miteCount = ({ out, back }: Pick<MiteTrack, 'out' | 'back'>): number => out.length + back.length;

export const newHopper = (stock: number, capacity: number): Hopper => ({ stock, capacity, waitMs: 0, served: 0 });

export const newTrack = (id: number, hexes: readonly Axial[], from: Hopper, to: Hopper): MiteTrack =>
  ({ id, hexes, harness: 'saddlebag', feed: 'paste', from, to, out: [], back: [] });

/** New mites start empty at the hopper that loads, behind those that wait there. */
export function addMites(track: MiteTrack, count: number): MiteTrack {
  const end = trackEnd(track);
  const waiting = track.back.filter((m) => m.at >= end).length;
  const added = Array.from({ length: count }, (): Mite => ({ at: end, load: 0 }));
  return { ...track, back: [...track.back.slice(0, waiting), ...added, ...track.back.slice(waiting)] };
}

/** Takes the emptiest first. What the others carry goes back to where it came from. */
export function removeMites(track: MiteTrack, count: number): MiteTrack {
  const left = Math.max(0, track.back.length - count);
  const loaded = Math.max(0, track.out.length - Math.max(0, count - track.back.length));
  const lost = track.out.slice(loaded).reduce((sum, m) => sum + m.load, 0);
  return {
    ...track, back: track.back.slice(0, left), out: track.out.slice(0, loaded),
    from: lost > 0 ? { ...track.from, stock: track.from.stock + lost } : track.from,
  };
}

/** Items per minute if the first hopper is never empty and the second never full. */
export function throughputOf(track: MiteTrack): number {
  const load = carryOf(track.harness);
  const perMinute = (miteCount(track) * load * 60 * MITE_SPEED * percentOf(track.feed)) / (100 * 1000 * 2 * track.hexes.length);
  return Math.min(perMinute, (load * 60_000) / HOPPER_MS);
}

/** One step of one track. `dt` is in whole milliseconds. */
export function tickTrack(track: MiteTrack, dt: number): MiteTrack {
  const end = trackEnd(track);
  const step = (MITE_SPEED * percentOf(track.feed) * dt) / 100;
  const walk = (mites: readonly Mite[]): Mite[] =>
    mites.map((m) => (m.at >= end ? m : { at: Math.min(end, m.at + step), load: m.load }));
  const [out, back] = [walk(track.out), walk(track.back)];
  const ready = (hopper: Hopper): Hopper => (hopper.waitMs > 0 ? { ...hopper, waitMs: Math.max(0, hopper.waitMs - dt) } : hopper);
  let [from, to] = [ready(track.from), ready(track.to)];

  // Both look at who waited before either has served, so that the order of the two makes no difference.
  const [unloading, loading] = [out[0], back[0]];
  const turned: { out?: Mite; back?: Mite } = {};
  if (unloading && unloading.at >= end && to.waitMs === 0 && to.stock + unloading.load <= to.capacity) {
    to = { ...to, stock: to.stock + unloading.load, waitMs: HOPPER_MS, served: to.served + 1 };
    out.shift();
    turned.back = { at: 0, load: 0 };
  }
  if (loading && loading.at >= end && from.waitMs === 0 && from.stock > 0) {
    const load = Math.min(carryOf(track.harness), from.stock);
    from = { ...from, stock: from.stock - load, waitMs: HOPPER_MS, served: from.served + 1 };
    back.shift();
    turned.out = { at: 0, load };
  }
  if (turned.out) out.push(turned.out);
  if (turned.back) back.push(turned.back);
  return { ...track, from, to, out, back };
}
