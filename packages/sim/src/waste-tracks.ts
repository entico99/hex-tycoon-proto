import { add, DIRECTIONS, distance, equals, hexKey, type Axial } from './hex.ts';
import { carryOf, HOPPER_MS, MITE_SPEED, TILE } from './mites.ts';
import { HUNGRY_PERCENT, PASTE_MS, PEAT_MS, PEAT_PERCENT, TUNNEL_DETOUR, TUNNEL_TILES, type GoodId } from './waste-data.ts';

/** Tracks with real mites in the wasteland (D73). They walk as on the test page (D71), but carry goods between buildings. */

export interface TrackMite {
  /** How far it is on its way to the next hopper, in millionths of a tile. */
  readonly at: number;
  readonly good: GoodId | null;
  readonly load: number;
  /** It wears a Ceramic Pannier and carries more (D88). */
  readonly pannier?: true;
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

/** Where a track or an aqueduct lies. */
export interface Way {
  /** The tiles between the two buildings. */
  readonly hexes: readonly Axial[];
  /** Those of them that it crosses underground (D77). */
  readonly under: readonly Axial[];
}

export interface Track extends Larder, Way {
  readonly id: number;
  readonly from: TrackEnd;
  readonly to: TrackEnd;
  /** On the way to `to`, and back. The one in front comes first. */
  readonly out: readonly TrackMite[];
  readonly back: readonly TrackMite[];
}

/** Brine runs through an aqueduct from one building to another (D75), and steam through a conduit (D87). Neither holds any itself. */
export interface Aqueduct extends Way {
  /** Left out for an aqueduct. */
  readonly kind?: 'conduit';
  readonly id: number;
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

export const loadOf = ({ pannier }: TrackMite): number => carryOf(pannier ? 'pannier' : 'saddlebag');
export const mitesOn = ({ out, back }: Track): number => out.length + back.length;
export const percentOf = ({ fedMs, food, paste, isOnPaste }: Larder): number =>
  paste > 0 || (fedMs > 0 && isOnPaste) ? 100 : fedMs > 0 || food > 0 ? PEAT_PERCENT : HUNGRY_PERCENT;

/** Items a minute if there is always enough to carry, and room for it. */
export function flowOf(track: Track): number {
  const count = mitesOn(track);
  if (count === 0) return 0;
  const load = [...track.out, ...track.back].reduce((sum, m) => sum + loadOf(m), 0);
  return Math.min((load * 60 * percentOf(track)) / (100 * 2 * track.hexes.length), ((load / count) * 60_000) / HOPPER_MS);
}

/** How many mites on a track wear a pannier. */
export const panniersOn = ({ out, back }: Track): number => [...out, ...back].filter((m) => m.pannier).length;
/** So many more of them get one. */
export function putPanniers(track: Track, count: number): Track {
  let left = count;
  const dress = (mites: readonly TrackMite[]) => mites.map((m): TrackMite => (m.pannier || left-- <= 0 ? m : { ...m, pannier: true }));
  const back = dress(track.back);
  return { ...track, back, out: dress(track.out) };
}

const turnsGently = (a: number, b: number): boolean => [0, 1, 5].includes((b - a + 6) % 6);

const has = (hexes: readonly Axial[], hex: Axial): boolean => hexes.some((h) => equals(h, hex));

/** The stretches of a line above the ground and under it, one after the other, as places in `hexes`. `to` is the one after the last. */
export function stretchesOf({ hexes, under }: Way): readonly { readonly from: number; readonly to: number; readonly isUnder: boolean }[] {
  const all: { from: number; to: number; isUnder: boolean }[] = [];
  hexes.forEach((hex, i) => {
    const isUnder = has(under, hex);
    const last = all.at(-1);
    if (last?.isUnder === isUnder) last.to = i + 1;
    else all.push({ from: i, to: i + 1, isUnder });
  });
  return all;
}
/** How many underpasses a line has. */
export const tunnelsOf = (way: Way): number => stretchesOf(way).filter((s) => s.isUnder).length;

/**
 * Whether a line of tiles goes from one building to another without a gap, a sharp turn or a tile used twice.
 * Underground it is straight and short, and a tile is either the end of one underpass or the beginning of another.
 */
export function isLine(from: Axial, hexes: readonly Axial[], to: Axial, under: readonly Axial[] = []): boolean {
  const all = [from, ...hexes, to];
  const ways = all.slice(1).map((hex, i) => DIRECTIONS.findIndex((d) => equals(add(all[i]!, d), hex)));
  if (hexes.length === 0 || new Set(all.map(hexKey)).size !== all.length || !ways.every((w, i) => w >= 0 && (i === 0 || turnsGently(ways[i - 1]!, w)))) return false;
  const stretches = stretchesOf({ hexes, under });
  return stretches.every(({ from: a, to: b, isUnder }, i) => {
    const isBetween = i > 0 && i < stretches.length - 1;
    // ways[k] leads to hexes[k].
    return isUnder ? isBetween && b - a <= TUNNEL_TILES && ways.slice(a, b + 1).every((w) => w === ways[a]) : !isBetween || b - a >= 2;
  });
}

/**
 * The best line through these points that turns by 60 degrees at most, without the first and the last point.
 * It goes underground where `canDig` lets it, if the way around is much longer, or if a point lies under something.
 */
export function findLine(points: readonly Axial[], isFree: (hex: Axial) => boolean, canDig: (hex: Axial) => boolean = () => false): Way | undefined {
  /** `depth` counts the tiles since it went underground, and is ABOVE or OUT, on the tile where it just came out. `goal` is the next point. */
  interface Step { readonly spent: number; readonly hex: Axial; readonly way: number | null; readonly depth: number; readonly goal: number; readonly before: Step | null }
  const [ABOVE, OUT] = [0, -1];
  const last = points.length - 1;
  const ask = (rule: (hex: Axial) => boolean) => {
    const known = new Map<string, boolean>();
    return (hex: Axial, key: string): boolean => {
      let is = known.get(key);
      if (is === undefined) known.set(key, is = rule(hex));
      return is;
    };
  };
  const [free, dug] = [ask(isFree), ask(canDig)];
  const seen = new Set<string>();
  /** Tiles that are left at least, over all points to come. What looks shortest is tried first. */
  const after = points.map((_, i) => points.slice(i + 1).reduce((sum, p, k) => sum + distance(points[i + k]!, p), 0));
  const left = (hex: Axial, goal: number) => (goal > last ? 0 : distance(hex, points[goal]!) + after[goal]!);
  const open: Step[][] = [];
  open[left(points[0]!, 1)] = [{ spent: 0, hex: points[0]!, way: null, depth: ABOVE, goal: 1, before: null }];
  for (let cost = 0; cost < open.length; cost++) {
    for (const step of open[cost] ?? []) {
      if (step.goal > last) {
        const hexes: Axial[] = [];
        const under: Axial[] = [];
        for (let s = step.before; s?.before; s = s.before) {
          hexes.unshift(s.hex);
          if (s.depth > 0) under.unshift(s.hex);
        }
        return { hexes, under };
      }
      const own = `${hexKey(step.hex)}|${step.way}|${step.depth}|${step.goal}`;
      if (seen.has(own)) continue;
      seen.add(own);
      DIRECTIONS.forEach((d, way) => {
        if (step.way !== null && !turnsGently(step.way, way) || step.depth > 0 && way !== step.way) return;
        const hex = add(step.hex, d);
        const key = hexKey(hex);
        for (let s: Step | null = step; s; s = s.before) if (equals(s.hex, hex)) return;
        const isGoal = equals(hex, points[step.goal]!);
        const go = (depth: number, price: number) => {
          const goal = step.goal + (isGoal ? 1 : 0);
          const spent = step.spent + price;
          (open[spent + left(hex, goal)] ??= []).push({ spent, hex, way, depth, goal, before: step });
        };
        if (isGoal && step.goal === last) {
          // Two buildings side by side need a way around, because a line has a tile at least.
          if (step.before && step.depth <= 0) go(ABOVE, 1);
          return;
        }
        if (free(hex, key)) go(step.depth > 0 ? OUT : ABOVE, 1);
        if (step.depth > 0 ? step.depth < TUNNEL_TILES : step.depth === ABOVE && step.before) {
          if (dug(hex, key)) go(step.depth + 1, step.depth > 0 ? 1 : 1 + TUNNEL_DETOUR);
        }
      });
    }
  }
  return undefined;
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
    back.push({ ...unloading, at: 0, good: null, load: 0 });
  }
  if (loading && loading.at >= end && from.waitMs === 0) {
    const cargo = docks.load(loadOf(loading));
    if (cargo) {
      from = { ...from, waitMs: HOPPER_MS, served: from.served + 1 };
      back.shift();
      out.push({ ...loading, at: 0, good: cargo.good, load: cargo.count });
    }
  }
  return { ...track, from, to, out, back, ...larder };
}

/** The same track the other way round. Mites turn on the spot and go on empty: what they carried is given back. */
export function turnTrack(track: Track): { readonly track: Track; readonly loads: readonly TrackMite[] } {
  const back = track.out.map((m): TrackMite => ({ ...m, good: null, load: 0 }));
  return { track: { ...track, hexes: [...track.hexes].reverse(), from: track.to, to: track.from, out: track.back, back }, loads: track.out.filter((m) => m.good) };
}
