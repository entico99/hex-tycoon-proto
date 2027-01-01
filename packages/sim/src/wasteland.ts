import { equals, hexKey, neighbors, type Axial } from './hex.ts';
import {
  BADGE_BRICKS, BADGE_MITES, BADGES, buildingDef, FUEL_ROOM, FUEL_ROUNDS, LARDER, TRACK_COST, TRACK_MS, discoveryDef, GATHER_COUNT, GATHER_MS, goodDef, GOODS, goodsIn, HANDLE_MS, inWords, lacks, MACHINE_ROOM, MACHINE_ROUNDS,
  MAX_JOBS, PACK_SLOTS, plus, recipeDef, RECIPES, REMOVE_MS, STEP_MS, STOCKPILE_ROOM,
  type BadgeId, type BuildingKind, type DiscoveryId, type GoodId, type Goods, type Recipe,
} from './waste-data.ts';
import { canWalk, gatherable, landOf, placesAt, reach, stepToward } from './waste-land.ts';
import { findLine, isLine, mitesOn, putMites, runTrack, type Track } from './waste-tracks.ts';

export * from './waste-data.ts';
export * from './waste-land.ts';
export * from './waste-tracks.ts';

/**
 * The new game in the wasteland (D72), beside the old one until it can replace it. Everything here is
 * plain JSON and whole numbers, and `tick` and `order` are pure, like the rest of the sim.
 */

export const SAVE_VERSION = 2;

export interface Building {
  readonly id: number;
  readonly kind: BuildingKind;
  readonly hex: Axial;
  readonly stock: Goods;
  /** What a machine makes. Null for all others. */
  readonly recipe: string | null;
  /** Time spent on this round. Its goods are used up when it begins. Zero between rounds. */
  readonly workedMs: number;
  /** Rounds that the last Peat still lasts, in a machine that burns it. */
  readonly heat: number;
}

export type Job = {
  readonly id: number;
  /** How many of its things are made or gathered. */
  readonly done: number;
} & (
  | { readonly type: 'walk'; readonly hex: Axial }
  | { readonly type: 'gather'; readonly hex: Axial; readonly good: GoodId; readonly count: number }
  | { readonly type: 'craft'; readonly recipe: string; readonly count: number }
  | { readonly type: 'build'; readonly kind: BuildingKind; readonly hex: Axial }
  | { readonly type: 'fill'; readonly building: number; readonly goods: Goods }
  | { readonly type: 'research'; readonly discovery: DiscoveryId }
  /** From the pack into a Stockpile, and from any building into the pack. */
  | { readonly type: 'stow' | 'take'; readonly building: number; readonly good: GoodId }
  | { readonly type: 'remove'; readonly building: number }
  /** `from` and `to` are where the hoppers stand, which may still have to be built. `done` counts the tiles. */
  | { readonly type: 'track'; readonly from: Axial; readonly to: Axial; readonly hexes: readonly Axial[] }
  | { readonly type: 'assign' | 'recall' | 'feed'; readonly track: number; readonly amount: number }
  | { readonly type: 'lift'; readonly track: number }
);

export interface Rocky {
  readonly hex: Axial;
  /** The tile Rocky is stepping onto, and the time spent on that step. */
  readonly next: Axial | null;
  readonly stepMs: number;
  /** Time spent on the present piece of work. */
  readonly workMs: number;
  readonly pack: Goods;
}

export interface State {
  readonly version: number;
  readonly seed: number;
  readonly tick: number;
  readonly nextId: number;
  readonly rocky: Rocky;
  /** Rocky does the first one. */
  readonly jobs: readonly Job[];
  readonly buildings: readonly Building[];
  readonly tracks: readonly Track[];
  /** Small goals that were reached. */
  readonly badges: readonly BadgeId[];
  readonly discoveries: readonly DiscoveryId[];
  readonly research: { readonly id: DiscoveryId; readonly leftMs: number } | null;
  /** The last thing that went wrong or was finished, and when. */
  readonly notice: { readonly tick: number; readonly text: string } | null;
}

export type Order =
  | { readonly type: 'walk'; readonly hex: Axial }
  | { readonly type: 'gather'; readonly hex: Axial; readonly good: GoodId }
  | { readonly type: 'craft'; readonly recipe: string; readonly count: number }
  | { readonly type: 'build'; readonly kind: BuildingKind; readonly hex: Axial }
  | { readonly type: 'fill' | 'remove'; readonly building: number }
  | { readonly type: 'stow' | 'take'; readonly building: number; readonly good: GoodId }
  | { readonly type: 'research'; readonly discovery: DiscoveryId }
  | { readonly type: 'recipe'; readonly building: number; readonly recipe: string }
  /** Mites to a track and back, and Peat for them. */
  | { readonly type: 'assign' | 'recall' | 'feed'; readonly track: number; readonly amount: number }
  | { readonly type: 'lift'; readonly track: number }
  | { readonly type: 'track'; readonly from: Axial; readonly to: Axial; readonly hexes: readonly Axial[] }
  | { readonly type: 'cancel'; readonly job: number }
  | { readonly type: 'discard'; readonly good: GoodId };

export type Outcome = { readonly ok: true; readonly state: State } | { readonly ok: false; readonly reason: string };

export const newGame = (seed: number): State => ({
  version: SAVE_VERSION, seed, tick: 0, nextId: 1,
  rocky: { hex: { q: 0, r: 0 }, next: null, stepMs: 0, workMs: 0, pack: {} },
  jobs: [], buildings: [], tracks: [], badges: [], discoveries: [], research: null, notice: null,
});

export const buildingAt = (state: State, hex: Axial) => state.buildings.find((b) => equals(b.hex, hex));
const buildingOf = (state: State, id: number) => state.buildings.find((b) => b.id === id);

const labOf = (state: State) => state.buildings.find((b) => b.kind === 'lab');

/** What a machine can make on this tile. Empty for buildings that make nothing. */
export function recipesAt(seed: number, kind: BuildingKind, hex: Axial): readonly Recipe[] {
  const places = placesAt(landOf(seed), hex, buildingDef(kind).works);
  return RECIPES.filter((r) => r.madeIn === kind && (!r.at || places.includes(r.at)));
}

const trackOf = (state: State, id: number) => state.tracks.find((t) => t.id === id);
/** The track that lies on a tile, or that ends at the hopper there. */
export function trackAt(state: State, hex: Axial): Track | undefined {
  const hopper = buildingAt(state, hex);
  return state.tracks.find((t) => (hopper ? t.from.hopper === hopper.id || t.to.hopper === hopper.id : t.hexes.some((h) => equals(h, hex))));
}

const slotsFor = (pack: Goods): number => goodsIn(pack).reduce((sum, [id, n]) => sum + Math.ceil(n / goodDef(id).stack), 0);
export const fitsPack = (pack: Goods): boolean => slotsFor(pack) <= PACK_SLOTS;

/** How many more of one good fit in a pack. */
export function packRoom(pack: Goods, good: GoodId): number {
  const { stack } = goodDef(good);
  const has = pack[good] ?? 0;
  const others = slotsFor({ ...pack, [good]: 0 });
  return Math.max(0, (PACK_SLOTS - others) * stack - has);
}

/** The most that a machine holds of what it uses up. */
function inputsOf({ recipe }: Pick<Building, 'recipe'>): Goods {
  if (!recipe) return {};
  const { needs, isFuelled } = recipeDef(recipe)!;
  return isFuelled ? { peat: FUEL_ROOM } : plus({}, needs, MACHINE_ROUNDS);
}

/** What lies ready in a building: not what a machine is about to use. */
export function readyIn({ recipe, stock }: Building): Goods {
  const uses = inputsOf({ recipe });
  return Object.fromEntries(goodsIn(stock).filter(([id]) => !uses[id]));
}

/** What fits into a Stockpile. It holds one good, whichever came first. */
export function stockpileRoom({ kind, stock }: Building, good: GoodId): number {
  const held = goodsIn(stock)[0];
  return kind !== 'stockpile' || (held && held[0] !== good) ? 0 : STOCKPILE_ROOM - (held?.[1] ?? 0);
}

/** What a machine still takes for its recipe. */
export const machineRoom = (machine: Building): Goods => lacks(machine.stock, inputsOf(machine));

/** What a job uses up. Rocky needs all of it in the pack before the work begins. */
function needsOf(job: Job): Goods {
  switch (job.type) {
    case 'craft': return plus({}, recipeDef(job.recipe)!.needs, job.count - job.done);
    case 'build': return buildingDef(job.kind).cost;
    case 'fill': return job.goods;
    case 'research': return discoveryDef(job.discovery).price;
    case 'track': return plus({}, TRACK_COST, job.hexes.length);
    case 'assign': return { worker: job.amount };
    case 'feed': return { peat: job.amount };
    default: return {};
  }
}

/** All that Rocky can use now: what is in the pack, and what lies ready in buildings. */
export const owned = (state: State): Goods => state.buildings.reduce((sum, b) => plus(sum, readyIn(b)), state.rocky.pack);

/** All that Rocky has or will have once every open job is done. New orders are measured against this, so they can be planned ahead. */
export function forecast(state: State): Goods {
  let goods = owned(state);
  for (const job of state.jobs) {
    goods = plus(goods, needsOf(job), -1);
    if (job.type === 'gather') goods = plus(goods, { [job.good]: job.count - job.done });
    else if (job.type === 'craft') goods = plus(goods, recipeDef(job.recipe)!.gives, job.count - job.done);
    else if (job.type === 'recall') goods = plus(goods, { worker: job.amount });
    else if (job.type === 'remove') goods = plus(goods, buildingDef(buildingOf(state, job.building)!.kind).cost);
  }
  return goods;
}

const no = (reason: string): Outcome => ({ ok: false, reason });
const yes = (state: State): Outcome => ({ ok: true, state });
type NewJob = Job extends infer J ? (J extends Job ? Omit<J, 'id' | 'done'> : never) : never;

const addJob = (state: State, job: NewJob, place = state.jobs.length): Outcome => {
  if (state.jobs.length >= MAX_JOBS) return no(`Rocky has ${MAX_JOBS} orders already`);
  const made = { ...job, id: state.nextId, done: 0 } as Job;
  return yes(withJobs({ ...state, nextId: state.nextId + 1 }, [...state.jobs.slice(0, place), made, ...state.jobs.slice(place)]));
};

const payable = (state: State, needs: Goods): string | undefined => {
  const missing = lacks(forecast(state), needs);
  return goodsIn(missing).length > 0 ? `Needs ${inWords(missing)} more` : undefined;
};

const isTaken = (state: State, hex: Axial): boolean =>
  buildingAt(state, hex) !== undefined || state.tracks.some((t) => t.hexes.some((h) => equals(h, hex)))
  || state.jobs.some((j) => (j.type === 'build' ? equals(j.hex, hex) : j.type === 'track' && j.hexes.some((h) => equals(h, hex))));

/** Why a building cannot stand here, or undefined if it can. The price is not looked at. */
export function siteProblem(state: State, hex: Axial, kind: BuildingKind): string | undefined {
  const land = landOf(state.seed);
  const { works, label } = buildingDef(kind);
  if (!canWalk(land, hex)) return 'Nothing can be built here';
  if (isTaken(state, hex)) return 'This tile is taken';
  if (works !== 'on' && land.findAt.has(hexKey(hex))) return `The ${label} needs bare ground`;
  if (works && recipesAt(state.seed, kind, hex).length === 0) {
    return works === 'on' ? `The ${label} stands on basalt, quartz, a grove or the clay shore` : `The ${label} stands beside a burrow or a grove`;
  }
  return undefined;
}

/** Where track can lie: on bare ground. */
const isFreeForTrack = (state: State) => (hex: Axial): boolean =>
  canWalk(landOf(state.seed), hex) && !landOf(state.seed).findAt.has(hexKey(hex)) && !isTaken(state, hex);

/** The tiles of a track from a hopper through some points, the last of which may be a hopper. Undefined if there is no way. */
export const trackWay = (state: State, points: readonly Axial[]): readonly Axial[] | undefined => findLine(points, isFreeForTrack(state));

/** Whether a track can begin or end here: a hopper without one, built or ordered. */
export function isFreeHopper(state: State, hex: Axial): boolean {
  const isHopper = buildingAt(state, hex)?.kind === 'hopper' || state.jobs.some((j) => j.type === 'build' && j.kind === 'hopper' && equals(j.hex, hex));
  return isHopper && !trackAt(state, hex) && !state.jobs.some((j) => j.type === 'track' && (equals(j.from, hex) || equals(j.to, hex)));
}

/** Does what the player asks, or says why not. The UI asks the same function what is allowed. */
export function order(state: State, asked: Order): Outcome {
  const land = landOf(state.seed);
  const isLeaving = (id: number) => state.jobs.some((j) => j.type === 'remove' && j.building === id);
  switch (asked.type) {
    case 'walk': {
      if (!canWalk(land, asked.hex)) return no('Rocky cannot walk there');
      // A new walk takes the place of the last one. It waits only for a building that is going up or coming down.
      const rest = withJobs(state, state.jobs.filter((j) => j.type !== 'walk'));
      const [now] = rest.jobs;
      const isBuilding = (now?.type === 'build' || now?.type === 'remove') && rest.rocky.workMs > 0 && equals(rest.rocky.hex, siteOf(rest, now)!);
      return addJob(rest, asked, isBuilding ? 1 : 0);
    }
    case 'gather':
      if (!gatherable(land, asked.hex).includes(asked.good) || buildingAt(state, asked.hex)) return no('There is nothing to gather here');
      return addJob(state, { ...asked, count: GATHER_COUNT });
    case 'craft': {
      const recipe = recipeDef(asked.recipe);
      if (recipe?.madeIn !== 'hand' || !Number.isSafeInteger(asked.count) || asked.count < 1) return no('Rocky cannot make this by hand');
      const problem = payable(state, plus({}, recipe.needs, asked.count));
      return problem ? no(problem) : addJob(state, asked);
    }
    case 'build': {
      const { after, cost } = buildingDef(asked.kind);
      if (after && !state.discoveries.includes(after)) return no(`Needs the discovery ${discoveryDef(after).label}`);
      const problem = siteProblem(state, asked.hex, asked.kind) ?? payable(state, cost);
      return problem ? no(problem) : addJob(state, asked);
    }
    case 'fill': {
      const machine = buildingOf(state, asked.building);
      if (!machine?.recipe || isLeaving(machine.id)) return no('This takes no goods');
      const { needs, isFuelled } = recipeDef(machine.recipe)!;
      const coming = state.jobs.reduce<Goods>((sum, j) => (j.type === 'fill' && j.building === machine.id ? plus(sum, j.goods) : sum), {});
      const has = plus(machine.stock, coming);
      const free = forecast(state);
      if (isFuelled || goodsIn(needs).length === 0) {
        const missing = isFuelled ? FUEL_ROOM - (has.peat ?? 0) : 0;
        if (missing <= 0) return no(isFuelled ? 'It is full' : 'This takes no goods');
        const peat = Math.min(missing, free.peat ?? 0);
        return peat > 0 ? addJob(state, { type: 'fill', building: machine.id, goods: { peat } }) : no('Needs Peat as fuel');
      }
      // The most whole rounds that what is there, with what Rocky can bring, is enough for.
      const rounds = Math.min(MACHINE_ROUNDS, ...goodsIn(needs).map(([id, n]) => Math.floor(((has[id] ?? 0) + Math.max(0, free[id] ?? 0)) / n)));
      const goods = lacks(has, plus({}, needs, rounds));
      if (goodsIn(goods).length > 0) return addJob(state, { type: 'fill', building: machine.id, goods });
      return no(goodsIn(lacks(has, plus({}, needs, MACHINE_ROUNDS))).length === 0 ? 'It is full' : `Needs ${inWords(needs)} for each round`);
    }
    case 'research': {
      const { isLater, price } = discoveryDef(asked.discovery);
      if (isLater) return no('This comes with the next version');
      if (!labOf(state) && !state.jobs.some((j) => j.type === 'build' && j.kind === 'lab')) return no('Needs a Research Lab');
      if (state.discoveries.includes(asked.discovery)) return no('This is discovered already');
      if (state.research || state.jobs.some((j) => j.type === 'research')) return no('The Research Lab is busy');
      const problem = payable(state, price);
      return problem ? no(problem) : addJob(state, asked);
    }
    case 'stow': {
      const pile = buildingOf(state, asked.building);
      if (!pile || isLeaving(pile.id) || stockpileRoom(pile, asked.good) === 0) return no('There is no room for this');
      return state.rocky.pack[asked.good] ? addJob(state, asked) : no('Rocky has none of this');
    }
    case 'take': {
      const from = buildingOf(state, asked.building);
      return from && readyIn(from)[asked.good] ? addJob(state, asked) : no('There is nothing to take');
    }
    case 'remove': {
      const building = buildingOf(state, asked.building);
      if (!building || isLeaving(building.id)) return no('This is being taken down already');
      if (trackAt(state, building.hex)) return no('Take up its track first');
      if (state.jobs.some((j) => j.type === 'track' && (equals(j.from, building.hex) || equals(j.to, building.hex)))) return no('Rocky still has work here');
      if (state.jobs.some((j) => 'building' in j && j.building === building.id)) return no('Rocky still has work here');
      if (building.kind === 'lab' && (state.research || state.jobs.some((j) => j.type === 'research'))) return no('The Research Lab is busy');
      return addJob(state, { type: 'remove', building: building.id });
    }
    case 'recipe': {
      const machine = buildingOf(state, asked.building);
      if (!machine || !recipesAt(state.seed, machine.kind, machine.hex).some((r) => r.id === asked.recipe)) return no('It cannot make this');
      if (machine.recipe === asked.recipe) return yes(state);
      // Goods for the old recipe lie ready to be taken, those of a round that has begun come back.
      const back = machine.workedMs > 0 ? recipeDef(machine.recipe!)!.needs : {};
      const jobs = state.jobs.filter((j) => j.type !== 'fill' || j.building !== machine.id);
      return yes(withBuilding(withJobs(state, jobs), { ...machine, recipe: asked.recipe, workedMs: 0, stock: plus(machine.stock, back) }));
    }
    case 'track': {
      const { from, to, hexes } = asked;
      if (!state.discoveries.includes('mites')) return no(`Needs the discovery ${discoveryDef('mites').label}`);
      if (!isFreeHopper(state, from) || !isFreeHopper(state, to)) return no('A track goes from one free Track Hopper to another');
      if (!isLine(from, hexes, to) || !hexes.every(isFreeForTrack(state))) return no('There is no way for a track here');
      const problem = payable(state, plus({}, TRACK_COST, hexes.length));
      return problem ? no(problem) : addJob(state, { type: 'track', from, to, hexes });
    }
    case 'assign':
    case 'recall':
    case 'feed': {
      const { type, track: id, amount } = asked;
      const track = trackOf(state, id);
      if (!track || !Number.isSafeInteger(amount) || amount < 1) return no('There is no such track');
      if (state.jobs.some((j) => j.type === 'lift' && j.track === id)) return no('This track is being taken up');
      const ordered = (of: Job['type']) => state.jobs.reduce((sum, j) => (j.type === of && 'track' in j && 'amount' in j && j.track === id ? sum + j.amount : sum), 0);
      if (type === 'recall' && mitesOn(track) - ordered('recall') < amount) return no('There are not so many mites on it');
      if (type === 'feed' && track.food + ordered('feed') + amount > LARDER) return no(`It holds ${LARDER} Peat at most`);
      const problem = type === 'recall' ? undefined : payable(state, type === 'assign' ? { worker: amount } : { peat: amount });
      return problem ? no(problem) : addJob(state, { type, track: id, amount });
    }
    case 'lift':
      if (!trackOf(state, asked.track)) return no('There is no such track');
      if (state.jobs.some((j) => 'track' in j && j.track === asked.track)) return no('Rocky still has work on this track');
      return addJob(state, { type: 'lift', track: asked.track });
    case 'cancel':
      return yes(withJobs(state, state.jobs.filter((j) => j.id !== asked.job)));
    case 'discard':
      return yes({ ...state, rocky: { ...state.rocky, pack: { ...plus(state.rocky.pack, { [asked.good]: -(state.rocky.pack[asked.good] ?? 0) }) } } });
  }
}

const withBuilding = (state: State, building: Building): State =>
  ({ ...state, buildings: state.buildings.map((b) => (b.id === building.id ? building : b)) });

const withTrack = (state: State, track: Track): State =>
  ({ ...state, tracks: state.tracks.map((t) => (t.id === track.id ? track : t)) });

/** Work that Rocky no longer does starts over. */
const withJobs = (state: State, jobs: readonly Job[]): State =>
  ({ ...state, jobs, rocky: jobs[0]?.id === state.jobs[0]?.id ? state.rocky : { ...state.rocky, workMs: 0 } });

const tell = (state: State, text: string): State => ({ ...state, notice: { tick: state.tick, text } });
const finish = (state: State): State => withJobs(state, state.jobs.slice(1));
const fail = (state: State, text: string): State => tell(finish(state), text);
const withPack = (state: State, pack: Goods): State => ({ ...state, rocky: { ...state.rocky, pack } });

/** Where a job is done. Undefined if what it needs is not there. */
const siteOf = (state: State, job: Job): Axial | undefined =>
  job.type === 'research' ? labOf(state)?.hex
    : job.type === 'track' ? job.hexes[job.done]
    : 'track' in job ? buildingOf(state, trackOf(state, job.track)!.from.hopper)!.hex
    : 'hex' in job ? job.hex : 'building' in job ? buildingOf(state, job.building)!.hex : state.rocky.hex;

/** Begins one step nearer. */
function head(state: State, to: Axial, dt: number): State {
  const next = stepToward(landOf(state.seed), state.rocky.hex, to);
  return next ? { ...state, rocky: { ...state.rocky, next, stepMs: dt, workMs: 0 } } : fail(state, 'Rocky cannot get there');
}

/** Spends time on the present work. Undefined until it is done. */
function work(state: State, dt: number, ms: number): State | undefined {
  const workMs = state.rocky.workMs + dt;
  return workMs < ms ? undefined : { ...state, rocky: { ...state.rocky, workMs: 0 } };
}
const working = (state: State, dt: number): State => ({ ...state, rocky: { ...state.rocky, workMs: state.rocky.workMs + dt } });

const nearest = (state: State, where: (b: Building) => boolean): Building | undefined => {
  const steps = reach(landOf(state.seed), state.rocky.hex);
  const far = (b: Building) => steps.get(hexKey(b.hex)) ?? Infinity;
  return state.buildings.filter(where).sort((a, b) => far(a) - far(b) || a.id - b.id)[0];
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
    case 'lift': return REMOVE_MS;
    case 'track': return TRACK_MS;
    default: return HANDLE_MS;
  }
}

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
      const made = plus(plus(pack, needs, -1), gives);
      return fitsPack(made) ? again(withPack(state, made), job.count) : fail(state, 'Rocky’s pack is full');
    }
    case 'build': {
      const { cost } = buildingDef(job.kind);
      const building: Building = { id: state.nextId, kind: job.kind, hex: job.hex, stock: {}, recipe: recipesAt(state.seed, job.kind, job.hex)[0]?.id ?? null, workedMs: 0, heat: 0 };
      return finish(withPack({ ...state, nextId: state.nextId + 1, buildings: [...state.buildings, building] }, plus(pack, cost, -1)));
    }
    case 'fill': {
      const machine = buildingOf(state, job.building)!;
      return finish(withPack(withBuilding(state, { ...machine, stock: plus(machine.stock, job.goods) }), plus(pack, job.goods, -1)));
    }
    case 'research': {
      const { price, ms } = discoveryDef(job.discovery);
      return finish(withPack({ ...state, research: { id: job.discovery, leftMs: ms } }, plus(pack, price, -1)));
    }
    case 'stow': return finish(stow(state, buildingOf(state, job.building)!, job.good));
    case 'take': {
      const from = buildingOf(state, job.building)!;
      const room = packRoom(pack, job.good);
      return room === 0 ? fail(state, 'Rocky’s pack is full') : finish(take(state, from, job.good, room));
    }
    case 'remove': {
      const { id, kind, stock, recipe, workedMs } = buildingOf(state, job.building)!;
      const inside = workedMs > 0 ? plus(stock, recipeDef(recipe!)!.needs) : stock;
      const back = plus(plus(pack, buildingDef(kind).cost), inside);
      if (!fitsPack(back)) return fail(state, 'Rocky’s pack has no room for what comes back, so the building stays');
      return finish(withPack({ ...state, buildings: state.buildings.filter((b) => b.id !== id) }, back));
    }
    case 'track': {
      if (job.done + 1 < job.hexes.length) return again(state, job.hexes.length);
      const [from, to] = [buildingAt(state, job.from), buildingAt(state, job.to)];
      if (from?.kind !== 'hopper' || to?.kind !== 'hopper') return fail(state, 'A Track Hopper is missing, so Rocky left the track out');
      const end = (hopper: Building) => ({ hopper: hopper.id, waitMs: 0, served: 0 });
      const track: Track = { id: state.nextId, hexes: job.hexes, from: end(from), to: end(to), out: [], back: [], food: 0, fedMs: 0 };
      return finish(withPack({ ...state, nextId: state.nextId + 1, tracks: [...state.tracks, track] }, plus(pack, needsOf(job), -1)));
    }
    case 'assign': return finish(withPack(withTrack(state, putMites(trackOf(state, job.track)!, job.amount)), plus(pack, needsOf(job), -1)));
    case 'feed': {
      const track = trackOf(state, job.track)!;
      return finish(withPack(withTrack(state, { ...track, food: track.food + job.amount }), plus(pack, needsOf(job), -1)));
    }
    case 'recall': {
      const track = trackOf(state, job.track)!;
      // The emptiest first, and of the others those that began last.
      const back = track.back.slice(0, Math.max(0, track.back.length - job.amount));
      const out = track.out.slice(0, Math.max(0, mitesOn(track) - job.amount - back.length));
      const filled = track.out.slice(out.length).reduce((sum, m) => (m.good ? plus(sum, { [m.good]: m.load }) : sum), plus(pack, { worker: job.amount }));
      return fitsPack(filled) ? finish(withPack(withTrack(state, { ...track, out, back }), filled)) : fail(state, 'Rocky’s pack is full');
    }
    case 'lift': {
      const track = trackOf(state, job.track)!;
      const back = plus(plus(pack, TRACK_COST, track.hexes.length), { worker: mitesOn(track), peat: track.food });
      const filled = track.out.reduce((sum, m) => (m.good ? plus(sum, { [m.good]: m.load }) : sum), back);
      if (!fitsPack(filled)) return fail(state, 'Rocky’s pack has no room for what comes back, so the track stays');
      return finish(withPack({ ...state, tracks: state.tracks.filter((t) => t !== track) }, filled));
    }
  }
}

function runRocky(state: State, dt: number): State {
  const { rocky } = state;
  if (rocky.next) {
    const stepMs = rocky.stepMs + dt;
    if (stepMs < STEP_MS) return { ...state, rocky: { ...rocky, stepMs } };
    return { ...state, rocky: { ...rocky, hex: rocky.next, next: null, stepMs: 0 } };
  }
  const job = state.jobs[0];
  if (!job) return state;
  const site = siteOf(state, job);
  if (!site) return fail(state, 'There is no Research Lab, so Rocky left the research out');
  const fetching = fetch(state, job, dt);
  if (fetching) return fetching;
  if (!equals(rocky.hex, site)) return head(state, site, dt);
  const done = work(state, dt, jobMs(job));
  return done ? complete(done, job) : working(state, dt);
}

export type MachineStatus = 'working' | 'needs-goods' | 'full';

/** What a machine does now, or null for a building that is none. */
export function statusOf(building: Building): MachineStatus | null {
  const recipe = building.recipe && recipeDef(building.recipe);
  if (!recipe) return null;
  if (building.workedMs > 0) return 'working';
  if (goodsIn(lacks(building.stock, recipe.needs)).length > 0 || (recipe.isFuelled && building.heat === 0 && !building.stock.peat)) return 'needs-goods';
  return goodsIn(recipe.gives).every(([id, n]) => (building.stock[id] ?? 0) + n <= MACHINE_ROOM) ? 'working' : 'full';
}

function runMachine(building: Building, dt: number): Building {
  if (statusOf(building) !== 'working') return building;
  const { needs, gives, ms, isFuelled } = recipeDef(building.recipe!)!;
  let { stock, heat } = building;
  if (building.workedMs === 0) {
    stock = plus(stock, needs, -1);
    if (isFuelled && heat === 0) [stock, heat] = [plus(stock, { peat: 1 }, -1), FUEL_ROUNDS];
    if (isFuelled) heat--;
  }
  const workedMs = building.workedMs + dt;
  return workedMs < ms ? { ...building, stock, heat, workedMs } : { ...building, stock: plus(stock, gives), heat, workedMs: 0 };
}

const besides = (state: State, hopper: number): readonly Building[] => {
  const { hex } = buildingOf(state, hopper)!;
  return neighbors(hex).flatMap((n) => buildingAt(state, n) ?? []);
};

/** How many more of a good a building takes from mites. */
export const roomIn = (building: Building, good: GoodId): number =>
  building.kind === 'stockpile' ? stockpileRoom(building, good) : (machineRoom(building)[good] ?? 0);

/**
 * What the next mite takes: something that lies ready beside the first hopper and that the last one has room
 * for, with all that is on its way there. Of several goods it is the one that is needed for the most rounds.
 */
function cargoFor(state: State, track: Track, most: number): { from: Building; good: GoodId; count: number } | null {
  const [sources, goals] = [besides(state, track.from.hopper), besides(state, track.to.hopper)];
  let best: { from: Building; good: GoodId; count: number; rounds: number } | null = null;
  for (const { id: good } of GOODS) {
    const from = sources.filter((b) => readyIn(b)[good]).sort((a, b) => readyIn(b)[good]! - readyIn(a)[good]! || a.id - b.id)[0];
    if (!from) continue;
    const coming = track.out.reduce((sum, m) => (m.good === good ? sum + m.load : sum), 0);
    const free = goals.reduce((sum, b) => sum + roomIn(b, good), 0) - coming;
    const each = Math.max(1, ...goals.map((b) => (b.recipe && recipeDef(b.recipe)!.needs[good]) || 1));
    if (free > 0 && (!best || free / each > best.rounds)) best = { from, good, count: Math.min(most, readyIn(from)[good]!, free), rounds: free / each };
  }
  return best;
}

/** Mites walk, load, unload and eat. */
function runTracks(before: State, dt: number): State {
  let state = before;
  for (const { id } of before.tracks) {
    let track = trackOf(state, id)!;
    // Peat beside either hopper goes into the larder by itself.
    const peat = mitesOn(track) > 0 && track.food === 0 && [...besides(state, track.from.hopper), ...besides(state, track.to.hopper)].find((b) => readyIn(b).peat);
    if (peat) {
      state = withBuilding(state, { ...peat, stock: plus(peat.stock, { peat: 1 }, -1) });
      track = { ...track, food: 1 };
    }
    const ran = runTrack(track, dt, {
      unload(good, count) {
        const goals = besides(state, track.to.hopper);
        if (goals.reduce((sum, b) => sum + roomIn(b, good), 0) < count) return false;
        let left = count;
        for (const goal of goals) {
          const n = Math.min(left, roomIn(goal, good));
          if (n === 0) continue;
          left -= n;
          state = withBuilding(state, { ...goal, stock: plus(goal.stock, { [good]: n }) });
          if (good === 'clay' && goal.kind === 'kiln') state = withBadge(state, 'clay');
        }
        return true;
      },
      load(most) {
        const cargo = cargoFor(state, track, most);
        if (cargo) state = withBuilding(state, { ...cargo.from, stock: plus(cargo.from.stock, { [cargo.good]: cargo.count }, -1) });
        return cargo;
      },
    });
    state = withTrack(state, ran);
  }
  if (state.tracks.reduce((sum, t) => sum + mitesOn(t), 0) >= BADGE_MITES) state = withBadge(state, 'four');
  if (state.discoveries.includes('mites') && state.buildings.reduce((sum, b) => (b.kind === 'stockpile' ? sum + (b.stock.brick ?? 0) : sum), 0) >= BADGE_BRICKS) state = withBadge(state, 'store');
  return state;
}

const withBadge = (state: State, id: BadgeId): State =>
  state.badges.includes(id) ? state : tell({ ...state, badges: [...state.badges, id] }, `Goal reached: ${BADGES.find((b) => b.id === id)!.label}`);

/** Rocky first, then machines, tracks and research. */
export function tick(before: State, dt: number): State {
  if (!Number.isSafeInteger(dt) || dt <= 0) throw new RangeError(`dt must be a positive whole number of milliseconds, got ${dt}`);
  const state = runRocky(before, dt);
  const next = { ...runTracks({ ...state, buildings: state.buildings.map((b) => runMachine(b, dt)) }, dt), tick: state.tick + 1 };
  if (!next.research) return next;
  const leftMs = next.research.leftMs - dt;
  if (leftMs > 0) return { ...next, research: { ...next.research, leftMs } };
  const { id, label, unlocks } = discoveryDef(next.research.id);
  return tell({ ...next, research: null, discoveries: [...next.discoveries, id] }, `Discovered: ${label}. New: ${unlocks}`);
}

/** Reads a save, or gives null for one that is broken or from a later version. */
export function load(json: string): State | null {
  try {
    const read = JSON.parse(json) as State;
    // The first version had no tracks and nothing that burns Peat.
    const state: State = read.version !== 1 ? read
      : { ...read, version: SAVE_VERSION, tracks: [], badges: [], buildings: read.buildings.map((b) => ({ ...b, heat: 0 })) };
    const isGood = state.version === SAVE_VERSION && Number.isSafeInteger(state.seed) && Array.isArray(state.jobs) && Array.isArray(state.buildings)
      && canWalk(landOf(state.seed), state.rocky.hex) && Object.keys(state.rocky.pack).every((id) => GOODS.some((g) => g.id === id));
    return isGood ? state : null;
  } catch {
    return null;
  }
}
