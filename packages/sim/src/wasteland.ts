import { add, DIRECTIONS, distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import {
  BADGE_BRICKS, BADGE_MITES, BADGE_MORE_MITES, BADGES, buildingDef, DEEP_COST, DEEP_MS, DEEP_ROOM, isHeated, lineFor, DISCOVERIES, FUEL_ROOM, FUEL_ROUNDS, LARDER, TRACK_MS, discoveryDef, GATHER_COUNT, GATHER_MS, HELP_RANGE, goodDef, GOODS, goodsIn, HANDLE_MS, inWords, isFluid, lacks, lineCost, LINES, MACHINE_ROOM, MACHINE_ROUNDS,
  MAX_JOBS, PACK_SLOTS, plus, recipeDef, RECIPES, REMOVE_MS, REVIVE_MS, SIGNAL, STOCKPILE_ROOM, usesOf,
  type BadgeId, type BuildingKind, type DiscoveryId, type FoodId, type GoodId, type Goods, type LineKind, type Recipe,
} from './waste-data.ts';
import { TILE } from './mites.ts';
import { canWalk, gatherable, landOf, placesAt, shellPlace } from './waste-land.ts';
import { makeSignal, pastSignal, stepTime, stepToward, type Signal } from './waste-signal.ts';
import { beyond, branchesOf, eat, EMPTY_LARDER, findLine, flowOf, fullWay, isLine, liftTrack, mitesOn, NOWHERE, panniersOn, percentOf, putMites, putPanniers, rootOf, runTeam, stretchesOf, takeMites, teamOf, tunnelsOf, turnTrack, type Aqueduct, type Larder, type Track, type TrackMite, type Way } from './waste-tracks.ts';

export * from './waste-data.ts';
export * from './waste-land.ts';
export * from './waste-signal.ts';
export * from './waste-tracks.ts';

/**
 * The new game in the wasteland (D72), beside the old one until it can replace it. Everything here is
 * plain JSON and whole numbers, and `tick` and `order` are pure, like the rest of the sim.
 */

export const SAVE_VERSION = 13;

/** Worker Mites that stay in a machine and run it (D76). */
export interface Crew extends Larder {
  readonly mites: number;
}

export interface Building {
  readonly id: number;
  readonly kind: BuildingKind;
  /** Of a long building this is the end where goods go in. */
  readonly hex: Axial;
  /** The direction from there to the end where they come out. Only long buildings have it. */
  readonly facing?: number;
  /** Only where somebody has to work. */
  readonly crew?: Crew;
  readonly stock: Goods;
  /** What a machine makes. Null for all others. */
  readonly recipe: string | null;
  /** Time spent on this round. Its goods are used up when it begins. Zero between rounds. */
  readonly workedMs: number;
  /** Rounds that the last Peat still lasts, in a machine that burns it. */
  readonly heat: number;
  /** This round runs on steam, so its Peat was not used. */
  readonly isOnSteam?: true;
  /** A Stockpile that holds more (D88). */
  readonly isDeep?: true;
}

/** The two tiles that a line joins: those of buildings, or where it has a loose end, the next one straight on (D93). */
export interface Ends {
  readonly from: Axial;
  readonly to: Axial;
  /** Which of them have no building. */
  readonly loose?: 'from' | 'to' | 'both';
}
export const isLooseAt = ({ loose }: { readonly loose?: Ends['loose'] | undefined }, end: 'from' | 'to'): boolean => loose === end || loose === 'both';
export const looseOf = (from: boolean, to: boolean): Pick<Ends, 'loose'> => (from || to ? { loose: from && to ? 'both' : from ? 'from' : 'to' } : {});

/** What lay in a building that was taken down (D94). It stays until Rocky picks it up. */
export interface Heap {
  readonly hex: Axial;
  readonly goods: Goods;
}

/** Something that is only planned (D95). It costs nothing, blocks nobody and carries no signal. */
export type Ghost = { readonly id: number } & (
  | { readonly type: 'build'; readonly kind: BuildingKind; readonly hex: Axial; readonly facing?: number }
  /** With `on` it goes on from the loose end that lies there, and its tiles are in the order from it. */
  | LineGhost
);
type LineGhost = { readonly type: LineKind; readonly on?: Axial } & Ends & Way;

export type Job = {
  readonly id: number;
  /** What was planned of it. It is a plan again if the job is given up. */
  readonly ghost?: Ghost;
  /** How many of its things are made or gathered. */
  readonly done: number;
} & (
  | { readonly type: 'walk'; readonly hex: Axial }
  | { readonly type: 'gather'; readonly hex: Axial; readonly good: GoodId; readonly count: number }
  /** By hand, as many as the goods in the pack are enough for (D91). */
  | { readonly type: 'craft'; readonly recipe: string }
  | { readonly type: 'build'; readonly kind: BuildingKind; readonly hex: Axial; readonly facing?: number }
  /** Rocky works a machine for `count` rounds, and first brings the goods that are missing for them. The machine changes to the recipe when Rocky begins. */
  | { readonly type: 'work'; readonly building: number; readonly recipe: string; readonly count: number; readonly goods: Goods; readonly beside?: Goods }
  | { readonly type: 'staff' | 'dismiss'; readonly building: number; readonly amount: number }
  | { readonly type: 'serve'; readonly building: number; readonly good: FoodId; readonly amount: number }
  | { readonly type: 'fill'; readonly building: number; readonly goods: Goods }
  /** Brings goods for a discovery to the nearest Research Lab. */
  | { readonly type: 'deliver'; readonly discovery: DiscoveryId; readonly goods: Goods }
  | { readonly type: 'revive' }
  /** From the pack into a Stockpile, and from any building into the pack. */
  | { readonly type: 'stow' | 'take'; readonly building: number; readonly good: GoodId }
  | { readonly type: 'remove' | 'deepen'; readonly building: number }
  /** Builds what is planned, one part after the other, as far as the goods in the pack go (D95). */
  | { readonly type: 'realize'; readonly ghosts: readonly number[] }
  /** From a heap into the pack, as much as fits. */
  | { readonly type: 'collect'; readonly hex: Axial }
  /** `from` and `to` are where the two buildings stand, which may still have to be built. `done` counts the tiles. A branch begins at a tile of a track instead (D92). */
  | ({ readonly type: LineKind; readonly isBranch?: true } & Ends & Way)
  | { readonly type: 'assign' | 'recall' | 'equip'; readonly track: number; readonly amount: number }
  | { readonly type: 'feed'; readonly track: number; readonly good: FoodId; readonly amount: number }
  | { readonly type: 'lift'; readonly track: number }
  | { readonly type: 'drain'; readonly aqueduct: number }
  /** A track or an aqueduct gets another way (D80), or is continued from a loose end (D93). `isTurned` if mites walk the other way then. */
  | ({ readonly type: 'reroute'; readonly line: number; readonly goods: Goods; readonly isTurned?: true } & Ends & Way)
);

export interface Rocky {
  readonly id: 1 | 2;
  readonly hex: Axial;
  /** The tile Rocky is stepping onto, and the time spent on that step. */
  readonly next: Axial | null;
  readonly stepMs: number;
  /** Time spent on the present piece of work. */
  readonly workMs: number;
  readonly pack: Goods;
}

export interface Study {
  readonly paid: Goods;
  readonly ms: number;
}

export interface State {
  readonly version: number;
  readonly seed: number;
  readonly tick: number;
  readonly nextId: number;
  /** The Rocky that takes the orders of the player. `switch` makes it the other one, which then changes places with `other` (D81). */
  readonly rocky: Rocky;
  /** Its orders. It does the first one. */
  readonly jobs: readonly Job[];
  /** The second Rocky, or null while it lies in its shell. */
  readonly other: { readonly rocky: Rocky; readonly jobs: readonly Job[] } | null;
  /** Where that shell lies. Nothing can be built on it. */
  readonly shell: Axial | null;
  readonly buildings: readonly Building[];
  readonly tracks: readonly Track[];
  readonly aqueducts: readonly Aqueduct[];
  readonly heaps: readonly Heap[];
  readonly plan: readonly Ghost[];
  /** Small goals that were reached. */
  readonly badges: readonly BadgeId[];
  readonly discoveries: readonly DiscoveryId[];
  /** What all Labs work on: the first one now, the others after it (D85). */
  readonly research: readonly DiscoveryId[];
  /** What was delivered for a discovery so far, and the time spent on it. It stays when the player changes to another one. */
  readonly studies: Partial<Readonly<Record<DiscoveryId, Study>>>;
  /** The last thing that went wrong or was finished, and when. */
  readonly notice: { readonly tick: number; readonly text: string } | null;
}

/** An order that puts something on the land. */
export type Placing = Extract<Order, { readonly type: 'build' | LineKind | 'reroute' }>;
/** With `replaces` something real goes over what is planned there. */
export type Order =
  | { readonly type: 'walk'; readonly hex: Axial }
  | { readonly type: 'gather'; readonly hex: Axial; readonly good: GoodId }
  | { readonly type: 'craft'; readonly recipe: string }
  | { readonly type: 'build'; readonly kind: BuildingKind; readonly hex: Axial; readonly facing?: number; readonly replaces?: true }
  /** Without a recipe it is the one that the machine has now. */
  | { readonly type: 'work'; readonly building: number; readonly recipe?: string; readonly count: number }
  /** Mites into the crew of a machine and back, and food for them. */
  | { readonly type: 'staff' | 'dismiss'; readonly building: number; readonly amount: number }
  | { readonly type: 'serve'; readonly building: number; readonly good: FoodId; readonly amount: number }
  /** Turns a long building round the end where goods go in, or swaps its two ends if no direction is given. Instant and free. */
  | { readonly type: 'turn'; readonly building: number; readonly facing?: number }
  | { readonly type: 'fill' | 'remove' | 'deepen'; readonly building: number }
  | { readonly type: 'stow' | 'take'; readonly building: number; readonly good: GoodId }
  /** What the Labs work on now, what they do after the others, or what they leave out. */
  | { readonly type: 'research' | 'line-up' | 'drop'; readonly discovery: DiscoveryId }
  /** Rocky brings what the discovery of now still lacks, as far as there is some. */
  | { readonly type: 'deliver' }
  /** Frees the second Rocky. Then `switch` chooses which of the two takes orders. */
  | { readonly type: 'revive' | 'switch' }
  | { readonly type: 'recipe'; readonly building: number; readonly recipe: string }
  /** Mites to a track and back, and food for them. */
  | { readonly type: 'assign' | 'recall' | 'equip'; readonly track: number; readonly amount: number }
  | { readonly type: 'feed'; readonly track: number; readonly good: FoodId; readonly amount: number }
  /** Takes a track up, or turns its direction. Turning is instant. */
  | { readonly type: 'lift' | 'reverse'; readonly track: number }
  | { readonly type: 'drain'; readonly aqueduct: number }
  /** From the building where mites load, or brine comes from, to the other one. A track can begin at a tile of another one too. */
  | ({ readonly type: LineKind; readonly hexes: readonly Axial[]; readonly under?: readonly Axial[]; readonly replaces?: true } & Ends)
  /** Between the same ends if none are given. */
  | ({ readonly type: 'reroute'; readonly line: number; readonly isTurned?: true; readonly replaces?: true } & Partial<Ends> & Way)
  /** Plans a building, a line, or how a line goes on from a loose end. The same rules hold, but nothing is paid. */
  | { readonly type: 'plan'; readonly order: Placing }
  | { readonly type: 'unplan' | 'realize'; readonly ghosts: readonly number[] }
  | { readonly type: 'cancel'; readonly job: number }
  | { readonly type: 'collect'; readonly hex: Axial }
  | { readonly type: 'discard'; readonly good: GoodId };

export type Outcome = { readonly ok: true; readonly state: State } | { readonly ok: false; readonly reason: string; /** Only a plan is in the way. */ readonly isPlanned?: true };

const newRocky = (id: Rocky['id'], hex: Axial): Rocky => ({ id, hex, next: null, stepMs: 0, workMs: 0, pack: {} });

/** The same state, with the other Rocky as the one that takes orders. */
export const switched = (state: State): State => (state.other ? { ...state, ...state.other, other: { rocky: state.rocky, jobs: state.jobs } } : state);
/** Does something for the Rocky that takes orders, and then for the other one. */
function forEach(before: State, act: (state: State) => State): State {
  const state = act(before);
  return state.other ? switched(act(switched(state))) : state;
}
/** The orders of both. */
export const allJobs = ({ jobs, other }: State): readonly Job[] => (other ? [...jobs, ...other.jobs] : jobs);

export const newGame = (seed: number): State => ({
  version: SAVE_VERSION, seed, tick: 0, nextId: 1,
  rocky: newRocky(1, { q: 0, r: 0 }), other: null, shell: shellPlace(seed),
  jobs: [], buildings: [], tracks: [], aqueducts: [], heaps: [], plan: [], badges: [], discoveries: [], research: [], studies: {}, notice: null,
});

/** The tiles of a building, or of one that is still to be built. Goods go in at the first and come out at the last. */
export const tilesOf = ({ kind, hex, facing = 0 }: Pick<Building, 'kind' | 'hex' | 'facing'>): readonly Axial[] =>
  (buildingDef(kind).isLong ? [hex, add(hex, DIRECTIONS[facing]!)] : [hex]);
const covers = (building: Pick<Building, 'kind' | 'hex' | 'facing'>, hex: Axial): boolean => tilesOf(building).some((h) => equals(h, hex));

export const buildingAt = (state: State, hex: Axial) => state.buildings.find((b) => covers(b, hex));
const buildingOf = (state: State, id: number) => state.buildings.find((b) => b.id === id);

const labsOf = (state: State) => state.buildings.filter((b) => b.kind === 'lab');

/** What was done for a discovery so far. */
export const studyOf = (state: State, id: DiscoveryId): Study => state.studies[id] ?? { paid: {}, ms: 0 };
/** What a discovery still lacks of its price. */
export const unpaid = (state: State, id: DiscoveryId): Goods => (state.discoveries.includes(id) ? {} : lacks(studyOf(state, id).paid, discoveryDef(id).price));
/** Whether the Labs are at work: the whole price of the first discovery in the line is in. */
export const isResearching = (state: State): boolean => state.research.length > 0 && labsOf(state).length > 0 && goodsIn(unpaid(state, state.research[0]!)).length === 0;
/** What Labs still take, all of them together. Some may lie in one that was brought for an earlier discovery. */
const wanted = (state: State): Goods => {
  const [id] = state.research;
  return id ? lacks(labsOf(state).reduce((sum, b) => plus(sum, b.stock), {}), unpaid(state, id)) : {};
};
/** As much of some goods as there is in others. */
const upTo = (goods: Goods, most: Goods): Goods => Object.fromEntries(goodsIn(goods).flatMap(([id, n]) => ((most[id] ?? 0) > 0 ? [[id, Math.min(n, most[id]!)]] : [])));

/** What a machine can make on this tile. Empty for buildings that make nothing. */
export function recipesAt(seed: number, kind: BuildingKind, hex: Axial): readonly Recipe[] {
  const places = placesAt(landOf(seed), hex, buildingDef(kind).works);
  return RECIPES.filter((r) => r.madeIn === kind && (!r.at || places.includes(r.at)));
}

/** What a machine can make there now, after the discoveries so far. */
export const choicesAt = (state: State, kind: BuildingKind, hex: Axial): readonly Recipe[] =>
  recipesAt(state.seed, kind, hex).filter((r) => (!r.after || state.discoveries.includes(r.after)) && !(r.isOnce && !state.shell));

const trackOf = (state: State, id: number) => state.tracks.find((t) => t.id === id);
const has = (hexes: readonly Axial[], hex: Axial): boolean => hexes.some((h) => equals(h, hex));
/** Whether a track or an aqueduct lies on a tile, and not under it. */
const liesOn = (hex: Axial) => ({ hexes, under }: Way): boolean => has(hexes, hex) && !has(under, hex);
/** The track that lies on a tile. */
export const trackAt = (state: State, hex: Axial): Track | undefined => state.tracks.find(liesOn(hex));
/** The track or the aqueduct that runs under a tile. There is one at most (D77). */
export const tunnelAt = (state: State, hex: Axial): Track | Aqueduct | undefined => [...state.tracks, ...state.aqueducts].find((l) => has(l.under, hex));
/** All tracks that end at a building. */
export const tracksOf = (state: State, building: number): readonly Track[] =>
  state.tracks.filter((t) => t.from.building === building || t.to.building === building);

export const heapAt = (state: State, hex: Axial): Heap | undefined => state.heaps.find((h) => equals(h.hex, hex));

const aqueductOf = (state: State, id: number) => state.aqueducts.find((a) => a.id === id);
/** The aqueduct that lies on a tile. */
export const aqueductAt = (state: State, hex: Axial): Aqueduct | undefined => state.aqueducts.find(liesOn(hex));
/** All aqueducts that end at a building. */
export const aqueductsOf = (state: State, building: number): readonly Aqueduct[] => state.aqueducts.filter((a) => a.from === building || a.to === building);

/** A track and all that share its mites with it, the one where they live first. */
export const teamAt = (state: State, track: Track): readonly Track[] => teamOf(state.tracks, rootOf(state.tracks, track));
/** A track with all that share its mites, as if it were one: who walks on it, and what they eat. */
export function wholeTrack(state: State, track: Track): Track {
  const team = teamAt(state, track);
  return team.length === 1 ? track : { ...team[0]!, out: team.flatMap((t) => t.out), back: team.flatMap((t) => t.back) };
}
/** Items a minute on a track and its branches, if each of them is used as much. */
export function teamFlow(state: State, track: Track): number {
  const team = teamAt(state, track);
  return flowOf(wholeTrack(state, track), team.reduce((sum, t) => sum + fullWay(state.tracks, t)!.hexes.length, 0) / team.length);
}
/** Why no branch can begin at a tile of a track, or undefined if one can. */
export function forkProblem(state: State, hex: Axial): string | undefined {
  const track = trackAt(state, hex);
  if (!track) return 'There is no track here';
  if (branchesOf(state.tracks, track).some((t) => equals(t.trunk!.hex, hex)) || allJobs(state).some((j) => j.type === 'track' && j.isBranch && equals(j.from, hex))) return 'This tile is a fork already';
  return isBusy(state, [track]) ? 'Rocky still has work on this track' : undefined;
}
/** Whether tracks are being taken up, or get another way. */
const isBusy = (state: State, tracks: readonly Track[]): boolean =>
  allJobs(state).some((j) => tracks.some(({ id }) => (j.type === 'lift' && j.track === id) || (j.type === 'reroute' && j.line === id)));
/** Whether a branch is ordered that begins on a track. */
const isForking = (state: State, track: Track): boolean => allJobs(state).some((j) => j.type === 'track' && j.isBranch && has(track.hexes, j.from));

const slotsFor = (pack: Goods): number => goodsIn(pack).reduce((sum, [id, n]) => sum + Math.ceil(n / goodDef(id).stack), 0);
export const fitsPack = (pack: Goods): boolean => slotsFor(pack) <= PACK_SLOTS;

/** How many more of one good fit in a pack. */
export function packRoom(pack: Goods, good: GoodId): number {
  const { stack } = goodDef(good);
  const has = pack[good] ?? 0;
  const others = slotsFor({ ...pack, [good]: 0 });
  return Math.max(0, (PACK_SLOTS - others) * stack - has);
}

/** As much of some goods as fits into a pack. */
function upToRoom(pack: Goods, goods: Goods): Goods {
  let fits: Goods = {};
  for (const [id, n] of goodsIn(goods)) fits = plus(fits, { [id]: Math.min(n, packRoom(plus(pack, fits), id)) });
  return fits;
}

/** The most that a machine holds of what it uses up. */
export function inputsOf({ recipe }: Pick<Building, 'recipe'>): Goods {
  if (!recipe) return {};
  const def = recipeDef(recipe)!;
  const { needs, isFuelled, isOnce } = def;
  return { ...(isHeated(def) ? { steam: FUEL_ROOM } : {}), ...plus({}, needs, isOnce ? 1 : MACHINE_ROUNDS), ...(isFuelled ? { peat: FUEL_ROOM } : {}) };
}

/** What lies ready in a building: not what a machine is about to use. */
export function readyIn({ recipe, stock }: Building): Goods {
  const uses = inputsOf({ recipe });
  return Object.fromEntries(goodsIn(stock).filter(([id]) => !uses[id]));
}

/** What fits into a Stockpile. It holds one good, whichever came first. */
export function stockpileRoom({ kind, stock, isDeep }: Building, good: GoodId): number {
  const held = goodsIn(stock)[0];
  return kind !== 'stockpile' || (held && held[0] !== good) ? 0 : (isDeep ? DEEP_ROOM : STOCKPILE_ROOM) - (held?.[1] ?? 0);
}

/** What a machine still takes for its recipe. */
export const machineRoom = (machine: Building): Goods => lacks(machine.stock, inputsOf(machine));

/** Whether steam reaches a machine, through a conduit or from next door (D87). It burns no Peat then. */
export const isSteamed = (state: State, machine: Building): boolean => state.buildings.some((b) => b.kind === 'cap' && flowsTo(state, b).some(({ id }) => id === machine.id));
/** What a machine uses up for one round of a recipe where it stands. */
const needsAt = (state: State, machine: Building, recipe: Recipe): Goods => (recipe.burns && isSteamed(state, machine) ? plus(recipe.needs, { peat: recipe.needs.peat ?? 0 }, -1) : recipe.needs);
/** What the round that has begun took. */
const spentIn = ({ recipe, isOnSteam }: Building): Goods => {
  const { needs, burns } = recipeDef(recipe!)!;
  return isOnSteam && burns ? plus(needs, { peat: needs.peat ?? 0 }, -1) : needs;
};

const withoutFluids = (goods: Goods): Goods => Object.fromEntries(goodsIn(goods).filter(([id]) => !isFluid(id)));

/** The price of a track or an aqueduct. What is underground takes only its two ends. A branch has no hopper at its start. */
export const priceOf = (kind: LineKind, way: Way, isBranch = false): Goods => lineCost(kind, way.hexes.length - way.under.length, tunnelsOf(way), isBranch ? 1 : 2);

/** How many rounds of a recipe by hand a pack is enough for, and has room for all along. */
export function craftable(pack: Goods, recipe: string): number {
  const { needs, gives } = recipeDef(recipe)!;
  let rounds = 0;
  for (let left = pack; goodsIn(lacks(left, needs)).length === 0; rounds++) {
    left = plus(plus(left, needs, -1), gives);
    if (!fitsPack(left)) break;
  }
  return rounds;
}

/** What a job uses up. Rocky needs all of it in the pack before the work begins. */
function needsOf(job: Job): Goods {
  switch (job.type) {
    case 'build': return buildingDef(job.kind).cost;
    case 'work':
    case 'reroute':
    case 'deliver':
    case 'fill': return job.goods;
    case 'staff': return { worker: job.amount };
    case 'serve': return { [job.good]: job.amount };
    case 'revive': return { solvent: 1 };
    case 'deepen': return DEEP_COST;
    case 'equip': return { pannier: job.amount };
    case 'track':
    case 'aqueduct':
    case 'conduit': return priceOf(job.type, job, job.isBranch);
    case 'assign': return { worker: job.amount };
    case 'feed': return { [job.good]: job.amount };
    default: return {};
  }
}

/** The last few, each with what it was made of. It depends on nothing else, so it is only ever worked out once. */
const signals: { readonly of: readonly unknown[]; readonly signal: Signal }[] = [];
const signalIn = new WeakMap<State, Signal>();
/** Where the signal reaches now (D90): from where Rocky woke, over every building and every tile of a line. */
export function signalOf(state: State): Signal {
  const known = signalIn.get(state);
  if (known) return known;
  const lines = [...state.tracks, ...state.aqueducts];
  // The places stay the same objects from tick to tick.
  const of = [...state.buildings.flatMap((b) => [b.hex, b.facing]), ...lines.map((l) => l.hexes)];
  let found = signals.find((s) => s.of.length === of.length && s.of.every((part, i) => part === of[i]));
  if (!found) {
    found = { of, signal: makeSignal([...state.buildings.flatMap(tilesOf), ...lines.flatMap((l) => l.hexes)]) };
    signals.unshift(found);
    signals.length = Math.min(signals.length, 4);
  }
  signalIn.set(state, found.signal);
  return found.signal;
}
export const hasSignal = (state: State, hex: Axial): boolean => pastSignal(signalOf(state), hex) === 0;
/** Whether Rocky can go there. */
export const isInReach = (state: State, hex: Axial): boolean => pastSignal(signalOf(state), hex) <= SIGNAL.past;
/** Whether the player can see it. */
export const isSeen = (state: State, hex: Axial): boolean => signalOf(state).steps.has(hexKey(hex));
const TOO_FAR = 'That is too far from the signal of your base. Build closer to it first';

/** All that Rocky can use now: what is in the pack, and what lies ready in buildings. */
export const owned = (state: State): Goods => state.buildings.reduce((sum, b) => (isInReach(state, b.hex) ? plus(sum, readyIn(b)) : sum), state.rocky.pack);

/** All that Rocky has or will have once every open job is done. New orders are measured against this, so they can be planned ahead. */
export function forecast(state: State): Goods {
  const { goods } = afterJobs(state, owned(state));
  if (!state.other) return goods;
  // Each Rocky carries its own goods. What the other one will fetch from buildings for its orders is taken already.
  const rest = afterJobs(switched(state), state.other.rocky.pack).goods;
  return plus(goods, Object.fromEntries(goodsIn(rest).filter(([, n]) => n < 0)));
}

/** What is left of some goods once the orders of one Rocky are done, and what lies in the pack then, which is all that Rocky makes things of by hand. */
function afterJobs(state: State, start: Goods): { readonly goods: Goods; readonly pack: Goods } {
  let goods = start;
  let { pack } = state.rocky;
  for (const job of state.jobs) {
    const needs = needsOf(job);
    goods = plus(goods, needs, -1);
    pack = lacks(needs, pack);
    if (job.type === 'gather') {
      goods = plus(goods, { [job.good]: job.count - job.done });
      pack = plus(pack, { [job.good]: Math.min(job.count - job.done, packRoom(pack, job.good)) });
    } else if (job.type === 'craft') {
      const { needs: uses, gives } = recipeDef(job.recipe)!;
      const count = craftable(pack, job.recipe);
      [goods, pack] = [goods, pack].map((all) => plus(plus(all, uses, -count), gives, count)) as [Goods, Goods];
    } else if (job.type === 'stow') pack = plus(pack, { [job.good]: -(pack[job.good] ?? 0) });
    else if (job.type === 'take') pack = plus(pack, { [job.good]: Math.min(readyIn(buildingOf(state, job.building)!)[job.good] ?? 0, packRoom(pack, job.good)) });
    else if (job.type === 'work') {
      const recipe = recipeDef(job.recipe)!;
      const machine = buildingOf(state, job.building)!;
      goods = plus(goods, recipe.gives, job.count - job.done);
      // What it uses of goods that lie ready in the machine, because they are for another recipe.
      const uses = inputsOf(machine);
      const beside = job.beside ?? {};
      goods = plus(goods, beside, -1);
      const inside = lacks(plus(job.goods, beside), plus({}, needsAt(state, machine, recipe), job.count - job.done));
      if (machine.recipe !== job.recipe) goods = plus(goods, Object.fromEntries(goodsIn(inside).filter(([id]) => !uses[id])), -1);
    }
    else if (job.type === 'dismiss') goods = plus(goods, { worker: job.amount });
    else if (job.type === 'recall') goods = plus(goods, { worker: job.amount });
    else if (job.type === 'remove') goods = plus(goods, readyIn(buildingOf(state, job.building)!), -1);
    else if (job.type === 'collect') {
      const fits = upToRoom(pack, heapAt(state, job.hex)?.goods ?? {});
      [goods, pack] = [plus(goods, fits), plus(pack, fits)];
    }
  }
  return { goods, pack };
}

const no = (reason: string): Outcome => ({ ok: false, reason });
const yes = (state: State): Outcome => ({ ok: true, state });
type NewJob = Job extends infer J ? (J extends Job ? Omit<J, 'id' | 'done'> : never) : never;

const addJob = (state: State, job: NewJob, place = state.jobs.length): Outcome => {
  if (state.jobs.length >= MAX_JOBS) return no(`Rocky has ${MAX_JOBS} orders already`);
  const made = { ...job, id: state.nextId, done: 0 } as Job;
  const site = siteOf(state, made);
  if (site && !equals(site, state.rocky.hex) && !isInReach(state, site)) return no(TOO_FAR);
  return yes(withJobs({ ...state, nextId: state.nextId + 1 }, [...state.jobs.slice(0, place), made, ...state.jobs.slice(place)]));
};

const payable = (state: State, needs: Goods): string | undefined => {
  const missing = lacks(forecast(state), needs);
  return goodsIn(missing).length > 0 ? `Needs ${inWords(missing)} more` : undefined;
};

const isLineJob = (job: Job): job is Job & { readonly type: LineKind } => job.type in LINES;
/** A job that lays tiles, and where. */
const lays = (job: Job): job is Job & { readonly type: LineKind | 'reroute' } => isLineJob(job) || job.type === 'reroute';

const isTaken = (state: State, hex: Axial): boolean =>
  (state.shell !== null && equals(state.shell, hex)) || heapAt(state, hex) !== undefined ||
  buildingAt(state, hex) !== undefined || trackAt(state, hex) !== undefined || aqueductAt(state, hex) !== undefined
  || allJobs(state).some((j) => (j.type === 'build' ? covers(j, hex) : lays(j) && liesOn(hex)(j)));

/** Why a building cannot stand here, or undefined if it can. The price is not looked at. */
export function siteProblem(state: State, hex: Axial, kind: BuildingKind, facing = 0): string | undefined {
  const land = landOf(state.seed);
  const { works, stands, label } = buildingDef(kind);
  for (const tile of tilesOf({ kind, hex, facing })) {
    // A rift is no ground to stand on, but a cap goes over it.
    const isOver = works === 'on' && recipesAt(state.seed, kind, hex).length > 0;
    if (!canWalk(land, tile) && !isOver) return 'Nothing can be built here';
    if (!hasSignal(state, tile)) return 'There is no signal here. Build closer to your base first';
    if (heapAt(state, tile)) return 'Pick up what lies here first';
    if (isTaken(state, tile)) return 'This tile is taken';
    if (works !== 'on' && land.findAt(tile) !== undefined) return `The ${label} needs bare ground`;
  }
  return works && recipesAt(state.seed, kind, hex).length === 0 ? `The ${label} stands ${stands}` : undefined;
}

/** Where track and aqueducts can lie: on bare ground. `base` has the signal, if a line is left out of `state` that carries some of it. */
const isFreeForTrack = (state: State, base = state) => (hex: Axial): boolean =>
  canWalk(landOf(state.seed), hex) && !landOf(state.seed).findAt(hex) && hasSignal(base, hex) && !isTaken(state, hex);

/** Where they can pass underground: under whatever there is but brine and rifts, with one of them under a tile. */
const canDig = (state: State, base = state) => (hex: Axial): boolean =>
  canWalk(landOf(state.seed), hex) && hasSignal(base, hex) && !tunnelAt(state, hex) && !allJobs(state).some((j) => lays(j) && has(j.under, hex));

/** The way of a track or an aqueduct from a building through some points, the last of which may be a building. Undefined if there is none. */
export function trackWay(state: State, points: readonly Axial[]): Way | undefined {
  return wayThrough(points, isFreeForTrack(state), canDig(state));
}

/** With a `heading` the first point is the tile of a track that mites come to in this direction, where a branch leaves it. */
function wayThrough(points: readonly Axial[], isFree: (hex: Axial) => boolean, isDug: (hex: Axial) => boolean, heading: number | null = null, isOpen = false): Way | undefined {
  // Points that lie side by side were laid by hand, tile by tile. They stay as they are, and only the rest is looked for.
  const isNext = (i: number) => distance(points[i]!, points[i + 1]!) === 1;
  const all = points.length - 1;
  let [lead, tail] = [0, 0];
  while (lead < all && isNext(lead)) lead++;
  if (lead === all && (isOpen || all > 1)) {
    const hexes = points.slice(1, isOpen ? undefined : -1);
    const under = hexes.filter((h) => !isFree(h));
    if (isLine(points[0]!, hexes, isOpen ? beyond(points[all]!, points[all - 1]) : points[all]!, under) && under.every(isDug)) return { hexes, under };
  }
  while (tail < all && isNext(all - tail - 1)) tail++;
  if (tail > lead && heading === null && !isOpen) {
    const back = wayThrough([...points].reverse(), isFree, isDug);
    return back && { hexes: [...back.hexes].reverse(), under: back.under };
  }
  // The search goes on from two tiles above the ground, so that it keeps to the gentle turn there.
  let seam = lead - 1;
  while (seam > 0 && !(isFree(points[seam]!) && isFree(points[seam + 1]!))) seam--;
  if (lead === all || seam <= 0) return findLine(points, isFree, isDug, heading, isOpen);
  const kept = points.slice(1, seam + 1);
  const rest = findLine(points.slice(seam), (h) => isFree(h) && !has(kept, h), (h) => isDug(h) && !has(kept, h), null, isOpen);
  return rest && { hexes: [...kept, ...rest.hexes], under: [...kept.filter((h) => !isFree(h)), ...rest.under] };
}

/** The way from where mites load up to a tile of a track, that tile included, and the building where they begin. */
function leadTo(state: State, track: Track, hex: Axial): Way & { readonly start: Axial } {
  const { hexes, under } = fullWay(state.tracks, track)!;
  const lead = hexes.slice(0, hexes.findIndex((h) => equals(h, hex)) + 1);
  return { start: endsOf(state, track)[0], hexes: lead, under: under.filter((h) => has(lead, h)) };
}
/** Whether a line goes on from the tiles that lead to it, without a sharp turn. */
const isLineFrom = (lead: Way & { readonly start: Axial }, { hexes, under }: Way, to: Axial): boolean =>
  !(hexes[0] && lead.hexes.length > 0 && has(under, hexes[0])) && isLine(lead.start, [...lead.hexes, ...hexes], to, [...lead.under, ...under]);
/** Whether all branches of a track, and theirs, still lie well if it gets another way. */
function keepsBranches(state: State, id: number, { hexes, under }: Way): boolean {
  const tracks = state.tracks.map((t) => (t.id === id ? { ...t, hexes, under } : t));
  const isWell = (track: Track): boolean => branchesOf(tracks, track).every((t) => {
    const way = fullWay(tracks, t);
    if (!way) return false;
    const [start, end] = endsOf({ ...state, tracks }, t);
    return isLine(start, way.hexes, end, way.under) && isWell(t);
  });
  const track = tracks.find((t) => t.id === id);
  return !track || isWell(track);
}

/** The two tiles that a line joins, those of its buildings or the fork where it begins, what leads there, and the state as if it did not lie there. */
function without(state: State, id: number): { readonly ends: readonly [Axial, Axial]; readonly lead: Way & { readonly start: Axial }; readonly rest: State; readonly line: Track | Aqueduct; readonly kind: LineKind } | undefined {
  const track = trackOf(state, id);
  if (track) {
    const [start, end] = endsOf(state, track);
    const { trunk } = track;
    return { kind: 'track', line: track, ends: [trunk?.hex ?? start, end], lead: trunk ? leadTo(state, trackOf(state, trunk.track)!, trunk.hex) : { start, hexes: [], under: [] },
      rest: { ...state, tracks: state.tracks.filter((t) => t !== track) } };
  }
  const aqueduct = aqueductOf(state, id);
  const ends = aqueduct && endsOf(state, aqueduct);
  return aqueduct && { kind: aqueduct.kind ?? 'aqueduct', line: aqueduct, ends: ends!, lead: { start: ends![0], hexes: [], under: [] }, rest: { ...state, aqueducts: state.aqueducts.filter((a) => a !== aqueduct) } };
}

/** The buildings of a line, NOWHERE for a loose end. */
export const buildingsOf = (line: Track | Aqueduct): readonly [number, number] => ('out' in line ? [line.from.building, line.to.building] : [line.from, line.to]);
const lineOf = (state: State, id: number): Track | Aqueduct | undefined => trackOf(state, id) ?? aqueductOf(state, id);

/** An end of a line from which it can be continued. */
export interface Grip {
  readonly line: number;
  readonly atStart: boolean;
}
/** The loose end that lies on a tile (D93). */
export function looseEndAt(state: State, hex: Axial): Grip | undefined {
  const line = trackAt(state, hex) ?? aqueductAt(state, hex);
  if (!line) return undefined;
  const [from, to] = buildingsOf(line);
  if (to === NOWHERE && equals(line.hexes.at(-1)!, hex)) return { line: line.id, atStart: false };
  return from === NOWHERE && !('trunk' in line) && equals(line.hexes[0]!, hex) ? { line: line.id, atStart: true } : undefined;
}
/** The loose ends of a line, with the tile of each. */
export const looseEndsOf = (line: Track | Aqueduct): readonly { readonly hex: Axial; readonly atStart: boolean }[] => {
  const [from, to] = buildingsOf(line);
  return [...(from === NOWHERE && !('trunk' in line) && line.hexes[0] ? [{ hex: line.hexes[0], atStart: true }] : []), ...(to === NOWHERE && line.hexes[0] ? [{ hex: line.hexes.at(-1)!, atStart: false }] : [])];
};

/** The two tiles between which the own tiles of a line lie: those of its buildings, or the fork where a branch begins. */
export const endsOfLine = (state: State, id: number): readonly [Axial, Axial] => without(state, id)!.ends;

/** What another way for a line costs: only what is new of it. Nothing comes back for what is given up (Marcin, D94). */
export function rerouteCost(state: State, id: number, way: Way): Goods {
  const { kind, line } = without(state, id)!;
  const tunnels = (of: Way) => stretchesOf(of).filter((s) => s.isUnder).map((s) => of.hexes.slice(s.from, s.to).map(hexKey).sort().join());
  const old = tunnels(line);
  return lineCost(kind, newTiles(line, way).filter((h) => !has(way.under, h)).length, tunnels(way).filter((t) => !old.includes(t)).length, 0);
}
/** So many tiles above the ground are lost with it. */
export const lostTiles = (state: State, id: number, way: Way): number => {
  const { line } = without(state, id)!;
  return line.hexes.filter((h) => !has(line.under, h) && !(has(way.hexes, h) && !has(way.under, h))).length;
};

/** A way for a line of which the tile at `index` is pulled to `goal`. As much as makes sense of the rest stays. Undefined if there is none. */
export function bendWay(state: State, id: number, way: Way, index: number, goal: Axial): Way | undefined {
  const { ends, rest, lead } = without(state, id)!;
  const [isFree, isDug] = [isFreeForTrack(rest, state), canDig(rest, state)];
  const all = [lead.start, ...lead.hexes, ...way.hexes, ends[1]];
  /** Where its own tiles begin. What comes before belongs to other tracks and stays. */
  const own = all.length - way.hexes.length - 1;
  const last = all.length - 1;
  const at = index + own;
  const isAbove = (i: number) => i < 0 || i > last || !has(way.under, all[i]!);
  let best: { readonly way: Way; readonly cost: number } | undefined;
  for (let wide = 1, found = 0; found < 4 && wide <= last; wide++) {
    if (best) found++;
    const [a, b] = [Math.max(own - 1, at - wide), Math.min(last, at + wide)];
    if (![a - 1, a, b, b + 1].every(isAbove)) continue;
    if (equals(goal, all[a]!) || equals(goal, all[b]!)) continue;
    const [head, tail] = [all.slice(0, a), all.slice(b + 1)];
    const kept = [...head, ...tail];
    // One more tile on each side keeps the turns there gentle.
    const isFork = a === own - 1 && a > 0;
    const points = [...(isFork ? [] : head.slice(-1)), all[a]!, goal, all[b]!, ...tail.slice(0, 1)];
    const middle = findLine(points, (h) => isFree(h) && !has(kept, h), (h) => isDug(h) && !has(kept, h), isFork ? DIRECTIONS.findIndex((d) => equals(add(all[a - 1]!, d), all[a]!)) : null);
    if (!middle) continue;
    const bent: Way = { hexes: [...head.slice(own), ...middle.hexes, ...tail.slice(0, -1)], under: [...way.under.filter((h) => has(kept, h)), ...middle.under] };
    if (!isLineFrom(lead, bent, ends[1]) || !keepsBranches(state, id, bent)) continue;
    const cost = 2 * bent.hexes.length + bent.hexes.filter((h) => !has(way.hexes, h)).length;
    if (!best || cost < best.cost) best = { way: bent, cost };
  }
  return best?.way;
}

/** The tiles that Rocky has to lay for another way: those that are new, or go under the ground or out of it. */
export const newTiles = (line: Way, way: Way): readonly Axial[] => way.hexes.filter((h) => !has(line.hexes, h) || has(line.under, h) !== has(way.under, h));

/** What stands on a tile, or will stand there. */
const planAt = (state: State, hex: Axial): Pick<Building, 'kind' | 'hex' | 'facing'> | undefined =>
  buildingAt(state, hex) ?? allJobs(state).flatMap((j) => (j.type === 'build' && covers(j, hex) ? [j] : []))[0];
const kindAt = (state: State, hex: Axial): BuildingKind | undefined => planAt(state, hex)?.kind;

/** The tile of a building where goods go in, or come out. Any other tile is its own. */
const inEnd = (state: State, hex: Axial): Axial => planAt(state, hex)?.hex ?? hex;
const outEnd = (state: State, hex: Axial): Axial => {
  const plan = planAt(state, hex);
  return plan ? tilesOf(plan).at(-1)! : hex;
};
/** The tiles that a whole line lies between: where it loads and where it unloads, or the next one straight on at a loose end. */
export function endsOf(state: State, line: Track | Aqueduct): readonly [Axial, Axial] {
  const isTrack = 'out' in line;
  const [from, to] = buildingsOf(line);
  const { hexes } = isTrack ? fullWay(state.tracks, line)! : line;
  const [first, last] = [buildingOf(state, from), buildingOf(state, to)];
  const start = first ? tilesOf(first).at(-1)! : isTrack && line.trunk ? endsOf(state, rootOf(state.tracks, line))[0] : beyond(hexes[0]!, hexes[1] ?? last?.hex, 3);
  return [start, last?.hex ?? beyond(hexes.at(-1)!, hexes.at(-2) ?? (first && start))];
}

/** All that a recipe can use, steam included. */
const takesFor = (recipe: Recipe): readonly GoodId[] => (isHeated(recipe) ? [...usesOf(recipe), 'steam'] : usesOf(recipe));

/** What a building gives to lines of a kind, or takes from them, whatever it makes just now. It may still have to be built. */
function goodsAt(state: State, hex: Axial, line: LineKind, way: 'gives' | 'takes'): readonly GoodId[] {
  const kind = kindAt(state, hex);
  if (!kind) return [];
  const fits = GOODS.map(({ id }) => id).filter((id) => lineFor(id) === line);
  if (kind === 'stockpile') return line === 'track' ? fits : [];
  const choices = choicesAt(state, kind, inEnd(state, hex));
  // A crew takes food too.
  const all: readonly GoodId[] = way === 'gives' ? choices.flatMap((r) => goodsIn(r.gives).map(([id]) => id))
    : kind === 'lab' ? DISCOVERIES.flatMap((d) => goodsIn(d.price).map(([id]) => id)) : [...choices.flatMap(takesFor), ...(buildingDef(kind).places ? ['peat', 'paste'] as const : [])];
  return fits.filter((id) => all.includes(id));
}
/** What mites could ever carry from one building to another, or an aqueduct bring. */
export function cargoBetween(state: State, from: Axial, to: Axial, line: LineKind = 'track'): readonly GoodId[] {
  if (equals(inEnd(state, from), inEnd(state, to))) return [];
  const takes = goodsAt(state, to, line, 'takes');
  return goodsAt(state, from, line, 'gives').filter((id) => takes.includes(id));
}
/** Whether something could pass from one end to the other. An end without a building is null, and fits whatever the other one does. */
const canFlow = (state: State, from: Axial | null, to: Axial | null, line: LineKind): boolean =>
  (from && to ? cargoBetween(state, from, to, line) : from ? goodsAt(state, from, line, 'gives') : to ? goodsAt(state, to, line, 'takes') : ['any']).length > 0;
/** Whether a track can begin or end here, at a building that gives or takes goods, or an aqueduct, at one with brine. */
export function isLineEnd(state: State, hex: Axial, line: LineKind): boolean {
  const kind = kindAt(state, hex);
  if (kind === 'stockpile' || kind === 'lab') return line === 'track';
  return !!kind && recipesAt(state.seed, kind, hex).some((r) => [...takesFor(r), ...goodsIn(r.gives).map(([id]) => id)].some((id) => lineFor(id) === line));
}
/** Whether a new line can begin here: at a building, on bare ground (D93), or for a track at a tile of another one, where it forks (D92). */
export const isLineStart = (state: State, hex: Axial, line: LineKind): boolean => isLineEnd(state, hex, line) || isFreeForTrack(state)(hex) || (line === 'track' && trackAt(state, hex) !== undefined && !forkProblem(state, hex));
/** Whether a line would carry something only the other way than it was drawn. It is laid that way then. */
export const isBackward = (state: State, from: Axial, to: Axial, line: LineKind): boolean =>
  cargoBetween(state, from, to, line).length === 0 && cargoBetween(state, to, from, line).length > 0;

/** A line as it is drawn. */
export interface Drawing extends Ends {
  /** Undefined if there is none. */
  readonly way: Way | undefined;
  /** The last point has something in the way, so the line can only pass below it. `way` ends before it. */
  readonly isBelow?: true;
  /** A line that is continued gets the other direction. */
  readonly isTurned?: true;
}

/**
 * A track or an aqueduct from the first point to the last, past those between them. Each may be a building, bare ground, or at the start
 * the tile of a track where it forks. With a `grip` the points are the tiles of that line, in the order from its other end, and where it goes on to.
 * It is turned round if it would carry something only that way.
 */
export function lineThrough(state: State, line: LineKind, points: readonly Axial[], grip?: Grip): Drawing {
  const [first, goal] = [points[0]!, points.at(-1)!];
  const found = grip && without(state, grip.line);
  const on = found && trackOf(state, grip!.line);
  const isAt = (hex: Axial) => planAt(state, hex) !== undefined;
  const trunk = on?.trunk ? trackOf(state, on.trunk.track) : !found && line === 'track' && !isAt(first) ? trackAt(state, first) : undefined;
  const fork = trunk && (on?.trunk?.hex ?? first);
  const lead = trunk && leadTo(state, trunk, fork!);
  const home = trunk ? trunk.from.building : found ? buildingsOf(found.line)[grip!.atStart ? 1 : 0] : NOWHERE;
  const begin = found || trunk ? buildingOf(state, home)?.hex ?? null : isAt(first) ? first : null;
  const end = isAt(goal) ? goal : null;
  const base = !grip?.atStart;
  const flows = (isForward: boolean) => (isForward ? canFlow(state, begin, end, line) : canFlow(state, end, begin, line));
  const isForward = trunk || (on && branchesOf(state.tracks, on).length > 0) || flows(base) || !flows(!base) ? base : !base;
  const [start, stop] = [begin && (isForward ? outEnd : inEnd)(state, begin), end && (isForward ? inEnd : outEnd)(state, end)];
  const [isFree, isDug] = [isFreeForTrack(found?.rest ?? state, state), canDig(found?.rest ?? state, state)];
  const isOpen = !stop && isFree(goal);
  // Its first tile is the first point, unless that is a building or a fork.
  const isOwn = !fork && !start;
  const through = [fork ?? start ?? first, ...points.slice(found && !isOwn ? 0 : 1, -1), stop ?? goal];
  const before = lead && (lead.hexes.at(-2) ?? lead.start);
  const heading = before ? DIRECTIONS.findIndex((d) => equals(add(before, d), fork!)) : null;
  const rest = equals(through[0]!, through.at(-1)!) || (isOwn && !isFree(first)) ? undefined : wayThrough(through, isFree, (h) => isDug(h) && !(lead && has(lead.hexes, h)), heading, isOpen);
  const way = rest && isOwn ? { ...rest, hexes: [first, ...rest.hexes] } : rest;
  const turned = found && isForward === grip!.atStart ? { isTurned: true as const } : {};
  if (!way || (!stop && !isOpen)) return { from: isForward ? start ?? first : goal, to: isForward ? goal : start ?? first, way, ...(stop ? {} : { isBelow: true }), ...turned };
  const { hexes, under } = way;
  const tiles = [fork ?? start ?? beyond(hexes[0]!, hexes[1] ?? stop ?? undefined, 3), stop ?? beyond(hexes.at(-1)!, hexes.at(-2) ?? fork ?? start ?? undefined)] as const;
  const isGood = lead ? isLineFrom(lead, way, tiles[1]) : isLine(tiles[0], hexes, tiles[1], under);
  const laid = isGood ? (isForward ? way : { hexes: [...hexes].reverse(), under }) : undefined;
  const [isLooseHere, isLooseThere] = [!start && !fork, !stop];
  return isForward ? { from: tiles[0], to: tiles[1], way: laid, ...looseOf(isLooseHere, isLooseThere), ...turned }
    : { from: tiles[1], to: tiles[0], way: laid, ...looseOf(isLooseThere, isLooseHere), ...turned };
}

/** Why the ends of a line do not go together, or undefined if they do. */
function endsProblem(state: State, line: LineKind, { from, to, ...ends }: Ends): string | undefined {
  const { label, from: start, to: goal } = LINES[line];
  const [first, last] = [isLooseAt(ends, 'from') ? null : from, isLooseAt(ends, 'to') ? null : to];
  if ((first && !isLineEnd(state, first, line)) || (last && !isLineEnd(state, last, line))) return `A ${label} goes from ${start} to ${goal}`;
  if (canFlow(state, first, last, line)) return undefined;
  const nameOf = (hex: Axial) => buildingDef(kindAt(state, hex)!).label;
  if (first && last) return equals(inEnd(state, first), last) ? 'It cannot end where it begins' : `The ${nameOf(first)} makes nothing that the ${nameOf(last)} takes`;
  return first ? `The ${nameOf(first)} gives nothing for ${LINES[line].a}` : `The ${nameOf(last!)} takes nothing from ${LINES[line].a}`;
}

/** Does what the player asks, or says why not. The UI asks the same function what is allowed. */
export function order(state: State, asked: Order): Outcome {
  const result = orderNow(state, asked);
  if (!result.ok || state.plan.length === 0 || !isPlacing(asked)) return result;
  // Nothing real goes over a plan by accident. What was planned just like this is simply built.
  const tiles = asked.type === 'build' ? tilesOf(asked) : newTiles(asked.type === 'reroute' ? lineOf(state, asked.line)! : { hexes: [], under: [] }, { hexes: asked.hexes, under: asked.under ?? [] }).filter((h) => !has(asked.under ?? [], h));
  const over = state.plan.filter((g) => tilesOfGhost(g).some((h) => has(tiles, h)));
  const isSame = (g: Ghost) => g.type === 'build' && asked.type === 'build' && g.kind === asked.kind && equals(g.hex, asked.hex) && (g.facing ?? 0) === (asked.facing ?? 0);
  if (!asked.replaces && !over.every(isSame)) return { ok: false, reason: 'You have planned something else here', isPlanned: true };
  return over.length === 0 ? result : yes({ ...result.state, plan: state.plan.filter((g) => !over.includes(g)) });
}
const isPlacing = (asked: Order): asked is Placing => asked.type === 'build' || asked.type === 'reroute' || asked.type in LINES;

function orderNow(state: State, asked: Order): Outcome {
  const land = landOf(state.seed);
  const isLeaving = (id: number) => allJobs(state).some((j) => j.type === 'remove' && j.building === id);
  switch (asked.type) {
    case 'walk': {
      if (!isInReach(state, asked.hex)) return no(TOO_FAR);
      if (!canWalk(land, asked.hex)) return no('Rocky cannot walk there');
      // A new walk takes the place of the last one. It waits only for a building that is going up or coming down.
      // It also ends what Rocky makes by hand, and lets go of the recipe (Marcin, D91).
      const rest = withJobs(state, state.jobs.filter((j) => j.type !== 'walk' && j.type !== 'craft'));
      const [now] = rest.jobs;
      const isBuilding = (now?.type === 'build' || now?.type === 'remove') && rest.rocky.workMs > 0 && equals(rest.rocky.hex, siteOf(rest, now)!);
      return addJob(rest, asked, isBuilding ? 1 : 0);
    }
    case 'gather':
      if (!gatherable(land, asked.hex).includes(asked.good) || buildingAt(state, asked.hex)) return no('There is nothing to gather here');
      return addJob(state, { ...asked, count: GATHER_COUNT });
    case 'craft': {
      const recipe = recipeDef(asked.recipe);
      if (recipe?.madeIn !== 'hand') return no('Rocky cannot make this by hand');
      const { pack } = afterJobs(state, {});
      if (craftable(pack, recipe.id) === 0) return no(goodsIn(lacks(pack, recipe.needs)).length > 0 ? `Needs ${inWords(recipe.needs)} in the pack` : 'Rocky’s pack is full');
      return addJob(state, { type: 'craft', recipe: recipe.id });
    }
    case 'build': {
      const { after, cost } = buildingDef(asked.kind);
      if (after && !state.discoveries.includes(after)) return no(`Needs the discovery ${discoveryDef(after).label}`);
      const problem = siteProblem(state, asked.hex, asked.kind, asked.facing) ?? payable(state, cost);
      return problem ? no(problem) : addJob(state, asked);
    }
    case 'work': {
      const machine = buildingOf(state, asked.building);
      const recipe = machine && recipesAt(state.seed, machine.kind, machine.hex).find((r) => r.id === (asked.recipe ?? machine.recipe));
      if (machine && buildingDef(machine.kind).places && !asked.recipe && !machine.recipe) return no('Choose what it makes first');
      if (!machine || !recipe || !buildingDef(machine.kind).places || isLeaving(machine.id)) return no('Rocky cannot work here');
      if (recipe.after && !state.discoveries.includes(recipe.after)) return no(`Needs the discovery ${discoveryDef(recipe.after).label}`);
      if (!Number.isSafeInteger(asked.count) || asked.count < 1 || asked.count > MACHINE_ROUNDS) return no(`Rocky works for ${MACHINE_ROUNDS} rounds at most`);
      if (state.other?.jobs.some((j) => j.type === 'work' && j.building === machine.id)) return no('The other Rocky works it');
      const planned = { ...machine, recipe: recipe.id };
      const joins = joinsOf(state, planned);
      if (isFull(planned) && !joins.some(({ pile, way, good }) => way === 'out' && good && stockpileRoom(pile, good) > 0)) return no('It is full');
      // What other orders bring here, or use up here before.
      const has = allJobs(state).reduce<Goods>((sum, j) => {
        if (!('building' in j) || j.building !== machine.id) return sum;
        return j.type === 'fill' ? plus(sum, j.goods) : j.type === 'work' ? plus(plus(plus(sum, j.goods), needsAt(state, machine, recipeDef(j.recipe)!), j.done - j.count), recipeDef(j.recipe)!.gives, j.count - j.done) : sum;
      }, machine.stock);
      // A machine that burns Peat may still be warm from before.
      const fuel = recipe.isFuelled && !isSteamed(state, machine) ? Math.ceil(Math.max(0, asked.count - machine.heat) / FUEL_ROUNDS) : 0;
      const missing = lacks(has, plus(plus({}, needsAt(state, machine, recipe), asked.count), { peat: fuel }));
      // Rocky need not bring what Stockpiles at the entry hold, unless an order before this one uses it.
      const near = joins.filter((j) => j.way === 'in').reduce<Goods>((sum, { pile }) => plus(sum, pile.stock), {});
      const free = allJobs(state).reduce((sum, j) => (j.type === 'work' && j.beside ? plus(sum, j.beside, -1) : sum), near);
      const beside = Object.fromEntries(goodsIn(missing).flatMap(([id, n]) => ((free[id] ?? 0) > 0 ? [[id, Math.min(n, free[id]!)]] : [])));
      const goods = plus(missing, beside, -1);
      const problem = payable(state, plus(goods, beside));
      return problem ? no(problem) : addJob(state, { type: 'work', building: machine.id, recipe: recipe.id, count: asked.count, goods, ...(goodsIn(beside).length > 0 ? { beside } : {}) });
    }
    case 'staff':
    case 'dismiss':
    case 'serve': {
      const { type, building: id, amount } = asked;
      const machine = buildingOf(state, id);
      const places = machine && buildingDef(machine.kind).places;
      if (!machine?.crew || !places || isLeaving(id)) return no('No crew works here');
      if (!Number.isSafeInteger(amount) || amount < 1) return no('That is not a number of mites');
      const ordered = (of: Job['type'], good?: FoodId) => allJobs(state).reduce((sum, j) => (j.type === of && 'amount' in j && 'building' in j && j.building === id && (!good || (j.type === 'serve' && j.good === good)) ? sum + j.amount : sum), 0);
      const crew = machine.crew.mites + ordered('staff') - ordered('dismiss');
      // Mites that the other Rocky brings may come later than this.
      const coming = (state.other?.jobs ?? []).reduce((sum, j) => (j.type === 'staff' && j.building === id ? sum + j.amount : sum), 0);
      if (type === 'dismiss') return crew - coming < amount ? no('There are not so many mites in it') : addJob(state, { type, building: id, amount });
      if (type === 'staff' && crew + amount > places) return no(places === 1 ? 'It has one place for a mite' : `It has ${places} places for mites`);
      if (type === 'serve' && (asked.good === 'paste' ? machine.crew.paste : machine.crew.food) + ordered('serve', asked.good) + amount > LARDER) return no(`It holds ${LARDER} ${goodDef(asked.good).label} at most`);
      const problem = payable(state, type === 'serve' ? { [asked.good]: amount } : { worker: amount });
      return problem ? no(problem) : addJob(state, type === 'serve' ? { type, building: id, good: asked.good, amount } : { type, building: id, amount });
    }
    case 'turn': {
      const building = buildingOf(state, asked.building);
      if (building?.facing === undefined) return no('It has no direction');
      const { facing } = asked;
      const isSwap = facing === undefined;
      const isWorking = allJobs(state).some((j) => (isLineJob(j) && (covers(building, j.from) || covers(building, j.to))) || (j.type === 'reroute' && (covers(building, j.from) || covers(building, j.to))));
      if (isWorking) return no('Rocky still has work here');
      const turned = (now: Building): Outcome => {
        const next = detached(withBuilding(state, now), now.id);
        return next ? yes(attached(next, now.id)) : no('Take up the track that lies right beside it first');
      };
      if (isSwap) return turned({ ...building, hex: tilesOf(building)[1]!, facing: (building.facing + 3) % 6 });
      if (!DIRECTIONS[facing]) return no('There is no such direction');
      const problem = siteProblem({ ...state, buildings: state.buildings.filter((b) => b !== building) }, building.hex, building.kind, facing);
      return problem ? no(problem) : turned({ ...building, facing });
    }
    case 'fill': {
      const machine = buildingOf(state, asked.building);
      if (machine && statusOf(machine) === 'needs-recipe') return no('Choose what it makes first');
      if (!machine?.recipe || isLeaving(machine.id)) return no('This takes no goods');
      const recipe = recipeDef(machine.recipe)!;
      const { isOnce } = recipe;
      const isHot = isSteamed(state, machine);
      const isFuelled = recipe.isFuelled && !isHot;
      const needs = withoutFluids(needsAt(state, machine, recipe));
      const inputs = withoutFluids(inputsOf(machine));
      const coming = allJobs(state).reduce<Goods>((sum, j) => (j.type === 'fill' && j.building === machine.id ? plus(sum, j.goods) : sum), {});
      const has = plus(machine.stock, coming);
      const free = forecast(state);
      if (!isFuelled && goodsIn(needs).length === 0) return no('This takes no goods');
      if (goodsIn(lacks(has, isHot && isHeated(recipe) ? plus(inputs, { peat: inputs.peat ?? 0 }, -1) : inputs)).length === 0) return no('It is full');
      // The most whole rounds that what is there, with what Rocky can bring, is enough for.
      const rounds = Math.min(isOnce ? 1 : MACHINE_ROUNDS, ...goodsIn(needs).map(([id, n]) => Math.floor(((has[id] ?? 0) + Math.max(0, free[id] ?? 0)) / n)));
      const fuel = isFuelled ? Math.min(FUEL_ROOM - (has.peat ?? 0), Math.max(0, free.peat ?? 0)) : 0;
      const goods = { ...lacks(has, plus({}, needs, rounds)), ...(fuel > 0 ? { peat: fuel } : {}) };
      if (goodsIn(goods).length > 0) return addJob(state, { type: 'fill', building: machine.id, goods });
      return no(goodsIn(needs).length === 0 ? 'Needs Peat as fuel' : `Needs ${inWords(needs)} for each round`);
    }
    case 'research':
    case 'line-up': {
      const { type, discovery: id } = asked;
      const { isLater, needs } = discoveryDef(id);
      const isNow = type === 'research';
      if (isLater) return no('This comes with the next version');
      if (state.discoveries.includes(id)) return no('This is discovered already');
      if (isNow ? state.research[0] === id : state.research.includes(id)) return no(isNow ? 'The Labs work on this already' : 'It is in the line already');
      const before = needs.find((n) => !state.discoveries.includes(n) && (isNow || !state.research.includes(n)));
      if (before) return no(`Needs the discovery ${discoveryDef(before).label}`);
      return yes({ ...state, research: isNow ? [id, ...state.research.filter((r) => r !== id)] : [...state.research, id] });
    }
    case 'drop': {
      if (!state.research.includes(asked.discovery)) return no('It is not in the line');
      // What needs it cannot stay either.
      const research = state.research.reduce<readonly DiscoveryId[]>((kept, id) =>
        (id !== asked.discovery && discoveryDef(id).needs.every((n) => state.discoveries.includes(n) || kept.includes(n)) ? [...kept, id] : kept), []);
      return yes({ ...state, research });
    }
    case 'deliver': {
      const [id] = state.research;
      if (!id) return no('Choose a discovery first');
      if (labsOf(state).length === 0 && !allJobs(state).some((j) => j.type === 'build' && j.kind === 'lab')) return no('Needs a Research Lab');
      const open = unpaid(state, id);
      if (goodsIn(open).length === 0) return no('All of it is there');
      const missing = lacks(allJobs(state).reduce<Goods>((sum, j) => (j.type === 'deliver' && j.discovery === id ? plus(sum, j.goods) : sum), {}), open);
      if (goodsIn(missing).length === 0) return no('Rocky has this order already');
      const goods = upTo(missing, forecast(state));
      return goodsIn(goods).length === 0 ? no(`Needs ${inWords(missing)} more`) : addJob(state, { type: 'deliver', discovery: id, goods });
    }
    case 'revive': {
      if (!state.shell) return no('The second Rocky is free already');
      if (allJobs(state).some((j) => j.type === 'revive')) return no('Rocky has this order already');
      if (!state.discoveries.includes('revival')) return no(`Needs the discovery ${discoveryDef('revival').label}`);
      const problem = payable(state, { solvent: 1 });
      return problem ? no(problem) : addJob(state, { type: 'revive' });
    }
    case 'switch': return state.other ? yes(switched(state)) : no('There is only one Rocky yet');
    case 'stow': {
      const pile = buildingOf(state, asked.building);
      if (!pile || isLeaving(pile.id) || stockpileRoom(pile, asked.good) === 0) return no('There is no room for this');
      return state.rocky.pack[asked.good] ? addJob(state, asked) : no('Rocky has none of this');
    }
    case 'take': {
      const from = buildingOf(state, asked.building);
      if (isFluid(asked.good)) return no(`Nobody can carry ${goodDef(asked.good).label}. It needs ${LINES[lineFor(asked.good)].a}`);
      return from && !isLeaving(from.id) && readyIn(from)[asked.good] ? addJob(state, asked) : no('There is nothing to take');
    }
    case 'remove': {
      const building = buildingOf(state, asked.building);
      if (!building || isLeaving(building.id)) return no('This is being taken down already');
      if (allJobs(state).some((j) => (isLineJob(j) || j.type === 'reroute') && (covers(building, j.from) || covers(building, j.to)))) return no('Rocky still has work here');
      if (allJobs(state).some((j) => 'building' in j && j.building === building.id)) return no('Rocky still has work here');
      if (building.kind === 'lab' && labsOf(state).length === 1 && allJobs(state).some((j) => j.type === 'deliver')) return no('Rocky still has work here');
      return addJob(state, { type: 'remove', building: building.id });
    }
    case 'deepen': {
      const pile = buildingOf(state, asked.building);
      if (!state.discoveries.includes('deep')) return no(`Needs the discovery ${discoveryDef('deep').label}`);
      if (pile?.kind !== 'stockpile' || pile.isDeep || isLeaving(pile.id)) return no('This cannot be made deeper');
      if (allJobs(state).some((j) => j.type === 'deepen' && j.building === pile.id)) return no('Rocky has this order already');
      const problem = payable(state, DEEP_COST);
      return problem ? no(problem) : addJob(state, { type: 'deepen', building: pile.id });
    }
    case 'recipe': {
      const machine = buildingOf(state, asked.building);
      const recipe = machine && recipesAt(state.seed, machine.kind, machine.hex).find((r) => r.id === asked.recipe);
      if (!machine || !recipe) return no('It cannot make this');
      if (recipe.after && !state.discoveries.includes(recipe.after)) return no(`Needs the discovery ${discoveryDef(recipe.after).label}`);
      if (recipe.isOnce && !state.shell) return no('The second Rocky is free already');
      if (machine.recipe === asked.recipe) return yes(state);
      const cleared = forEach(state, (s) => withJobs(s, s.jobs.filter((j) => (j.type !== 'fill' && j.type !== 'work') || j.building !== machine.id)));
      return yes(withBuilding(cleared, withRecipe(machine, asked.recipe)));
    }
    case 'track':
    case 'aqueduct':
    case 'conduit': {
      const { type } = asked;
      const trunk = type === 'track' ? trackAt(state, asked.from) : undefined;
      if (trunk) {
        const { from, hexes, under = [], loose } = asked;
        if (loose && loose !== 'to') return no('A branch begins at a track');
        const to = loose ? asked.to : inEnd(state, asked.to);
        const lead = leadTo(state, trunk, from);
        const start = buildingOf(state, trunk.from.building);
        const problem = forkProblem(state, from) ?? endsProblem(state, 'track', { from: start?.hex ?? lead.start, to, ...looseOf(!start, !!loose) });
        if (problem) return no(problem);
        if (!isLineFrom(lead, { hexes, under }, to) || (loose && hexes.length === 0) || !under.every((h) => has(hexes, h)) || !hexes.every((h) => (has(under, h) ? canDig : isFreeForTrack)(state)(h))) return no('There is no way for a track here');
        const short = payable(state, priceOf('track', { hexes, under }, true));
        return short ? no(short) : addJob(state, { type: 'track', from, to, hexes, under, isBranch: true, ...(loose ? { loose } : {}) });
      }
      const { loose } = asked;
      const isTurned = !loose && isBackward(state, asked.from, asked.to, type);
      const [first, last] = isTurned ? [asked.to, asked.from] : [asked.from, asked.to];
      const [from, to] = [isLooseAt(asked, 'from') ? first : outEnd(state, first), isLooseAt(asked, 'to') ? last : inEnd(state, last)];
      const hexes = isTurned ? [...asked.hexes].reverse() : asked.hexes;
      const way = { hexes, under: asked.under ?? [] };
      const { after, a } = LINES[type];
      if (!state.discoveries.includes(after)) return no(`Needs the discovery ${discoveryDef(after).label}`);
      const wrong = endsProblem(state, type, { from, to, ...(loose ? { loose } : {}) });
      if (wrong) return no(wrong);
      if (loose === 'both' && hexes.length < 2) return no('Draw it over two tiles at least');
      if (!isLine(from, hexes, to, way.under) || !way.under.every((h) => has(hexes, h)) || !hexes.every((h) => (has(way.under, h) ? canDig : isFreeForTrack)(state)(h))) return no(`There is no way for ${a} here`);
      const problem = payable(state, priceOf(type, way));
      return problem ? no(problem) : addJob(state, { type, from, to, ...way, ...(loose ? { loose } : {}) });
    }
    case 'assign':
    case 'recall':
    case 'equip':
    case 'feed': {
      const { type, amount } = asked;
      const on = trackOf(state, asked.track);
      // Mites live on the track where all branches begin, and go wherever something is needed.
      const track = on && wholeTrack(state, on);
      const id = track?.id ?? asked.track;
      if (!track || !Number.isSafeInteger(amount) || amount < 1) return no('There is no such track');
      if (allJobs(state).some((j) => j.type === 'lift' && j.track === id)) return no('This track is being taken up');
      const ordered = allJobs(state).reduce((sum, j) => (j.type === type && j.track === id && (j.type !== 'feed' || asked.type !== 'feed' || j.good === asked.good) ? sum + j.amount : sum), 0);
      if (asked.type === 'recall') return mitesOn(track) - ordered < amount ? no('There are not so many mites on it') : addJob(state, { type: 'recall', track: id, amount });
      if (asked.type === 'equip') {
        if (mitesOn(track) - panniersOn(track) - ordered < amount) return no(mitesOn(track) === 0 ? 'There is no mite on it' : 'All of its mites have one');
        const problem = payable(state, { pannier: amount });
        return problem ? no(problem) : addJob(state, { type: 'equip', track: id, amount });
      }
      if (asked.type === 'feed' && (asked.good === 'paste' ? track.paste : track.food) + ordered + amount > LARDER) return no(`It holds ${LARDER} ${goodDef(asked.good).label} at most`);
      const problem = payable(state, asked.type === 'feed' ? { [asked.good]: amount } : { worker: amount });
      return problem ? no(problem) : addJob(state, asked.type === 'feed' ? { type: 'feed', track: id, good: asked.good, amount } : { type: 'assign', track: id, amount });
    }
    case 'reverse': {
      const track = trackOf(state, asked.track);
      if (!track) return no('There is no such track');
      if (allJobs(state).some((j) => j.type === 'reroute' && j.line === track.id)) return no('Rocky still has work on this track');
      if (teamAt(state, track).length > 1) return no('A track with branches cannot be turned');
      if (isForking(state, track)) return no('Rocky still has work on this track');
      const [source, goal] = [buildingOf(state, track.from.building), buildingOf(state, track.to.building)];
      if (!canFlow(state, goal?.hex ?? null, source?.hex ?? null, 'track')) return no('Mites would find nothing to carry that way');
      const [start, end] = endsOf(state, track);
      const way = { hexes: [...track.hexes].reverse(), under: track.under };
      if (!isLine(goal ? tilesOf(goal).at(-1)! : end, way.hexes, source?.hex ?? start, way.under)) return no('It ends where goods only go in, or only come out');
      const { state: next, loads } = relaid(state, track.id, way, [track.to.building, track.from.building], true);
      return loads.length > 0 && !source ? no('Its mites still carry something') : yes(source ? loads.reduce((s, m) => withStock(s, source.id, m.good!, m.load), next) : next);
    }
    case 'lift': {
      const track = trackOf(state, asked.track);
      if (!track) return no('There is no such track');
      const isMoving = allJobs(state).some((j) => j.type === 'reroute' && teamAt(state, track).some((t) => t.id === j.line));
      if (isMoving || isForking(state, track) || allJobs(state).some((j) => 'track' in j && j.track === track.id)) return no('Rocky still has work on this track');
      return addJob(state, { type: 'lift', track: track.id });
    }
    case 'drain':
      if (!aqueductOf(state, asked.aqueduct)) return no('There is no such line');
      if (allJobs(state).some((j) => j.type === 'reroute' && j.line === asked.aqueduct)) return no('Rocky still has work on it');
      if (allJobs(state).some((j) => j.type === 'drain' && j.aqueduct === asked.aqueduct)) return no('It is being taken up already');
      return addJob(state, { type: 'drain', aqueduct: asked.aqueduct });
    case 'reroute': {
      const { line: id, hexes, under } = asked;
      const found = without(state, id);
      if (!found) return no('There is no such line');
      const { ends, lead, rest, line, kind } = found;
      const [first, last] = buildingsOf(line);
      const { isTurned } = asked;
      const isNew = asked.from !== undefined && asked.to !== undefined;
      const next: Ends = isNew ? { from: asked.from, to: asked.to, ...(asked.loose ? { loose: asked.loose } : {}) } : { from: ends[0], to: ends[1], ...looseOf(first === NOWHERE, last === NOWHERE) };
      const track = trackOf(state, id);
      if (allJobs(state).some((j) => (j.type === 'reroute' && j.line === id) || (j.type === 'drain' && j.aqueduct === id)) || (track && (isBusy(state, teamAt(state, track)) || isForking(state, track)))) return no('Rocky still has work on it');
      const isBranch = !!track?.trunk;
      if (isTurned && (isBranch || (track && branchesOf(state.tracks, track).length > 0))) return no('A track with branches cannot be turned');
      const wrong = isNew && endsProblem(state, kind, isBranch ? { from: buildingOf(state, first)?.hex ?? lead.start, to: next.to, ...looseOf(first === NOWHERE, isLooseAt(next, 'to')) } : next);
      if (wrong) return no(wrong);
      if (!keepsBranches(state, id, { hexes, under })) return no('Its branches have to keep their forks');
      if (hexes.length < (!isBranch && next.loose === 'both' ? 2 : 1)) return no('That is too short. You can take it up instead');
      if (!isLineFrom(isBranch ? lead : { ...lead, start: next.from }, { hexes, under }, next.to) || !under.every((h) => has(hexes, h)) || !hexes.every((h) => (has(under, h) ? canDig : isFreeForTrack)(rest, state)(h))) return no(`There is no way for ${LINES[kind].a} here`);
      const isSame = [next.from, next.to].every((end, i) => isLooseAt(next, i === 0 ? 'from' : 'to') ? buildingsOf(line)[i] === NOWHERE : equals(end, ends[i]!) && buildingsOf(line)[i] !== NOWHERE);
      if ((isBranch || isSame) && (!isBranch || !isNew || isLooseAt(next, 'to') === (last === NOWHERE)) && !isTurned && hexes.length === line.hexes.length && newTiles(line, asked).length === 0) return no('It lies like this already');
      const pays = rerouteCost(state, id, asked);
      const problem = payable(state, pays);
      return problem ? no(problem) : addJob(state, { type: 'reroute', line: id, hexes, under, ...next, goods: pays, ...(isTurned ? { isTurned } : {}) });
    }
    case 'plan': return planned(state, asked.order);
    case 'unplan': return yes({ ...state, plan: state.plan.filter((g) => !asked.ghosts.includes(g.id)) });
    case 'realize': {
      const ghosts = state.plan.filter((g) => asked.ghosts.includes(g.id)).map((g) => g.id);
      if (ghosts.length === 0) return no('Nothing is planned here');
      // With orders before it Rocky may have more in the pack by then.
      const first = state.jobs.length === 0 ? nextPart(state, ghosts) : undefined;
      return first && !first.ok ? first : addJob(state, { type: 'realize', ghosts });
    }
    case 'cancel': {
      const at = state.jobs.findIndex((j) => j.id === asked.job);
      const job = state.jobs[at];
      if (!job?.ghost) return yes(withJobs(state, state.jobs.filter((j) => j !== job)));
      // It is a plan again, and Rocky leaves the rest of it too.
      return yes(withJobs(unrealized(state, job.ghost), state.jobs.filter((j, i) => i !== at && !(i === at + 1 && j.type === 'realize'))));
    }
    case 'collect': {
      if (!heapAt(state, asked.hex)) return no('Nothing lies here');
      if (allJobs(state).some((j) => j.type === 'collect' && equals(j.hex, asked.hex))) return no('Rocky has this order already');
      return addJob(state, { type: 'collect', hex: asked.hex });
    }
    case 'discard':
      return yes({ ...state, rocky: { ...state.rocky, pack: { ...plus(state.rocky.pack, { [asked.good]: -(state.rocky.pack[asked.good] ?? 0) }) } } });
  }
}

/** Goods for the old recipe lie ready to be taken then, and those of a round that has begun come back. */
const withRecipe = (machine: Building, recipe: string): Building =>
  ({ ...machine, recipe, workedMs: 0, stock: machine.workedMs > 0 ? plus(machine.stock, spentIn(machine)) : machine.stock });

const withBuilding = (state: State, building: Building): State =>
  ({ ...state, buildings: state.buildings.map((b) => (b.id === building.id ? building : b)) });

const withTrack = (state: State, track: Track): State =>
  ({ ...state, tracks: state.tracks.map((t) => (t.id === track.id ? track : t)) });

/** Work that Rocky no longer does starts over. */
const withJobs = (state: State, jobs: readonly Job[]): State =>
  ({ ...state, jobs, rocky: jobs[0]?.id === state.jobs[0]?.id ? state.rocky : { ...state.rocky, workMs: 0 } });

const tell = (state: State, text: string): State => ({ ...state, notice: { tick: state.tick, text } });
const finish = (state: State): State => withJobs(state, state.jobs.slice(1));
function fail(state: State, text: string): State {
  const [job, next] = state.jobs;
  // Part of a plan is planned again, and Rocky does not try the same once more.
  const rest = job?.ghost ? unrealized(next?.type === 'realize' ? withJobs(state, [job, ...state.jobs.slice(2)]) : state, job.ghost) : state;
  return tell(finish(rest), state.other ? `Rocky ${state.rocky.id}: ${text}` : text);
}
const withPack = (state: State, pack: Goods): State => ({ ...state, rocky: { ...state.rocky, pack } });

const withStock = (state: State, id: number, good: GoodId, count: number): State => {
  const building = buildingOf(state, id)!;
  return withBuilding(state, { ...building, stock: plus(building.stock, { [good]: count }) });
};
const isSameWay = (a: readonly Axial[], b: readonly Axial[]): boolean => a.every((h, i) => equals(h, b[i]!));

/**
 * A line with another way, other buildings at its ends, or the other direction. Mites stay on it. What they carry for a building
 * that takes none of it comes back in `loads`: into the building where they load, if there is one.
 */
function relaid(before: State, id: number, { hexes, under }: Way, [from, to]: readonly [number, number], isTurned = false): { readonly state: State; readonly loads: readonly TrackMite[] } {
  const old = trackOf(before, id);
  if (!old) return { state: { ...before, aqueducts: before.aqueducts.map((a) => (a.id === id ? { ...a, hexes, under, from, to } : a)) }, loads: [] };
  const turned = isTurned ? turnTrack(old) : { track: old, loads: [] };
  const was = before.tracks.map((t) => (t.id === id ? turned.track : t));
  const team = teamOf(was, rootOf(was, turned.track)).map((t) => t.id);
  const moved = was.map((t): Track => {
    const track = team.includes(t.id) ? { ...t, from: { ...t.from, building: from } } : t;
    return t.id === id ? { ...track, hexes, under, to: { ...t.to, building: to } } : track;
  });
  const loads = [...turned.loads];
  const tracks = moved.map((t, i) => {
    if (!team.includes(t.id)) return t;
    const [a, b] = [fullWay(was, was[i]!)!.hexes, fullWay(moved, t)!.hexes];
    const [wide, now] = [a.length * TILE, b.length * TILE];
    const most = Math.min(a.length, b.length);
    const walk = (mites: readonly TrackMite[], place: (at: number) => number) => (hexes === old.hexes && a.length === b.length ? mites : mites.map((m) => ({ ...m, at: Math.max(0, Math.min(now, place(m.at))) })));
    // Where the line goes on from one of its ends, they stay where they are. Otherwise they keep their share of the way.
    const isOn = isSameWay(a.slice(0, most), b.slice(0, most));
    const isBefore = !isOn && isSameWay(a.slice(-most), b.slice(-most));
    const share = (at: number) => Math.floor((at * b.length) / a.length);
    let out = walk(t.out, isOn ? (at) => at : isBefore ? (at) => at + now - wide : share);
    let back = walk(t.back, isOn ? (at) => at + now - wide : isBefore ? (at) => at : share);
    const [first, last] = [buildingOf(before, from), buildingOf(before, t.to.building)];
    const takes = last && (first ? cargoBetween(before, first.hex, last.hex) : goodsAt(before, last.hex, 'track', 'takes'));
    const lost = takes ? out.filter((m) => m.good && !takes.includes(m.good)) : [];
    if (lost.length > 0) {
      loads.push(...lost);
      out = out.filter((m) => !lost.includes(m));
      back = [...back, ...lost.map((m) => ({ ...m, at: now - m.at, good: null, load: 0 }))].sort((x, y) => y.at - x.at);
    }
    return { ...t, out, back };
  });
  return { state: { ...before, tracks }, loads };
}
/** The same, with what comes back put into the building where mites load. Undefined if there is none, but something comes back. */
function joined(state: State, id: number, way: Way, ids: readonly [number, number], isTurned = false): State | undefined {
  const { state: next, loads } = relaid(state, id, way, ids, isTurned);
  const [source] = ids;
  return source === NOWHERE && loads.length > 0 ? undefined : loads.reduce((s, m) => withStock(s, source, m.good!, m.load), next);
}

/** A building was turned: lines that no longer fit it get a loose end (D93). Undefined if one without a tile of its own would hang in the air. */
function detached(before: State, id: number): State | undefined {
  let state = before;
  for (const { id: line } of [...tracksOf(before, id), ...aqueductsOf(before, id)]) {
    for (const end of [0, 1] as const) {
      const now = lineOf(state, line)!;
      const ids = [...buildingsOf(now)] as [number, number];
      if (ids[end] !== id || ('trunk' in now && end === 0)) continue;
      const team = 'out' in now && end === 0 ? teamAt(state, now) : [now];
      const fits = team.every((t) => {
        const way = 'out' in t ? fullWay(state.tracks, t)! : t;
        const [start, stop] = endsOf(state, t);
        return isLine(start, way.hexes, stop, way.under);
      });
      if (fits) continue;
      if (now.hexes.length === 0) return undefined;
      ids[end] = NOWHERE;
      state = relaid(state, line, now, ids).state;
    }
  }
  return state;
}

/** A building stands where it did not: loose ends that touch it are joined to it, if something can go that way (D93). */
function attached(before: State, id: number): State {
  let state = before;
  const building = buildingOf(state, id)!;
  for (const { id: line } of [...state.tracks, ...state.aqueducts]) {
    for (const atStart of [false, true]) {
      const now = lineOf(state, line)!;
      const end = looseEndsOf(now).find((e) => e.atStart === atStart);
      if (!end || isLineBusy(state, line) || !tilesOf(building).some((h) => distance(h, end.hex) === 1)) continue;
      const kind: LineKind = 'out' in now ? 'track' : now.kind ?? 'aqueduct';
      if (!isLineEnd(state, building.hex, kind)) continue;
      const own = atStart ? [...now.hexes].reverse() : now.hexes;
      const { way, isTurned, ...ends } = lineThrough(state, kind, [...own, building.hex], { line, atStart });
      if (!way || way.hexes.length !== own.length || !way.hexes.every((h) => has(own, h)) || ('out' in now && !keepsBranches(state, line, way))) continue;
      if (endsProblem(state, kind, 'trunk' in now ? { from: buildingOf(state, now.from.building)?.hex ?? ends.from, to: ends.to, ...looseOf(now.from.building === NOWHERE, false) } : ends)) continue;
      const ids = [...buildingsOf(now)] as [number, number];
      ids[atStart ? 0 : 1] = id;
      state = joined(state, line, way, isTurned ? [ids[1], ids[0]] : ids, isTurned) ?? state;
    }
  }
  return state;
}
const isLineBusy = (state: State, id: number): boolean =>
  allJobs(state).some((j) => (j.type === 'reroute' && j.line === id) || (j.type === 'lift' && j.track === id) || (j.type === 'drain' && j.aqueduct === id));
/** The loose ends that a building would be joined to if it stood here. */
export function wouldJoin(state: State, kind: BuildingKind, hex: Axial, facing = 0): readonly Axial[] {
  const id = state.nextId;
  const building: Building = { id, kind, hex, ...(buildingDef(kind).isLong ? { facing } : {}), stock: {}, recipe: null, workedMs: 0, heat: 0 };
  const lines = [...state.tracks, ...state.aqueducts].filter((l) => looseEndsOf(l).some((e) => tilesOf(building).some((h) => distance(h, e.hex) === 1)));
  if (lines.length === 0) return [];
  const after = attached({ ...state, nextId: id + 1, buildings: [...state.buildings, building] }, id);
  return lines.flatMap((l) => looseEndsOf(l).filter((e) => !looseEndsOf(lineOf(after, l.id)!).some((n) => equals(n.hex, e.hex))).map((e) => e.hex));
}

/** Where Rocky stands to work at a tile: on it, or beside it if nobody can walk there. Until then it is the tile itself. */
function standAt(state: State, hex: Axial): Axial {
  const land = landOf(state.seed);
  if (canWalk(land, hex)) return hex;
  return distance(state.rocky.hex, hex) === 1 ? state.rocky.hex : hex;
}

/** Where a job is done. Undefined if what it needs is not there. */
const siteOf = (state: State, job: Job): Axial | undefined =>
  // A branch may reach its building without a tile of its own.
  job.type === 'deliver' ? nearest(state, (b) => b.kind === 'lab')?.hex
    : job.type === 'revive' ? state.shell!
    : isLineJob(job) ? job.hexes[job.done] ?? job.from
    : job.type === 'reroute' ? (newTiles(without(state, job.line)!.line, job)[job.done] ?? job.hexes[0])
    : job.type === 'drain' ? aqueductOf(state, job.aqueduct)!.hexes[0]
    : job.type === 'lift' && trackOf(state, job.track)!.trunk ? trackOf(state, job.track)!.trunk!.hex
    : 'track' in job ? buildingOf(state, trackOf(state, job.track)!.from.building)?.hex ?? rootOf(state.tracks, trackOf(state, job.track)!).hexes[0]!
    : 'hex' in job ? standAt(state, job.hex) : 'building' in job ? standAt(state, buildingOf(state, job.building)!.hex) : state.rocky.hex;

/** Begins one step nearer. */
function head(state: State, to: Axial, dt: number): State {
  if (!isInReach(state, to)) return fail(state, 'There is no signal there any more, so Rocky left that out');
  const next = stepToward(landOf(state.seed), signalOf(state), state.rocky.hex, to);
  return next ? { ...state, rocky: { ...state.rocky, next, stepMs: dt, workMs: 0 } } : fail(state, 'Rocky cannot get there');
}

/** Spends time on the present work. Undefined until it is done. */
function work(state: State, dt: number, ms: number): State | undefined {
  const workMs = state.rocky.workMs + dt;
  return workMs < ms ? undefined : { ...state, rocky: { ...state.rocky, workMs: 0 } };
}
const working = (state: State, dt: number): State => ({ ...state, rocky: { ...state.rocky, workMs: state.rocky.workMs + dt } });

const nearest = (state: State, where: (b: Building) => boolean): Building | undefined => {
  const far = (b: Building) => distance(state.rocky.hex, b.hex);
  return state.buildings.filter((b) => where(b) && isInReach(state, b.hex)).sort((a, b) => far(a) - far(b) || a.id - b.id)[0];
};

/** Brings what the work still needs into the pack. Undefined once all of it is there. */
function fetch(state: State, job: Job, dt: number): State | undefined {
  const { pack, hex } = state.rocky;
  const needs = needsOf(job);
  const missing = goodsIn(lacks(pack, needs));
  if (missing.length === 0) return undefined;
  const from = nearest(state, (b) => missing.some(([id]) => readyIn(b)[id]));
  if (!from) return fail(state, `There is not enough ${goodDef(missing[0]![0]).label} any more, so Rocky left that out`);
  const ready = readyIn(from);
  const [good, wanted] = missing.find(([id]) => ready[id])!;
  const room = packRoom(pack, good);
  if (room === 0) {
    // Something that this work does not need goes into a Stockpile first.
    const spare = goodsIn(pack).filter(([id]) => !needs[id]).map(([id]) => id);
    const pile = nearest(state, (b) => spare.some((id) => stockpileRoom(b, id) > 0));
    if (!pile) return fail(state, `Rocky’s pack is full, so there is no room for ${goodDef(good).label}`);
    return equals(hex, pile.hex) ? work(state, dt, HANDLE_MS) ? stow(state, pile, spare.find((id) => stockpileRoom(pile, id) > 0)!) : working(state, dt) : head(state, pile.hex, dt);
  }
  if (!equals(hex, from.hex)) return head(state, from.hex, dt);
  return work(state, dt, HANDLE_MS) ? take(state, from, good, Math.min(wanted, room)) : working(state, dt);
}

function take(state: State, from: Building, good: GoodId, most: number): State {
  const n = Math.min(most, from.stock[good] ?? 0);
  return withPack(withBuilding({ ...state, rocky: { ...state.rocky, workMs: 0 } }, { ...from, stock: plus(from.stock, { [good]: -n }) }), plus(state.rocky.pack, { [good]: n }));
}

const stow = (state: State, pile: Building, good: GoodId): State =>
  take(state, pile, good, -Math.min(state.rocky.pack[good] ?? 0, stockpileRoom(pile, good)));

/** How long one piece of the work of a job takes. */
export function jobMs(job: Job): number {
  switch (job.type) {
    case 'walk': return 0;
    case 'gather': return GATHER_MS;
    case 'craft': return recipeDef(job.recipe)!.ms;
    case 'build': return buildingDef(job.kind).buildMs;
    case 'remove':
    case 'lift':
    case 'drain': return REMOVE_MS;
    case 'revive': return REVIVE_MS;
    case 'deepen': return DEEP_MS;
    case 'track':
    case 'aqueduct':
    case 'conduit':
    case 'reroute': return TRACK_MS;
    default: return HANDLE_MS;
  }
}

const served = <T extends Larder>(larder: T, good: FoodId, n: number): T => (good === 'paste' ? { ...larder, paste: larder.paste + n } : { ...larder, food: larder.food + n });

/** How many rounds a machine can make of what is in it now, and has room for. */
function roundsIn(state: State, machine: Building): number {
  const recipe = recipeDef(machine.recipe!)!;
  const { gives, isFuelled, isOnce } = recipe;
  const needs = needsAt(state, machine, recipe);
  const { stock, heat } = machine;
  const fuel = isFuelled && !isSteamed(state, machine) ? heat + (stock.peat ?? 0) * FUEL_ROUNDS : Infinity;
  const isEmptied = joinsOf(state, machine).some(({ pile, way, good }) => way === 'out' && good && stockpileRoom(pile, good) > 0);
  const room = isEmptied ? Infinity : Math.min(...goodsIn(gives).map(([id, n]) => Math.floor(((isOnce ? n : MACHINE_ROOM) - (stock[id] ?? 0)) / n)));
  return Math.max(0, Math.min(MACHINE_ROUNDS, fuel, room, ...goodsIn(needs).map(([id, n]) => Math.floor((stock[id] ?? 0) / n))));
}

/** Rocky has filled a machine. If no mite works there, Rocky stays and does it at once (Marcin, D84), unless that is ordered anyway. */
function startWork(state: State, id: number): State {
  const machine = buildingOf(state, id)!;
  if (!machine.crew || machine.crew.mites > 0 || !machine.recipe || allJobs(state).some((j) => j.type === 'work' && j.building === id)) return state;
  const count = roundsIn(state, machine);
  if (count === 0) return state;
  const job: Job = { id: state.nextId, done: 0, type: 'work', building: id, recipe: machine.recipe, count, goods: {} };
  return withJobs({ ...state, nextId: state.nextId + 1 }, [job, ...state.jobs]);
}

/** Lays goods on the ground, with what lies there already. */
const drop = (state: State, hex: Axial, goods: Goods): State =>
  (goodsIn(goods).length === 0 ? state : { ...state, heaps: [...state.heaps.filter((h) => !equals(h.hex, hex)), { hex, goods: plus(heapAt(state, hex)?.goods ?? {}, goods) }] });

/** A pack with some mites in it, and all that they wear and carry. */
const withMites = (pack: Goods, mites: readonly TrackMite[]): Goods =>
  mites.reduce((sum, m) => (m.good ? plus(sum, { [m.good]: m.load }) : sum), plus(pack, { worker: mites.length, pannier: mites.filter((m) => m.pannier).length }));

/** One piece of the work is done. */
function complete(state: State, job: Job): State {
  const { pack } = state.rocky;
  const again = (next: State, count: number): State => {
    const done = job.done + 1;
    return done >= count ? finish(next) : { ...next, jobs: [{ ...job, done }, ...next.jobs.slice(1)] };
  };
  switch (job.type) {
    case 'walk': return finish(state);
    case 'gather': {
      const filled = plus(pack, { [job.good]: 1 });
      return fitsPack(filled) ? again(withPack(state, filled), job.count) : fail(state, 'Rocky’s pack is full');
    }
    case 'craft': {
      const { needs, gives } = recipeDef(job.recipe)!;
      const made = withPack(state, plus(plus(pack, needs, -1), gives));
      return craftable(made.rocky.pack, job.recipe) > 0 ? again(made, Infinity) : finish(made);
    }
    case 'build': {
      const { cost } = buildingDef(job.kind);
      // With a choice to make, it waits for the player (Marcin, D79).
      const choices = choicesAt(state, job.kind, job.hex);
      const building: Building = { id: state.nextId, kind: job.kind, hex: job.hex, stock: {}, recipe: choices.length === 1 ? choices[0]!.id : null, workedMs: 0, heat: 0,
        ...(buildingDef(job.kind).isLong ? { facing: job.facing ?? 0 } : {}), ...(buildingDef(job.kind).places ? { crew: { mites: 0, ...EMPTY_LARDER } } : {}) };
      return finish(withPack(attached({ ...state, nextId: state.nextId + 1, buildings: [...state.buildings, building] }, building.id), plus(pack, cost, -1)));
    }
    case 'fill': {
      const machine = buildingOf(state, job.building)!;
      return startWork(finish(withPack(withBuilding(state, { ...machine, stock: plus(machine.stock, job.goods) }), plus(pack, job.goods, -1))), machine.id);
    }
    case 'work': {
      const machine = buildingOf(state, job.building)!;
      return { ...withPack(withBuilding(state, { ...machine, stock: plus(machine.stock, job.goods) }), plus(pack, job.goods, -1)), jobs: [{ ...job, goods: {}, beside: {} }, ...state.jobs.slice(1)] };
    }
    case 'staff':
    case 'serve': {
      const machine = buildingOf(state, job.building)!;
      const crew = job.type === 'serve' ? served(machine.crew!, job.good, job.amount) : { ...machine.crew!, mites: machine.crew!.mites + job.amount };
      return finish(withPack(withBuilding(state, { ...machine, crew }), plus(pack, needsOf(job), -1)));
    }
    case 'dismiss': {
      const machine = buildingOf(state, job.building)!;
      const filled = plus(pack, { worker: job.amount });
      return fitsPack(filled) ? finish(withPack(withBuilding(state, { ...machine, crew: { ...machine.crew!, mites: machine.crew!.mites - job.amount } }), filled)) : fail(state, 'Rocky’s pack is full');
    }
    case 'deliver': {
      const { paid, ms } = studyOf(state, job.discovery);
      return finish(withPack({ ...state, studies: { ...state.studies, [job.discovery]: { paid: plus(paid, job.goods), ms } } }, plus(pack, job.goods, -1)));
    }
    case 'revive': {
      // A Vat that made the solvent goes back to what else it makes.
      const buildings = state.buildings.map((b) => (b.recipe && recipeDef(b.recipe)!.isOnce ? withRecipe(b, recipesAt(state.seed, b.kind, b.hex).find((r) => !r.isOnce)!.id) : b));
      const freed: State = { ...withPack(state, plus(pack, needsOf(job), -1)), buildings, shell: null, other: { rocky: newRocky(2, state.shell!), jobs: [] } };
      return tell(withBadge(finish(freed), 'freed'), 'The second Rocky is free! Press Q to give it orders');
    }
    case 'stow': return finish(stow(state, buildingOf(state, job.building)!, job.good));
    case 'take': {
      const from = buildingOf(state, job.building)!;
      const room = packRoom(pack, job.good);
      return room === 0 ? fail(state, 'Rocky’s pack is full') : finish(take(state, from, job.good, room));
    }
    case 'remove': {
      const building = buildingOf(state, job.building)!;
      const { id, stock, workedMs, crew } = building;
      const inside = withoutFluids(workedMs > 0 ? plus(stock, spentIn(building)) : stock);
      // Nothing of its price comes back, and what was inside drops on the ground (Marcin, D94).
      // Lines stay with a loose end (D93), but a branch without a tile of its own goes too.
      const short = state.tracks.filter((t) => t.to.building === id && t.hexes.length === 0);
      const dropped = [
        inside, crew ? { worker: crew.mites, peat: crew.food, paste: crew.paste } : {},
        ...short.flatMap((t) => t.out).map((m) => (m.good ? { [m.good]: m.load } : {})),
      ].reduce<Goods>((sum, goods) => plus(sum, goods), {});
      const tracks = short.reduce<readonly Track[]>((all, t) => liftTrack(all, t.id).tracks, state.tracks).map((t) => ({ ...t, ...(t.from.building === id ? { from: { ...t.from, building: NOWHERE } } : {}), ...(t.to.building === id ? { to: { ...t.to, building: NOWHERE } } : {}) }));
      const aqueducts = state.aqueducts.map((a) => ({ ...a, from: a.from === id ? NOWHERE : a.from, to: a.to === id ? NOWHERE : a.to }));
      return finish({ ...drop(state, building.hex, dropped), tracks, aqueducts, buildings: state.buildings.filter((b) => b.id !== id) });
    }
    case 'collect': {
      // The other Rocky may have been quicker.
      const heap = heapAt(state, job.hex);
      if (!heap) return finish(state);
      const fits = upToRoom(pack, heap.goods);
      if (goodsIn(fits).length === 0) return fail(state, 'Rocky’s pack is full');
      const goods = plus(heap.goods, fits, -1);
      return finish(withPack({ ...state, heaps: state.heaps.flatMap((h) => (h !== heap ? [h] : goodsIn(goods).length > 0 ? [{ ...h, goods }] : [])) }, plus(pack, fits)));
    }
    case 'deepen': return finish(withPack(withBuilding(state, { ...buildingOf(state, job.building)!, isDeep: true }), plus(pack, DEEP_COST, -1)));
    case 'aqueduct':
    case 'conduit':
    case 'track': {
      if (job.done + 1 < job.hexes.length) return again(state, job.hexes.length);
      const trunk = job.isBranch && trackAt(state, job.from);
      const [from, to] = [trunk ? buildingOf(state, trunk.from.building) : buildingAt(state, job.from), buildingAt(state, job.to)];
      // The other Rocky may still have to build it.
      if (state.other?.jobs.some((j) => j.type === 'build' && (covers(j, job.from) || covers(j, job.to)))) return state;
      const isOpen = { from: isLooseAt(job, 'from') || (trunk && trunk.from.building === NOWHERE), to: isLooseAt(job, 'to') };
      if ((job.isBranch && !trunk) || (!from && !isOpen.from) || (!to && !isOpen.to)) return fail(state, `A building is missing, so Rocky left its ${job.type} out`);
      const [first, last] = [isOpen.from ? NOWHERE : from!.id, isOpen.to ? NOWHERE : to!.id];
      const paid = withPack({ ...state, nextId: state.nextId + 1 }, plus(pack, needsOf(job), -1));
      if (job.type !== 'track') return finish({ ...paid, aqueducts: [...state.aqueducts, { ...(job.type === 'conduit' ? { kind: 'conduit' } : {}), id: state.nextId, hexes: job.hexes, under: job.under, from: first, to: last }] });
      const end = (building: number) => ({ building, waitMs: 0, served: 0 });
      const track: Track = { id: state.nextId, hexes: job.hexes, under: job.under, from: end(first), to: end(last), out: [], back: [], food: 0, paste: 0, fedMs: 0, isOnPaste: false, ...(trunk ? { trunk: { track: trunk.id, hex: job.from } } : {}) };
      return finish({ ...paid, tracks: [...state.tracks, track] });
    }
    case 'assign': return finish(withPack(withTrack(state, putMites(trackOf(state, job.track)!, job.amount)), plus(pack, needsOf(job), -1)));
    case 'feed': {
      const track = trackOf(state, job.track)!;
      return finish(withPack(withTrack(state, served(track, job.good, job.amount)), plus(pack, needsOf(job), -1)));
    }
    case 'equip': {
      let left = job.amount;
      // Some of its mites may have been taken off in the meantime.
      const dressed = teamAt(state, trackOf(state, job.track)!).map((track) => {
        const more = putPanniers(track, left);
        left -= panniersOn(more) - panniersOn(track);
        return more;
      });
      return finish(withPack(dressed.reduce(withTrack, state), plus(pack, { pannier: job.amount - left }, -1)));
    }
    case 'recall': {
      const { team, taken } = takeMites(teamAt(state, trackOf(state, job.track)!), job.amount);
      const filled = withMites(pack, taken);
      return fitsPack(filled) ? finish(withPack(team.reduce(withTrack, state), filled)) : fail(state, 'Rocky’s pack is full');
    }
    case 'lift': {
      const track = trackOf(state, job.track)!;
      const { tracks, gone, loads, mites, isLast } = liftTrack(state.tracks, track.id);
      // Its price is lost, and what lived on it drops on its first tile (Marcin, D94). Mites of a branch walk back to the others.
      const dropped = isLast ? plus(withMites({}, mites), { peat: track.food, paste: track.paste }) : loads.reduce<Goods>((sum, m) => plus(sum, { [m.good!]: m.load }), {});
      return finish(drop({ ...state, tracks }, gone.hexes[0] ?? track.trunk!.hex, dropped));
    }
    case 'reroute': {
      const { line } = without(state, job.line)!;
      const tiles = newTiles(line, job).length;
      if (job.done + 1 < tiles) return again(state, tiles);
      const trunk = 'trunk' in line;
      const ends = (['from', 'to'] as const).map((end, i) => (trunk && i === 0 ? buildingsOf(line)[0] : isLooseAt(job, end) ? NOWHERE : buildingAt(state, job[end])?.id)) as [number | undefined, number | undefined];
      if (ends.includes(undefined)) {
        return state.other?.jobs.some((j) => j.type === 'build' && (covers(j, job.from) || covers(j, job.to))) ? state : fail(state, 'A building is missing, so Rocky left the line as it was');
      }
      const next = joined(state, line.id, job, ends as [number, number], job.isTurned);
      return next ? finish(withPack(next, plus(pack, job.goods, -1))) : fail(state, 'Its mites still carry something, so Rocky left the line as it was');
    }
    case 'realize': return state;
    case 'drain': {
      return finish({ ...state, aqueducts: state.aqueducts.filter((a) => a.id !== job.aqueduct) });
    }
  }
}

function runRocky(state: State, dt: number): State {
  const { rocky } = state;
  if (rocky.next) {
    const stepMs = rocky.stepMs + dt;
    if (stepMs < stepTime(signalOf(state), rocky.next)) return { ...state, rocky: { ...rocky, stepMs } };
    return { ...state, rocky: { ...rocky, hex: rocky.next, next: null, stepMs: 0 } };
  }
  const job = state.jobs[0];
  if (!job) return state;
  if (job.type === 'deliver') {
    // Mites, or the other Rocky, may have brought some of it in the meantime.
    const goods = upTo(job.goods, unpaid(state, job.discovery));
    if (goodsIn(goods).length === 0) return finish(state);
    if (goodsIn(lacks(goods, job.goods)).length > 0) return { ...state, jobs: [{ ...job, goods }, ...state.jobs.slice(1)] };
  }
  if (job.type === 'craft' && craftable(rocky.pack, job.recipe) === 0) {
    const missing = goodsIn(lacks(rocky.pack, recipeDef(job.recipe)!.needs))[0];
    return job.done > 0 ? finish(state) : fail(state, missing ? `There is not enough ${goodDef(missing[0]).label} in the pack, so Rocky left that out` : 'Rocky’s pack is full');
  }
  if (job.type === 'realize') {
    if (!state.plan.some((g) => job.ghosts.includes(g.id))) return finish(state);
    const part = nextPart(state, job.ghosts);
    return part.ok ? part.state : fail(state, `${part.reason}. The rest stays planned`);
  }
  const site = siteOf(state, job);
  if (!site && state.other?.jobs.some((j) => j.type === 'build' && j.kind === 'lab')) return state;
  if (!site) return fail(state, 'There is no Research Lab, so Rocky left the research out');
  const fetching = fetch(state, job, dt);
  if (fetching) return fetching;
  if (!equals(rocky.hex, site)) return head(state, site, dt);
  if (job.type === 'work' && goodsIn(job.goods).length === 0) {
    const machine = buildingOf(state, job.building)!;
    // The machine does the rest. What lies beside it is handed over at once.
    const begun = job.beside ? { ...state, jobs: [{ ...job, beside: {} }, ...state.jobs.slice(1)] } : state;
    return machine.recipe === job.recipe ? begun : withBuilding(begun, withRecipe(machine, job.recipe));
  }
  const helped = isHelped(state);
  const done = work(state, helped ? 2 * dt : dt, jobMs(job));
  if (!done) return working(state, helped ? 2 * dt : dt);
  return helped && job.type === 'build' ? withBadge(complete(done, job), 'pair') : complete(done, job);
}

const TOGETHER: readonly Job['type'][] = ['build', 'remove', 'track', 'aqueduct', 'conduit', 'reroute', 'lift', 'drain'];
/** Whether the other Rocky helps with the present work: it builds too while it has no orders and stands close by (D81). */
export function isHelped(state: State): boolean {
  const { rocky, jobs: [job], other } = state;
  if (!other || !job || other.jobs.length > 0 || other.rocky.next || rocky.next || !TOGETHER.includes(job.type)) return false;
  const site = siteOf(state, job);
  return site !== undefined && equals(rocky.hex, site) && distance(other.rocky.hex, site) <= HELP_RANGE;
}

/** Whether a Rocky is at a machine and works it. */
export const isByHand = (state: State, building: Building): boolean => worksAt(state, building) || (state.other !== null && worksAt(state.other, building));
const worksAt = ({ jobs, rocky }: Pick<State, 'jobs' | 'rocky'>, building: Building): boolean => {
  const [job] = jobs;
  return job?.type === 'work' && job.building === building.id && job.recipe === building.recipe && goodsIn(job.goods).length === 0 && !rocky.next && equals(rocky.hex, building.hex);
};

export type MachineStatus = 'needs-recipe' | 'working' | 'needs-worker' | 'needs-goods' | 'full';

/** What a machine waits for before its next round, fuel included. */
export function missingIn({ recipe: id, stock, heat }: Building): readonly GoodId[] {
  const recipe = id && recipeDef(id);
  if (!recipe) return [];
  const missing = goodsIn(lacks(stock, recipe.needs)).map(([good]) => good).filter((good) => good !== 'peat' || !recipe.burns || !stock.steam);
  return recipe.isFuelled && !stock.steam && heat === 0 && !stock.peat ? [...missing, 'peat'] : missing;
}

/** Whether what a machine makes has no more room in it. */
const isFull = ({ recipe, stock }: Building): boolean => {
  const { gives, isOnce } = recipeDef(recipe!)!;
  return goodsIn(gives).some(([id, n]) => (stock[id] ?? 0) + n > (isOnce ? n : MACHINE_ROOM));
};

/** What a machine does now, or null for a building that is none. `byHand`: Rocky works it. */
export function statusOf(building: Building, byHand = false): MachineStatus | null {
  const recipe = building.recipe && recipeDef(building.recipe);
  if (!recipe) return RECIPES.some((r) => r.madeIn === building.kind) ? 'needs-recipe' : null;
  if (building.crew?.mites === 0 && !byHand) return 'needs-worker';
  if (building.workedMs > 0) return 'working';
  if (missingIn(building).length > 0) return 'needs-goods';
  return isFull(building) ? 'full' : 'working';
}
/** The same, with Rocky in mind. */
export const statusNow = (state: State, building: Building): MachineStatus | null => statusOf(building, isByHand(state, building));

/** How fast a machine runs, in percent. Rocky, or a whole crew on paste, gives all of it. */
export const speedOf = ({ kind, crew }: Building, byHand = false): number =>
  (!crew || byHand ? 100 : Math.floor((percentOf(crew) * crew.mites) / buildingDef(kind).places!));

function runMachine(before: Building, dt: number, byHand: boolean): Building {
  if (statusOf(before, byHand) !== 'working') return before;
  let building = before;
  let worked = dt;
  if (building.crew && !byHand) {
    const { larder, percent } = eat(building.crew, building.crew.mites, dt);
    building = { ...building, crew: { ...building.crew, ...larder } };
    worked = Math.floor((dt * percent * building.crew!.mites) / (100 * buildingDef(building.kind).places!));
  }
  const { needs, gives, ms, isFuelled, burns } = recipeDef(building.recipe!)!;
  let { stock, heat } = building;
  if (building.workedMs === 0) {
    const { isOnSteam: _, ...cold } = building;
    building = cold;
    if (stock.steam && (burns || (isFuelled && heat === 0))) {
      // Steam takes the place of one Peat.
      stock = plus(stock, { steam: 1, ...(burns ? { peat: -needs.peat! } : {}) }, -1);
      if (isFuelled) heat = FUEL_ROUNDS;
      building = { ...building, isOnSteam: true };
    }
    stock = plus(stock, needs, -1);
    if (isFuelled && heat === 0) [stock, heat] = [plus(stock, { peat: 1 }, -1), FUEL_ROUNDS];
    if (isFuelled) heat--;
  }
  const workedMs = building.workedMs + worked;
  return workedMs < ms ? { ...building, stock, heat, workedMs } : { ...building, stock: plus(stock, gives), heat, workedMs: 0 };
}

/** A Stockpile that touches an end of a machine with a crew, or a Research Lab, and trades with it without a track (D79, D85). */
export interface Join {
  readonly pile: Building;
  /** The end of the machine that it trades with. */
  readonly end: Axial;
  /** Into the machine, or out of it. */
  readonly way: 'in' | 'out';
  /** What passes, or null if the two have nothing for each other now. */
  readonly good: GoodId | null;
  /** Whether it touches the other end as well. */
  readonly isBoth: boolean;
}

/** Everything that a machine can make where it stands. */
const madeBy = (state: State, { kind, hex }: Building): ReadonlySet<GoodId> => new Set(recipesAt(state.seed, kind, hex).flatMap((r) => goodsIn(r.gives).map(([good]) => good)));

/** Every Stockpile that touches a machine with places for a crew, or a Lab, which takes only. One that touches both ends supplies what the machine uses, and takes anything else. */
export function joinsOf(state: State, machine: Building): readonly Join[] {
  // All walls of a machine of one tile are its entry and its exit.
  const [entry, exit = entry] = tilesOf(machine);
  if (!entry || !exit || (!buildingDef(machine.kind).places && machine.kind !== 'lab')) return [];
  const takes = takesIn(state, machine);
  const now = machine.recipe ? goodsIn(recipeDef(machine.recipe)!.gives)[0]![0] : null;
  const makes = madeBy(state, machine);
  return state.buildings.flatMap((pile): Join[] => {
    if (pile.kind !== 'stockpile') return [];
    const [isIn, isOut] = [entry, exit].map((end) => neighbors(end).some((h) => equals(h, pile.hex))) as [boolean, boolean];
    if (!isIn && !isOut) return [];
    const held = goodsIn(pile.stock)[0]?.[0];
    const isBoth = isIn && isOut;
    if (isIn && held && held !== now && takes.includes(held)) return [{ pile, end: entry, way: 'in', good: held, isBoth }];
    // An empty one that a track fills waits for what the track brings.
    const good = held ? (makes.has(held) ? held : null) : state.tracks.some((t) => t.to.building === pile.id) ? null : now;
    return isOut && good ? [{ pile, end: exit, way: 'out', good, isBoth }] : [{ pile, end: isIn ? entry : exit, way: isIn ? 'in' : 'out', good: null, isBoth }];
  });
}

/**
 * The worker of a machine puts what it made into the Stockpiles at its exit: first where some of it lies, and last where supplies may come.
 * What an earlier recipe left goes back first to a Stockpile at the entry that holds it.
 */
function putOut(before: State, id: number): State {
  let state = before;
  const machine = () => buildingOf(state, id)!;
  const { recipe } = machine();
  if (!recipe) return state;
  const makes = madeBy(state, machine());
  const now = goodsIn(recipeDef(recipe)!.gives).map(([good]) => good);
  // What a later order of Rocky uses here stays in it.
  const kept = allJobs(state).flatMap((j) => (j.type === 'work' && j.building === id ? usesOf(recipeDef(j.recipe)!) : []));
  const ready = goodsIn(readyIn(machine())).map(([good]) => good).filter((good) => !kept.includes(good));
  for (const good of ready.sort((a, b) => Number(now.includes(b)) - Number(now.includes(a)))) {
    const rank = ({ pile, isBoth }: Join) => (pile.stock[good] ? 0 : isBoth ? 2 : 1);
    const joins = joinsOf(state, machine());
    const back = now.includes(good) ? [] : joins.filter(({ pile, way, isBoth }) => (way === 'in' || isBoth) && pile.stock[good]);
    const out = makes.has(good) ? joins.filter((j) => j.way === 'out' && j.good).sort((a, b) => rank(a) - rank(b)) : [];
    for (const { pile } of [...back, ...out]) {
      const count = Math.min(machine().stock[good] ?? 0, stockpileRoom(pile, good));
      if (count > 0) state = move(state, machine(), pile, good, count);
    }
  }
  return state;
}

/** A crew with nothing to eat takes one of what its machine makes, if that is food. */
function feedSelf(state: State, id: number): State {
  const machine = buildingOf(state, id)!;
  const { crew, stock } = machine;
  if (!crew?.mites || crew.food + crew.paste > 0) return state;
  const food = (['paste', 'peat'] as const).find((good) => readyIn(machine)[good]);
  return food ? withBuilding(state, { ...machine, stock: plus(stock, { [food]: 1 }, -1), crew: served(crew, food, 1) }) : state;
}

/** The worker of a machine takes what it needs from the Stockpiles at its entry, and then food for the crew. */
function supply(before: State, id: number): State {
  let state = before;
  for (const { pile, good } of joinsOf(state, buildingOf(state, id)!).filter((j) => j.way === 'in')) {
    const machine = buildingOf(state, id)!;
    const count = good ? Math.min(pile.stock[good] ?? 0, roomIn(state, machine, good)) : 0;
    if (!good || count <= 0) continue;
    state = move(state, pile, machine, good, count);
    if (good === 'clay' && machine.kind === 'kiln' && (state.tracks.some((t) => t.to.building === pile.id) || state.buildings.some((b) => b.kind === 'rig' && b.crew?.mites && joinsOf(state, b).some((j) => j.pile.id === pile.id && j.way === 'out' && j.good === 'clay')))) state = withBadge(state, 'clay');
  }
  return state;
}
const move = (state: State, from: Building, to: Building, good: GoodId, count: number): State =>
  withBuilding(withBuilding(state, { ...from, stock: plus(from.stock, { [good]: count }, -1) }), put(to, good, count));

/** Every machine runs for a while. A round that Rocky works counts for the order, which ends if no other can begin. */
function runMachines(start: State, dt: number): State {
  const manned = start.buildings.filter((b) => buildingDef(b.kind).places && (b.crew?.mites || isByHand(start, b))).map((b) => b.id);
  const state = manned.reduce((s, id) => supply(putOut(feedSelf(s, id), id), id), start);
  const buildings = state.buildings.map((b) => runMachine(b, dt, isByHand(state, b)));
  const next = manned.reduce<State>((s, id) => putOut(feedSelf(s, id), id), { ...state, buildings });
  return forEach(next, (s) => countRound(s, state.buildings, buildings));
}

/** What a round of a machine means for the Rocky that works it. */
function countRound(next: State, was: readonly Building[], buildings: readonly Building[]): State {
  const [job] = next.jobs;
  const at = was.findIndex((b) => worksAt(next, b));
  if (at < 0 || job?.type !== 'work') return next;
  const [before, after] = [was[at]!, buildings[at]!];
  const status = statusOf(before, true);
  if (status === 'full') return fail(next, `The ${buildingDef(before.kind).label} is full, so Rocky stopped`);
  // More steam is on its way.
  if (status === 'needs-goods' && missingIn({ ...before, stock: { ...before.stock, steam: 1 } }).length === 0 && isSteamed(next, before)) return next;
  if (status !== 'working') return fail(next, `The ${buildingDef(before.kind).label} has no ${missingIn(before).map((id) => goodDef(id).label).join(' and ')} left, so Rocky stopped`);
  if (after.workedMs > 0) return next;
  return job.done + 1 >= job.count ? finish(next) : { ...next, jobs: [{ ...job, done: job.done + 1 }, ...next.jobs.slice(1)] };
}

const isFood = (good: GoodId): good is FoodId => good === 'peat' || good === 'paste';
/** How much food a crew still takes. One without mites takes none. */
const larderRoom = ({ crew }: Building, good: GoodId): number => (!crew?.mites || !isFood(good) ? 0 : Math.max(0, LARDER - (good === 'paste' ? crew.paste : crew.food)));

/** How many more of a good a building takes from mites. */
export const roomIn = (state: State, building: Building, good: GoodId): number =>
  building.kind === 'lab' ? (wanted(state)[good] ?? 0) : building.kind === 'stockpile' ? stockpileRoom(building, good) : (machineRoom(building)[good] ?? 0) + larderRoom(building, good);

/** What a building takes from mites: what it uses, and food for its crew. Labs take what the discovery of now lacks. */
export const takesIn = (state: State, { kind, recipe, crew }: Building): readonly GoodId[] => kind === 'lab' ? goodsIn(wanted(state)).map(([id]) => id) : [...new Set([...(recipe ? usesOf(recipeDef(recipe)!) : []), ...(crew?.mites ? ['peat', 'paste'] as const : [])])];

/** Puts goods into a building. What the machine has no room for is food for its crew. */
function put(building: Building, good: GoodId, count: number): Building {
  const inside = building.kind === 'stockpile' || building.kind === 'lab' || !isFood(good) ? count : Math.min(count, machineRoom(building)[good] ?? 0);
  const filled = { ...building, stock: plus(building.stock, { [good]: inside }) };
  return inside < count && isFood(good) ? { ...filled, crew: served(building.crew!, good, count - inside) } : filled;
}

/**
 * What the next mite takes: something that lies ready at the start and that the far end has room for, with
 * all that is on its way there. Of several goods it is the one that is needed for the most rounds.
 */
function cargoFor(state: State, from: Building, to: Building, track: Track, most: number): { good: GoodId; count: number } | null {
  let best: { good: GoodId; count: number; rounds: number } | null = null;
  for (const [good, ready] of goodsIn(readyIn(from))) {
    // All Labs share one price, so what is on its way to any of them counts.
    const tracks = to.kind === 'lab' ? state.tracks.filter((t) => t === track || buildingOf(state, t.to.building)?.kind === 'lab') : [track];
    const coming = tracks.reduce((total, { out }) => out.reduce((sum, m) => (m.good === good ? sum + m.load : sum), total), 0);
    const free = roomIn(state, to, good) - coming;
    const recipe = to.recipe && recipeDef(to.recipe)!;
    const each = (recipe && (recipe.needs[good] ?? (recipe.isFuelled && 1 / FUEL_ROUNDS))) || 1;
    if (free > 0 && (!best || free / each > best.rounds)) best = { good, count: Math.min(most, ready, free), rounds: free / each };
  }
  return best;
}

/** Mites that have work, on tracks and in crews together. */
const atWork = ({ tracks, buildings }: State): number => tracks.reduce((sum, t) => sum + mitesOn(t), 0) + buildings.reduce((sum, b) => sum + (b.crew?.mites ?? 0), 0);
const storedBricks = ({ buildings }: State): number => buildings.reduce((sum, b) => (b.kind === 'stockpile' ? sum + (b.stock.brick ?? 0) : sum), 0);

/** How far a goal that counts something is. Undefined for the others. */
export function badgeCount(state: State, id: BadgeId): { readonly now: number; readonly goal: number } | undefined {
  switch (id) {
    case 'four': return { now: atWork(state), goal: BADGE_MITES };
    case 'twelve': return { now: atWork(state), goal: BADGE_MORE_MITES };
    case 'store': return { now: storedBricks(state), goal: BADGE_BRICKS };
    default: return undefined;
  }
}

/** Mites walk, load, unload and eat. */
function runTracks(before: State, dt: number): State {
  let state = before;
  for (const root of before.tracks) {
    if (root.trunk) continue;
    let team = teamOf(before.tracks, root);
    const whole = wholeTrack(before, root);
    // Mites eat what lies ready at any end, but never what a machine needs to go on. Paste comes first.
    const ends = [root.from, ...team.map((t) => t.to)].flatMap((end) => (end.building === NOWHERE ? [] : [end.building]));
    let { food, paste } = root;
    for (const good of ['paste', 'peat'] as const) {
      const held = good === 'paste' ? paste : food + paste;
      const source = mitesOn(whole) > 0 && held === 0 && ends.map((b) => buildingOf(state, b)!).find((b) => readyIn(b)[good]);
      if (!source) continue;
      state = withBuilding(state, { ...source, stock: plus(source.stock, { [good]: 1 }, -1) });
      if (good === 'paste') paste = 1;
      else food = 1;
    }
    team = [{ ...root, food, paste }, ...team.slice(1)];
    const goal = (i: number) => buildingOf(state, team[i]!.to.building);
    const ran = runTeam(team, team.map((t) => fullWay(before.tracks, t)!.hexes.length * TILE), dt, {
      unload(i, good, count) {
        const to = goal(i);
        if (!to) return false;
        // A Lab takes a whole load even if it needs less, or the mite would wait for ever. The rest lies ready in it.
        if (roomIn(state, to, good) < (to.kind === 'lab' ? 1 : count)) return false;
        state = withBuilding(state, put(to, good, count));
        if (good === 'clay' && to.kind === 'kiln') state = withBadge(state, 'clay');
        return true;
      },
      load(most) {
        const from = buildingOf(state, root.from.building);
        if (!from) return null;
        // The ends that need something take turns.
        const last = team.findIndex((t) => t.id === root.turn);
        for (let n = 1; n <= team.length; n++) {
          const by = (last + n) % team.length;
          const to = goal(by);
          const cargo = to && cargoFor(state, from, to, team[by]!, most);
          if (!cargo) continue;
          state = withBuilding(state, { ...from, stock: plus(from.stock, { [cargo.good]: cargo.count }, -1) });
          return { good: cargo.good, count: cargo.count, by };
        }
        return null;
      },
    });
    state = ran.reduce(withTrack, state);
  }
  const count = atWork(state);
  if (state.buildings.some((b) => b.kind === 'kiln' && b.crew?.mites === buildingDef('kiln').places)) state = withBadge(state, 'crew');
  if (count >= BADGE_MITES) state = withBadge(state, 'four');
  if (state.discoveries.includes('fluids')) {
    if (count >= BADGE_MORE_MITES) state = withBadge(state, 'twelve');
    if (state.tracks.some((t) => t.isOnPaste || t.paste > 0)) state = withBadge(state, 'paste');
    if (state.buildings.some((b) => b.stock.tamed)) state = withBadge(state, 'bred');
  }
  if (state.buildings.some((b) => b.stock.ampoule && b.kind === 'furnace')) state = withBadge(state, 'glass');
  if (state.discoveries.includes('mites') && storedBricks(state) >= BADGE_BRICKS) state = withBadge(state, 'store');
  return state;
}

/** The buildings that brine or steam flows to from here: through a line, or side by side. */
export const flowsTo = (state: State, from: Building): readonly Building[] => state.buildings.filter((to) =>
  (neighbors(from.hex).some((h) => equals(h, to.hex)) || state.aqueducts.some((a) => a.from === from.id && a.to === to.id)) && (['aqueduct', 'conduit'] as const).some((line) => cargoBetween(state, from.hex, to.hex, line).length > 0));

/** Brine and steam flow at once, each bit to the building that has the least of it. */
function runFluids(before: State): State {
  let state = before;
  for (const { id, stock } of before.buildings) {
    for (const [good, count] of goodsIn(stock)) {
      if (!isFluid(good) || !readyIn(buildingOf(state, id)!)[good]) continue;
      for (let i = 0; i < count; i++) {
        const from = buildingOf(state, id)!;
        const [to] = flowsTo(state, from).filter((b) => roomIn(state, b, good) > 0).sort((a, b) => roomIn(state, b, good) - roomIn(state, a, good) || a.id - b.id);
        if (!to) break;
        state = withBuilding(withBuilding(state, { ...from, stock: plus(from.stock, { [good]: -1 }) }), { ...to, stock: plus(to.stock, { [good]: 1 }) });
        if (good === 'steam') state = withBadge(state, 'steam');
      }
    }
  }
  return state;
}

const isLineGhost = (ghost: Ghost): ghost is { readonly id: number } & LineGhost => ghost.type !== 'build';
/** The tiles that a ghost lies on. */
export const tilesOfGhost = (ghost: Ghost): readonly Axial[] => (isLineGhost(ghost) ? ghost.hexes.filter((h) => !has(ghost.under, h)) : tilesOf(ghost));
/** What is planned on a tile. */
export const ghostAt = (state: State, hex: Axial): Ghost | undefined => state.plan.find((g) => has(tilesOfGhost(g), hex));
/** A plan again, as it was before Rocky began with it. */
const unrealized = (state: State, ghost: Ghost): State =>
  ({ ...state, plan: state.plan.some((g) => g.id === ghost.id) ? state.plan.map((g) => (g.id === ghost.id ? ghost : g)) : [...state.plan, ghost] });

/** More than anything costs: a plan is free. */
const PLENTY: Goods = Object.fromEntries(GOODS.map(({ id }) => [id, 1_000_000]));
const AT_ONCE = 1_000_000;
const worlds: { readonly of: readonly unknown[]; readonly world: State }[] = [];
/**
 * The base as it would be with all orders and plans done (D95). Plans are checked against it, so they join each other by the same rules as what is real.
 * Signal reaches as far as one can see there. Ids of ghosts are those of what stands for them.
 */
export function plannedWorld(state: State): State {
  const of = [state.buildings, state.tracks, state.aqueducts, state.heaps, state.plan, state.jobs, state.other?.jobs, state.discoveries, state.nextId];
  const known = worlds.find((w) => w.of.every((part, i) => part === of[i]));
  if (known) return known.world;
  const { seen, far } = signalOf(state);
  const signal: Signal = { seen, clear: seen.length, far, steps: new Map(seen.map((h) => [hexKey(h), 0])) };
  const inSight = (next: State): State => {
    signalIn.set(next, signal);
    return next;
  };
  const build = (world: State, job: Job): State => inSight(complete({ ...world, nextId: job.id, jobs: [job] }, job));
  let world = inSight({ ...state, rocky: { ...state.rocky, pack: PLENTY }, jobs: [], other: null, plan: [] });
  for (const job of allJobs(state)) if (job.type === 'build' || isLineJob(job) || (job.type === 'reroute' && lineOf(world, job.line))) world = build(world, { ...job, done: AT_ONCE });
  for (const ghost of state.plan) {
    const made = { id: ghost.id, done: AT_ONCE };
    if (!isLineGhost(ghost)) world = build(world, { ...ghost, ...made });
    else {
      const on = goneOn(world, ghost, ghost.hexes.length);
      if (on) world = build(world, { ...on, goods: {}, ...made });
      else {
        const { ends, isBranch } = endsNow(world, ghost);
        if (ends) world = build(world, { type: ghost.type, hexes: ghost.hexes, under: ghost.under, ...ends, ...(isBranch ? { isBranch } : {}), ...made });
      }
    }
  }
  world = inSight({ ...world, jobs: [], nextId: state.nextId, notice: state.notice });
  worlds.unshift({ of, world });
  worlds.length = Math.min(worlds.length, 3);
  return world;
}

/** Where a planned line ends with what stands there now. What is missing makes a loose end. No ends if nothing would be left of it. */
function endsNow(state: State, { type, from, to, hexes, on, ...rest }: LineGhost): { readonly ends: Ends | undefined; readonly isBranch: boolean } {
  const isOpen = !!on || isLooseAt(rest, 'from');
  const isBranch = type === 'track' && !isOpen && !planAt(state, from) && trackAt(state, from) !== undefined;
  const [isLooseHere, isLooseThere] = [!isBranch && (isOpen || !planAt(state, from)), isLooseAt(rest, 'to') || !planAt(state, to)];
  const [first, last] = [hexes[0], hexes.at(-1)];
  if (!first || !last) return { ends: isLooseHere || isLooseThere ? undefined : { from, to }, isBranch };
  const start = isLooseHere ? beyond(first, hexes[1] ?? (isLooseThere ? undefined : to), 3) : from;
  return { ends: { from: start, to: isLooseThere ? beyond(last, hexes.at(-2) ?? start) : to, ...looseOf(isLooseHere, isLooseThere) }, isBranch };
}
/** The first tiles of a planned line, laid on from the loose end where it begins. Undefined if that is not there. */
function goneOn(state: State, { on, type, hexes, to, ...rest }: LineGhost, count: number): (Extract<Order, { readonly type: 'reroute' }> & Ends) | undefined {
  const grip = on && looseEndAt(state, on);
  const line = grip && lineOf(state, grip.line)!;
  if (!line || ('out' in line ? 'track' : line.kind ?? 'aqueduct') !== type) return undefined;
  const own = grip.atStart ? [...line.hexes].reverse() : line.hexes;
  const goal = count === hexes.length && !isLooseAt(rest, 'to') && planAt(state, to) ? [to] : [];
  const { way, isBelow, ...ends } = lineThrough(state, type, [...own, ...hexes.slice(0, count), ...goal], grip);
  return way && !isBelow ? { type: 'reroute', line: line.id, ...way, ...ends } : undefined;
}

/** Plans what an order would put on the land, if the same order would do with all goods at hand. */
function planned(state: State, asked: Placing): Outcome {
  const world = plannedWorld(state);
  const result = orderNow(world, asked);
  if (!result.ok) return result;
  const job = result.state.jobs.at(-1)!;
  const add = (...ghosts: readonly (Ghost extends infer G ? (G extends Ghost ? Omit<G, 'id'> : never) : never)[]): State =>
    ({ ...state, nextId: state.nextId + ghosts.length, plan: [...state.plan, ...ghosts.map((g, i) => ({ ...g, id: state.nextId + i }) as Ghost)] });
  if (job.type === 'build') return yes(add({ type: 'build', kind: job.kind, hex: job.hex, ...(job.facing === undefined ? {} : { facing: job.facing }) }));
  if (!lays(job)) return no('This cannot be planned');
  const { hexes, under, from, to, loose } = job;
  if (job.type !== 'reroute') return yes(add({ type: job.type, hexes, under, from, to, ...(loose ? { loose } : {}) }));
  const ghost = state.plan.filter(isLineGhost).find((g) => g.id === job.line);
  if (ghost) {
    const { on: _, loose: __, ...rest } = ghost;
    return yes({ ...state, plan: state.plan.map((g) => (g === ghost ? { ...rest, hexes, under, from, to, ...(loose ? { loose } : {}) } : g)) });
  }
  // Of a line that is real only what is new becomes a plan.
  const line = lineOf(state, job.line) ?? allJobs(state).filter(isLineJob).find((j) => j.id === job.line);
  if (!line || !line.hexes.every((h) => has(hexes, h) && has(under, h) === has(line.under, h))) return no('This part is built already. Leave the plan to change it');
  const places = line.hexes.map((h) => hexes.findIndex((n) => equals(n, h)));
  const [first, last] = [Math.min(...places), Math.max(...places)];
  const type: LineKind = world.tracks.some((t) => t.id === job.line) ? 'track' : aqueductOf(world, job.line)!.kind ?? 'aqueduct';
  const on = (tiles: readonly Axial[], start: Axial, goal: Axial, isLoose: boolean) =>
    tiles.length === 0 ? [] : [{ type, on: start, from: start, to: goal, hexes: tiles, under: under.filter((h) => has(tiles, h)), ...looseOf(false, isLoose) }];
  const others = state.plan.filter((g) => !isLineGhost(g) || !g.on || !has(line.hexes, g.on));
  const next = add(...on(hexes.slice(last + 1), hexes[last]!, to, isLooseAt(job, 'to')), ...on(hexes.slice(0, first).reverse(), hexes[first]!, from, isLooseAt(job, 'from')));
  return yes({ ...next, plan: next.plan.filter((g) => others.includes(g) || !state.plan.includes(g)) });
}

/** What a part of a planned line costs, by its tiles. */
const priceOfPart = ({ type, under, on }: LineGhost, hexes: readonly Axial[], isBranch: boolean): Goods => {
  const way = { hexes, under: under.filter((h) => has(hexes, h)) };
  return on ? lineCost(type, hexes.length - way.under.length, tunnelsOf(way), 0) : priceOf(type, way, isBranch);
};
/** What all of some plans cost together. */
export function planPrice(state: State, ids: readonly number[]): Goods {
  const world = plannedWorld(state);
  return state.plan.filter((g) => ids.includes(g.id)).reduce<Goods>((sum, g) =>
    plus(sum, isLineGhost(g) ? priceOfPart(g, g.hexes, g.type === 'track' && !g.on && !isLooseAt(g, 'from') && !buildingAt(world, g.from) && trackAt(world, g.from) !== undefined) : buildingDef(g.kind).cost), {});
}

/** The order for the next part of some plans: of the nearest one that the goods in the pack are enough for. Rocky never fetches any for it (Marcin, D95). */
function nextPart(state: State, ids: readonly number[]): Outcome {
  const { hex } = state.rocky;
  const far = (g: Ghost) => (isLineGhost(g) ? Math.min(...[g.hexes[0] ?? g.from, g.hexes.at(-1) ?? g.to].map((h) => distance(h, hex))) : distance(g.hex, hex));
  let reason: string | undefined;
  for (const ghost of state.plan.filter((g) => ids.includes(g.id)).sort((a, b) => far(a) - far(b) || a.id - b.id)) {
    const part = isLineGhost(ghost) ? linePart(state, ghost) : partOf(state, ghost, ghost, buildingDef(ghost.kind).cost);
    if (part.ok) return part;
    reason ??= part.reason;
  }
  return no(reason ?? 'Nothing is planned here');
}
/** A real order for a part of a plan, in front of all others. `rest` stays planned. */
function partOf(state: State, ghost: Ghost, asked: Placing, price: Goods, rest?: Ghost): Outcome {
  const missing = lacks(state.rocky.pack, price);
  if (goodsIn(missing).length > 0) return no(`Needs ${inWords(missing)} more in the pack`);
  const made = orderNow({ ...state, jobs: state.jobs.slice(0, MAX_JOBS - 1) }, asked);
  if (!made.ok) return made;
  return yes(withJobs({ ...state, nextId: made.state.nextId, plan: state.plan.flatMap((g) => (g !== ghost ? [g] : rest ? [rest] : [])) }, [{ ...made.state.jobs.at(-1)!, ghost }, ...state.jobs]));
}
/** As much of a planned line as the goods in the pack are enough for, from its nearer end. */
function linePart(state: State, ghost: { readonly id: number } & LineGhost): Outcome {
  const { type, hexes, under, on } = ghost;
  const isOn = on !== undefined && looseEndAt(state, on) !== undefined;
  const { ends, isBranch } = endsNow(state, ghost);
  const root = on && !isOn ? on : !on && !isLooseAt(ghost, 'from') && !planAt(state, ghost.from) && !isBranch ? ghost.from : undefined;
  if (root && (allJobs(state).some((j) => lays(j) && has(j.hexes, root)) || state.plan.some((g) => g !== ghost && isLineGhost(g) && has(g.hexes, root)))) return no('The track where it begins comes first');
  const cut = (from: number, to: number): Way => {
    const tiles = hexes.slice(from, to);
    return { hexes: tiles, under: under.filter((h) => has(tiles, h)) };
  };
  const count = hexes.length;
  if (count === 0) return ends ? partOf(state, ghost, { type, hexes, under, ...ends }, priceOfPart(ghost, hexes, isBranch)) : no('The building where it ends comes first');
  const { on: _, ...plain } = ghost;
  const priced = isOn ? ghost : plain;
  let reason: string | undefined;
  const fromStart = (n: number): Outcome => {
    const way = cut(0, n);
    const price = priceOfPart(priced, way.hexes, isBranch);
    if (goodsIn(lacks(state.rocky.pack, price)).length > 0) return no(`Needs ${inWords(lacks(state.rocky.pack, price))} more in the pack`);
    const last = way.hexes.at(-1)!;
    const rest: Ghost | undefined = n === count ? undefined : { ...ghost, ...cut(n, count), ...looseOf(false, isLooseAt(ghost, 'to')), on: last, from: last };
    if (rest && !isLooseAt(ghost, 'to')) delete (rest as { loose?: unknown }).loose;
    const asked: Placing | undefined = isOn ? goneOn(state, ghost, n)
      : ends && { type, ...way, ...(n === count ? ends : { from: ends.from, to: beyond(last, way.hexes.at(-2) ?? ends.from), ...looseOf(isLooseAt(ends, 'from'), true) }) };
    return asked ? partOf(state, ghost, asked, price, rest) : no('There is no way for it any more');
  };
  const fromEnd = (n: number): Outcome => {
    const way = cut(count - n, count);
    const first = way.hexes[0]!;
    const back = cut(0, count - n);
    const rest: Ghost = { id: ghost.id, type, on: first, from: first, to: ghost.from, hexes: [...back.hexes].reverse(), under: back.under, ...looseOf(false, isLooseAt(ghost, 'from') || on !== undefined) };
    return partOf(state, ghost, { type, ...way, from: beyond(first, way.hexes[1] ?? ends!.to, 3), to: ends!.to, ...looseOf(true, isLooseAt(ends!, 'to')) }, priceOfPart(priced, way.hexes, false), rest);
  };
  const sides: readonly ((n: number) => Outcome)[] = isOn || isBranch ? [fromStart] : distance(hexes.at(-1)!, state.rocky.hex) < distance(hexes[0]!, state.rocky.hex) ? [fromEnd, fromStart] : [fromStart, fromEnd];
  for (const side of sides) {
    const isFirst = side === fromStart;
    const at = (i: number) => hexes[isFirst ? i : count - 1 - i]!;
    // Only as far as there is signal. What is laid carries it on.
    let most = 0;
    while (most < count && hasSignal(state, at(most))) most++;
    if (most === 0) reason ??= 'There is no signal there yet. Build closer to it first';
    for (let n = most; n > 0; n--) {
      // It comes up again before it ends.
      if (has(under, at(n - 1)) || (!isFirst && n === count)) continue;
      const part = side(n);
      if (part.ok) return part;
      reason = part.reason;
    }
  }
  return no(reason ?? 'Nothing of it can be built now');
}

/** How planned lines lie, for drawing: with the ends that they would have, and in the direction in which goods would go. */
export function plannedLines(state: State): readonly ({ readonly id: number; readonly type: LineKind; readonly isOn: boolean } & Ends & Way)[] {
  const world = plannedWorld(state);
  return state.plan.filter(isLineGhost).flatMap((ghost) => {
    const { id, type, hexes, under, on } = ghost;
    const last = hexes.at(-1);
    if (!last) return [];
    const line = [...world.tracks, ...world.aqueducts].find((l) => hexes.every((h) => has(l.hexes, h)));
    if (!line) return [{ id, type, isOn: !!on, hexes, under, from: ghost.from, to: ghost.to, ...(ghost.loose ? { loose: ghost.loose } : {}) }];
    const isForward = equals(line.hexes.at(-1)!, last);
    const [start, stop] = endsOf(world, line);
    const [first, final] = buildingsOf(line).map((b) => b === NOWHERE) as [boolean, boolean];
    const isFork = 'trunk' in line && !on;
    const outer = isForward ? stop : start;
    const inner = on ?? (isFork ? ghost.from : isForward ? start : stop);
    const [isLooseInner, isLooseOuter] = [!on && !isFork && (isForward ? first : final), isForward ? final : first];
    return [isForward ? { id, type, isOn: !!on, hexes, under, from: inner, to: outer, ...looseOf(isLooseInner, isLooseOuter) }
      : { id, type, isOn: !!on, hexes: [...hexes].reverse(), under, from: outer, to: inner, ...looseOf(isLooseOuter, isLooseInner) }];
  });
}

const withBadge = (state: State, id: BadgeId): State =>
  state.badges.includes(id) ? state : tell({ ...state, badges: [...state.badges, id] }, `Goal reached: ${BADGES.find((b) => b.id === id)!.label}`);

/** The Rockies first, then machines, brine, tracks and Labs. */
export function tick(before: State, dt: number): State {
  if (!Number.isSafeInteger(dt) || dt <= 0) throw new RangeError(`dt must be a positive whole number of milliseconds, got ${dt}`);
  const state = forEach(before, (s) => runRocky(s, dt));
  return runLabs({ ...runTracks(runFluids(runMachines(state, dt)), dt), tick: state.tick + 1 }, dt);
}

/** Labs take goods for the first discovery in the line. Once its price is in they work on it, each as fast as the next (D85). */
function runLabs(before: State, dt: number): State {
  const [id] = before.research;
  const labs = labsOf(before);
  if (!id || labs.length === 0) return before;
  let state = before;
  const pay = (from: Building, good: GoodId) => {
    const held = buildingOf(state, from.id)!;
    const count = Math.min(held.stock[good] ?? 0, unpaid(state, id)[good] ?? 0);
    if (count === 0) return;
    const { paid, ms } = studyOf(state, id);
    state = { ...withBuilding(state, { ...held, stock: plus(held.stock, { [good]: count }, -1) }), studies: { ...state.studies, [id]: { paid: plus(paid, { [good]: count }), ms } } };
  };
  for (const lab of labs) {
    for (const [good] of goodsIn(lab.stock)) pay(lab, good);
    for (const { pile, good } of joinsOf(state, lab)) if (good) pay(pile, good);
  }
  if (!isResearching(state)) return state;
  const { paid, ms } = studyOf(state, id);
  const spent = ms + dt * labs.length;
  const { ms: whole, label, unlocks } = discoveryDef(id);
  if (spent < whole) return { ...state, studies: { ...state.studies, [id]: { paid, ms: spent } } };
  const { [id]: _, ...studies } = state.studies;
  return tell({ ...state, research: state.research.slice(1), studies, discoveries: [...state.discoveries, id] }, `Discovered: ${label}. New: ${unlocks}`);
}

/** Reads a save, or gives null for one that is broken or older than the land of 271 tiles (D89): nothing would stand where it was. */
export function load(json: string): State | null {
  try {
    const saved = JSON.parse(json) as State;
    // Version 12 knew no heaps, and its orders for lines did not say where those end.
    const isOld = saved.version === 12;
    const keep = (jobs: readonly Job[]) => jobs.filter((j) => j.type !== 'reroute');
    const state: State = isOld ? { ...saved, version: SAVE_VERSION, heaps: [], plan: [], jobs: keep(saved.jobs), other: saved.other && { ...saved.other, jobs: keep(saved.other.jobs) } } : saved;
    const isGood = state.version === SAVE_VERSION && Number.isSafeInteger(state.seed) && Array.isArray(state.jobs) && Array.isArray(state.buildings)
      && [state.rocky, ...(state.other ? [state.other.rocky] : [])].every(({ hex, pack }) => canWalk(landOf(state.seed), hex) && Object.keys(pack).every((id) => GOODS.some((g) => g.id === id)));
    return isGood ? state : null;
  } catch {
    return null;
  }
}
