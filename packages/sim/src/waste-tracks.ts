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
  /** Id of the building that the track ends at, or NOWHERE. The hopper is in its wall, and every track has its own. */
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

/** The end of a line that no building stands at (D93). */
export const NOWHERE = 0;
/** The tile after the last one of a line, straight on. `inner` is the one before it. */
export const beyond = (tile: Axial, inner: Axial | undefined, way = 0): Axial =>
  add(tile, DIRECTIONS.find((d) => inner && equals(add(inner, d), tile)) ?? DIRECTIONS[way]!);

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
  /** Where it leaves another track (D92). `hexes` are its own tiles only then, and its mites walk all the way from `from`. */
  readonly trunk?: Trunk;
  /** The track that the last mite was sent along, in one with branches. */
  readonly turn?: number;
}
export interface Trunk {
  readonly track: number;
  /** The tile of that track where it forks. */
  readonly hex: Axial;
}

/** Brine runs through an aqueduct from one building to another (D75), and steam through a conduit (D87). Neither holds any itself. */
export interface Aqueduct extends Way {
  /** Left out for an aqueduct. */
  readonly kind?: 'conduit';
  readonly id: number;
  readonly from: number;
  readonly to: number;
}

/** What the ends of a track and its branches can do just now. `by` is the place of a track in its team. */
export interface Docks {
  /** What the next mite is to carry, and along which track, or null if it has to wait. */
  load(most: number): { readonly good: GoodId; readonly count: number; readonly by: number } | null;
  /** Whether all of this can be put down. It is, if so. */
  unload(by: number, good: GoodId, count: number): boolean;
}

export const loadOf = ({ pannier }: TrackMite): number => carryOf(pannier ? 'pannier' : 'saddlebag');
export const mitesOn = ({ out, back }: Track): number => out.length + back.length;
export const percentOf = ({ fedMs, food, paste, isOnPaste }: Larder): number =>
  paste > 0 || (fedMs > 0 && isOnPaste) ? 100 : fedMs > 0 || food > 0 ? PEAT_PERCENT : HUNGRY_PERCENT;

/** Items a minute if there is always enough to carry, and room for it. `tiles` is how far its mites walk. */
export function flowOf(track: Track, tiles = track.hexes.length): number {
  const count = mitesOn(track);
  if (count === 0) return 0;
  const load = [...track.out, ...track.back].reduce((sum, m) => sum + loadOf(m), 0);
  return Math.min((load * 60 * percentOf(track)) / (100 * 2 * tiles), ((load / count) * 60_000) / HOPPER_MS);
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
 * A line that leaves a track has a `heading`, the direction in which mites come to its first point. It may have no tile of its own.
 * With `isOpen` the last point is a tile of the line too, and not the building where it ends.
 */
export function findLine(points: readonly Axial[], isFree: (hex: Axial) => boolean, canDig: (hex: Axial) => boolean = () => false, heading: number | null = null, isOpen = false): Way | undefined {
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
  open[left(points[0]!, 1)] = [{ spent: 0, hex: points[0]!, way: heading, depth: ABOVE, goal: 1, before: null }];
  for (let cost = 0; cost < open.length; cost++) {
    for (const step of open[cost] ?? []) {
      if (step.goal > last) {
        const hexes: Axial[] = [];
        const under: Axial[] = [];
        for (let s = isOpen ? step : step.before; s?.before; s = s.before) {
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
        const isLast = isGoal && step.goal === last;
        if (isLast && !isOpen) {
          // Two buildings side by side need a way around, because a line has a tile at least.
          if ((step.before || heading !== null) && step.depth <= 0) go(ABOVE, 1);
          return;
        }
        if (free(hex, key)) go(step.depth > 0 ? OUT : ABOVE, 1);
        if (step.depth > 0 ? step.depth < TUNNEL_TILES : step.depth === ABOVE && step.before) {
          if (!isLast && dug(hex, key)) go(step.depth + 1, step.depth > 0 ? 1 : 1 + TUNNEL_DETOUR);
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

/**
 * One step of a track and all its branches, which share one start, one larder and their mites (D92). The track itself comes first.
 * `ends` is how far each of them goes from the start, in millionths of a tile. `docks` takes goods and puts them down as the mites are served.
 */
export function runTeam(team: readonly Track[], ends: readonly number[], dt: number, docks: Docks): readonly Track[] {
  const [root] = team as readonly [Track];
  // Those that wait eat nothing.
  const count = team.reduce((sum, { out, back }, i) => sum + [...out, ...back].filter((m) => m.at < ends[i]!).length, 0);
  const { larder, percent } = eat(root, count, dt);
  const step = (MITE_SPEED * percent * dt) / 100;
  const ready = (hopper: TrackEnd): TrackEnd => (hopper.waitMs > 0 ? { ...hopper, waitMs: Math.max(0, hopper.waitMs - dt) } : hopper);
  const all = team.map((track, i) => {
    const end = ends[i]!;
    const walk = (mites: readonly TrackMite[]) => mites.map((m) => (m.at >= end ? m : { ...m, at: Math.min(end, m.at + step) }));
    return { track, out: walk(track.out), back: walk(track.back), from: ready(track.from), to: ready(track.to) };
  });
  // Who waited at the start before any end has served.
  const loading = all.find(({ back }, i) => back[0] && back[0].at >= ends[i]!);
  all.forEach((way, i) => {
    const mite = way.out[0];
    if (!mite || mite.at < ends[i]! || way.to.waitMs > 0 || (mite.good && !docks.unload(i, mite.good, mite.load))) return;
    way.to = { ...way.to, waitMs: HOPPER_MS, served: way.to.served + 1 };
    way.out.shift();
    way.back.push({ ...mite, at: 0, good: null, load: 0 });
  });
  let { turn } = root;
  const start = all[0]!;
  if (loading && start.from.waitMs === 0) {
    const mite = loading.back[0]!;
    const cargo = docks.load(loadOf(mite));
    if (cargo) {
      start.from = { ...start.from, waitMs: HOPPER_MS };
      loading.from = { ...loading.from, served: loading.from.served + 1 };
      loading.back.shift();
      all[cargo.by]!.out.push({ ...mite, at: 0, good: cargo.good, load: cargo.count });
      if (team.length > 1) turn = team[cargo.by]!.id;
    }
  }
  return all.map(({ track, from, to, out, back }, i) => ({ ...track, from, to, out, back, ...(i === 0 ? { ...larder, ...(turn === undefined ? {} : { turn }) } : {}) }));
}

/** Ways that were put together before, by the own tiles of a branch. They stay the same objects from tick to tick. */
const joined = new WeakMap<readonly Axial[], { readonly trunk: Way; readonly fork: string; readonly way: Way }>();
/** The whole way of a track from where its mites load, over the tracks that it leaves. Undefined if the tile of a fork is gone, or lies underground. */
export function fullWay(tracks: readonly Track[], track: Track): Way | undefined {
  const { trunk, hexes, under } = track;
  if (!trunk) return track;
  const on = tracks.find((t) => t.id === trunk.track);
  const before = on && fullWay(tracks, on);
  if (!before || !has(on.hexes, trunk.hex) || has(on.under, trunk.hex)) return undefined;
  const [known, fork] = [joined.get(hexes), hexKey(trunk.hex)];
  if (known && known.trunk.hexes === before.hexes && known.fork === fork) return known.way;
  const lead = before.hexes.slice(0, before.hexes.findIndex((h) => equals(h, trunk.hex)) + 1);
  const way = { hexes: [...lead, ...hexes], under: [...before.under.filter((h) => has(lead, h)), ...under] };
  joined.set(hexes, { trunk: before, fork, way });
  return way;
}

/** The track where the mites of a track live: itself, or the one that it branches off in the end. */
export function rootOf(tracks: readonly Track[], track: Track): Track {
  const on = track.trunk && tracks.find((t) => t.id === track.trunk!.track);
  return on ? rootOf(tracks, on) : track;
}
export const branchesOf = (tracks: readonly Track[], track: Track): readonly Track[] => tracks.filter((t) => t.trunk?.track === track.id);
/** A track without a trunk and all that branch off it, near or far. */
export const teamOf = (tracks: readonly Track[], root: Track): readonly Track[] => [root, ...tracks.filter((t) => t.trunk && rootOf(tracks, t) === root)];

/** So many mites leave a team: the emptiest first, and of the others those that began last. */
export function takeMites(team: readonly Track[], count: number): { readonly team: readonly Track[]; readonly taken: readonly TrackMite[] } {
  const taken: TrackMite[] = [];
  const cut = (mites: readonly TrackMite[]): readonly TrackMite[] => {
    const kept = mites.slice(0, Math.max(0, mites.length - (count - taken.length)));
    taken.push(...mites.slice(kept.length));
    return kept;
  };
  const empty = team.map((t) => ({ ...t, back: cut(t.back) }));
  return { team: empty.map((t) => ({ ...t, out: cut(t.out) })), taken };
}

/**
 * Takes up one track. Its branches stay: the last one takes over the tiles that lead to it, and the mites if they lived here.
 * `gone` are the tiles that are free then, and `loads` what its mites carried. Those walk back empty to the start of the others.
 */
export function liftTrack(tracks: readonly Track[], id: number): { readonly tracks: readonly Track[]; readonly gone: Way; readonly loads: readonly TrackMite[]; readonly mites: readonly TrackMite[]; readonly isLast: boolean } {
  const track = tracks.find((t) => t.id === id)!;
  const loads = track.out.filter((m) => m.good);
  const rest = tracks.filter((t) => t !== track);
  const place = (t: Track) => track.hexes.findIndex((h) => equals(h, t.trunk!.hex));
  const last = branchesOf(tracks, track).reduce<Track | undefined>((best, t) => (best && place(best) >= place(t) ? best : t), undefined);
  if (!last && !track.trunk) return { tracks: rest, gone: track, loads, mites: [...track.out, ...track.back], isLast: true };
  const stub = last ? track.hexes.slice(0, place(last) + 1) : [];
  const [kept, gone] = [(h: Axial) => has(stub, h), track.hexes.slice(stub.length)];
  const { trunk: _, ...own } = last ?? track;
  const heir: Track = last
    ? { ...own, hexes: [...stub, ...last.hexes], under: [...track.under.filter(kept), ...last.under],
      ...(track.trunk ? { trunk: track.trunk } : { from: { ...last.from, waitMs: track.from.waitMs }, food: track.food, paste: track.paste, fedMs: track.fedMs, isOnPaste: track.isOnPaste }) }
    : tracks.find((t) => t.id === track.trunk!.track)!;
  const [was, now] = [fullWay(tracks, track)!.hexes.length * TILE, fullWay(tracks, last ?? heir)!.hexes.length * TILE];
  // No further than the tile where the two part.
  const fork = was - gone.length * TILE;
  const coming = [...track.out.map((m) => m.at), ...track.back.map((m) => was - m.at)].map((far) => now - Math.min(far, fork));
  const empty = [...track.out, ...track.back].map((m, i): TrackMite => ({ ...m, at: coming[i]!, good: null, load: 0 }));
  const back = [...heir.back, ...empty].sort((a, b) => b.at - a.at);
  return {
    tracks: rest.map((t) => (t.id === heir.id ? { ...heir, back } : last && t.trunk?.track === id ? { ...t, trunk: { ...t.trunk, track: last.id } } : t)),
    gone: { hexes: gone, under: track.under.filter((h) => !kept(h)) }, loads, mites: [], isLast: false,
  };
}

/** The same track the other way round. Mites turn on the spot and go on empty: what they carried is given back. */
export function turnTrack(track: Track): { readonly track: Track; readonly loads: readonly TrackMite[] } {
  const back = track.out.map((m): TrackMite => ({ ...m, good: null, load: 0 }));
  return { track: { ...track, hexes: [...track.hexes].reverse(), from: track.to, to: track.from, out: track.back, back }, loads: track.out.filter((m) => m.good) };
}
