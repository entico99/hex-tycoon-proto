import type { Axial } from './hex.ts';

/** The data of the wasteland (D71, D72). All amounts are whole things. The numbers are drafts to balance. */

/** `stack` is how many share one slot of Rocky's pack. */
export const GOODS = [
  { id: 'basalt', label: 'Basalt', stack: 20 },
  { id: 'quartz', label: 'Quartz', stack: 20 },
  { id: 'clay', label: 'Clay', stack: 20 },
  { id: 'peat', label: 'Peat', stack: 20 },
  { id: 'resin', label: 'Resin', stack: 20 },
  { id: 'block', label: 'Basalt Block', stack: 20 },
  { id: 'cord', label: 'Fiber Cord', stack: 20 },
  { id: 'grit', label: 'Quartz Grit', stack: 20 },
  { id: 'brick', label: 'Ceramic Brick', stack: 20 },
  { id: 'sealant', label: 'Resin Sealant', stack: 20 },
  { id: 'silk', label: 'Mite Silk', stack: 20 },
  { id: 'wild', label: 'Wild Mite', stack: 20 },
  { id: 'saddlebag', label: 'Fiber Saddlebag', stack: 20 },
  { id: 'worker', label: 'Worker Mite', stack: 20 },
  { id: 'brine', label: 'Brine', stack: 20, line: 'aqueduct' },
  { id: 'paste', label: 'Nutrient Paste', stack: 20 },
  { id: 'tamed', label: 'Tamed Mite', stack: 20 },
  { id: 'solvent', label: 'Revival Solvent', stack: 20 },
  { id: 'steam', label: 'Steam', stack: 20, line: 'conduit' },
  { id: 'ampoule', label: 'Glass Ampoule', stack: 20 },
  { id: 'flask', label: 'Brine Ampoule', stack: 20 },
  { id: 'pannier', label: 'Ceramic Pannier', stack: 20 },
] as const satisfies readonly { readonly id: string; readonly label: string; readonly stack: number; readonly line?: 'aqueduct' | 'conduit' }[];

export type GoodId = (typeof GOODS)[number]['id'];
/** What is laid to bring a good from one building to another. Brine and steam only flow: neither Rocky nor mites can carry them. */
export const lineFor = (id: GoodId): LineKind => GOODS.flatMap((g) => (g.id === id && 'line' in g ? [g.line] : []))[0] ?? 'track';
export const isFluid = (id: GoodId): boolean => lineFor(id) !== 'track';
/** What mites and tracks can hold to eat. */
export type FoodId = 'peat' | 'paste';
export type Goods = Readonly<Partial<Record<GoodId, number>>>;

export type DiscoveryId = 'kiln' | 'mites' | 'fluids' | 'revival' | 'capping' | 'glass' | 'routing' | 'deep' | 'pannier';
export type BuildingKind = 'lab' | 'stockpile' | 'kiln' | 'grinder' | 'rig' | 'harvester' | 'loom' | 'wheel' | 'vat' | 'nursery' | 'cap' | 'furnace' | 'cistern';
export type FindKind = 'basalt' | 'quartz' | 'grove' | 'burrow' | 'rift' | 'brine';
/** What lies under a building or beside it. `shore` is bare ground next to brine. */
export type Place = FindKind | 'shore';

export interface Recipe {
  readonly id: string;
  /** `hand`: Rocky makes it wherever Rocky stands. */
  readonly madeIn: 'hand' | BuildingKind;
  /** If the name of what it makes does not tell it from another recipe there. */
  readonly label?: string;
  readonly needs: Goods;
  readonly gives: Goods;
  readonly ms: number;
  /** Only where the building has this under it or beside it. */
  readonly at?: Place;
  /** The discovery that it waits for, if the building can come earlier. */
  readonly after?: DiscoveryId;
  /** One Peat keeps it going for FUEL_ROUNDS rounds. */
  readonly isFuelled?: true;
  /** Its Peat only heats it, so steam does instead (D87), as for all that is fuelled. */
  readonly burns?: true;
  /** One is enough for the whole game: the machine takes goods for one round, and it is no choice once the second Rocky is free (D81). */
  readonly isOnce?: true;
}

export const RECIPES: readonly Recipe[] = [
  { id: 'block', madeIn: 'hand', needs: { basalt: 1 }, gives: { block: 1 }, ms: 1600 },
  { id: 'cord', madeIn: 'hand', needs: { peat: 2 }, gives: { cord: 1 }, ms: 1600 },
  { id: 'silk-cord', madeIn: 'hand', needs: { silk: 2 }, gives: { cord: 1 }, ms: 1600 },
  { id: 'grit', madeIn: 'hand', needs: { quartz: 1 }, gives: { grit: 1 }, ms: 2400 },
  { id: 'grind', madeIn: 'grinder', needs: { quartz: 1 }, gives: { grit: 2 }, ms: 3000 },
  { id: 'cut-block', madeIn: 'grinder', needs: { basalt: 1 }, gives: { block: 2 }, ms: 3000 },
  { id: 'brick', madeIn: 'kiln', needs: { clay: 2, peat: 1 }, gives: { brick: 2 }, ms: 6000, burns: true },
  { id: 'sealant', madeIn: 'kiln', needs: { resin: 2 }, gives: { sealant: 1 }, ms: 4000, isFuelled: true },
  { id: 'dig-basalt', madeIn: 'rig', at: 'basalt', needs: {}, gives: { basalt: 1 }, ms: 3000, isFuelled: true },
  { id: 'dig-quartz', madeIn: 'rig', at: 'quartz', needs: {}, gives: { quartz: 1 }, ms: 3000, isFuelled: true },
  { id: 'dig-clay', madeIn: 'rig', at: 'shore', needs: {}, gives: { clay: 1 }, ms: 3000, isFuelled: true },
  // It burns a little of what it digs.
  { id: 'dig-peat', madeIn: 'rig', at: 'grove', needs: {}, gives: { peat: 1 }, ms: 3000 },
  { id: 'catch', madeIn: 'harvester', at: 'burrow', needs: {}, gives: { wild: 1 }, ms: 15_000 },
  { id: 'spin', madeIn: 'harvester', at: 'burrow', needs: {}, gives: { silk: 1 }, ms: 3000 },
  { id: 'tap', madeIn: 'harvester', at: 'grove', needs: {}, gives: { resin: 1 }, ms: 3000 },
  { id: 'cut', madeIn: 'harvester', at: 'grove', needs: {}, gives: { peat: 1 }, ms: 3000 },
  { id: 'sew', madeIn: 'loom', needs: { cord: 3 }, gives: { saddlebag: 1 }, ms: 6000 },
  { id: 'harness', madeIn: 'loom', needs: { wild: 1, saddlebag: 1 }, gives: { worker: 1 }, ms: 6000 },
  { id: 'harness-tamed', madeIn: 'loom', label: 'Worker from a Tamed Mite', after: 'fluids', needs: { tamed: 1, saddlebag: 1 }, gives: { worker: 1 }, ms: 6000 },
  { id: 'loom-cord', madeIn: 'loom', label: 'Cord from Silk', needs: { silk: 2 }, gives: { cord: 2 }, ms: 4000 },
  { id: 'loom-cord-peat', madeIn: 'loom', label: 'Cord from Peat', needs: { peat: 2 }, gives: { cord: 2 }, ms: 4000 },
  { id: 'scoop', madeIn: 'wheel', at: 'shore', needs: {}, gives: { brine: 1 }, ms: 3000 },
  { id: 'paste', madeIn: 'vat', needs: { peat: 1, brine: 1 }, gives: { paste: 2 }, ms: 6000 },
  { id: 'solvent', madeIn: 'vat', after: 'revival', needs: { paste: 5, sealant: 4 }, gives: { solvent: 1 }, ms: 10_000, isOnce: true },
  { id: 'breed', madeIn: 'nursery', needs: { wild: 1, paste: 3 }, gives: { tamed: 3 }, ms: 15_000 },
  // Enough for four Kilns that fire bricks.
  { id: 'vent', madeIn: 'cap', at: 'rift', needs: {}, gives: { steam: 1 }, ms: 1500 },
  { id: 'blow', madeIn: 'furnace', needs: { grit: 2 }, gives: { ampoule: 1 }, ms: 6000, isFuelled: true },
  { id: 'fill-ampoule', madeIn: 'cistern', label: 'Fill ampoules', needs: { ampoule: 1, brine: 4 }, gives: { flask: 1 }, ms: 2000 },
  { id: 'empty-ampoule', madeIn: 'cistern', label: 'Empty ampoules', needs: { flask: 1 }, gives: { brine: 4, ampoule: 1 }, ms: 2000 },
  { id: 'pannier', madeIn: 'loom', after: 'pannier', needs: { brick: 2, cord: 2 }, gives: { pannier: 1 }, ms: 6000 },
];

export interface BuildingDef {
  readonly id: BuildingKind;
  readonly label: string;
  readonly about: string;
  readonly cost: Goods;
  readonly buildMs: number;
  /** Null can be built from the start. */
  readonly after: DiscoveryId | null;
  /** Where it works: with the right find under it, or beside it. Others stand on any bare ground. */
  readonly works?: 'on' | 'beside';
  /** It covers two tiles: goods go in at one end and come out at the other (D76). */
  readonly isLong?: true;
  /** It runs only when it is worked: by so many Worker Mites for full speed, or by Rocky (D76). */
  readonly places?: number;
  /** Where it stands, in words. */
  readonly stands?: string;
}

export const BUILDINGS: readonly BuildingDef[] = [
  { id: 'lab', label: 'Research Lab', about: 'Turns goods into discoveries.', cost: { block: 10 }, buildMs: 10_000, after: null },
  { id: 'stockpile', label: 'Stockpile', about: 'Holds one good. It trades without a track with a Rig or Harvester that it touches, and with the ends of a Kiln or Loom.', cost: { block: 5 }, buildMs: 10_000, after: null },
  { id: 'kiln', label: 'Kiln', about: 'Fires bricks from clay, or boils resin into sealant.', cost: { block: 10, cord: 5 }, buildMs: 15_000, after: 'kiln', isLong: true, places: 2 },
  { id: 'grinder', label: 'Grinder', about: 'Makes grit from quartz, or blocks from basalt, twice as much as by hand.', cost: { block: 10, cord: 2 }, buildMs: 15_000, after: 'kiln' },
  { id: 'rig', label: 'Thumper-Chisel Rig', about: 'Digs basalt, quartz, clay or peat. Stands on the find, or on the shore.', cost: { grit: 4, brick: 8, cord: 2 }, buildMs: 20_000, after: 'mites', places: 1, works: 'on', stands: 'on basalt, quartz, a grove or the clay shore' },
  { id: 'harvester', label: 'Bio-Harvester', about: 'Beside a burrow it catches wild mites or spins silk. Beside a grove it gives resin or peat.', cost: { brick: 6, cord: 4 }, buildMs: 20_000, after: 'mites', places: 1, works: 'beside', stands: 'beside a burrow or a grove' },
  { id: 'loom', label: 'Harness Loom', about: 'Spins cord, sews saddlebags, and puts them on mites.', cost: { brick: 10, cord: 5 }, buildMs: 20_000, after: 'mites', isLong: true, places: 2 },
  { id: 'wheel', label: 'Brine Scoop-Wheel', about: 'Lifts brine out of the pool, for two Fungal Vats. Stands on the shore.', cost: { brick: 8, sealant: 4 }, buildMs: 25_000, after: 'fluids', works: 'on', stands: 'on the shore of the brine pool' },
  { id: 'vat', label: 'Fungal Vat', about: 'Grows Nutrient Paste from peat and brine. Mites that eat it walk at full speed.', cost: { brick: 10, sealant: 4 }, buildMs: 25_000, after: 'fluids' },
  { id: 'nursery', label: 'Mite Nursery', about: 'Turns one wild mite and some paste into three tamed ones.', cost: { brick: 10, sealant: 4 }, buildMs: 25_000, after: 'fluids' },
  { id: 'cap', label: 'Geo-Rift Cap', about: 'Catches steam for four Kilns. Steam heats machines instead of Peat.', cost: { brick: 12, sealant: 6 }, buildMs: 60_000, after: 'capping', works: 'on', stands: 'on the geo-rift' },
  { id: 'furnace', label: 'Glass Furnace', about: 'Blows Glass Ampoules from Quartz Grit.', cost: { brick: 15, sealant: 5 }, buildMs: 40_000, after: 'glass', places: 1 },
  { id: 'cistern', label: 'Fluid Cistern', about: 'Fills ampoules with brine so that mites can carry it, or empties them again. Each holds 4.', cost: { brick: 8, sealant: 4 }, buildMs: 20_000, after: 'glass' },
];

export interface DiscoveryDef {
  readonly id: DiscoveryId;
  readonly label: string;
  readonly price: Goods;
  readonly ms: number;
  /** The discoveries that have to come first (D85). The tree of the page is drawn by these, never by the order of the list. */
  readonly needs: readonly DiscoveryId[];
  /** What it unlocks, in words. */
  readonly unlocks: string;
  /** Which of the two ways through the first hour it lies on, and what that gives the player (Marcin, D86). */
  readonly branch?: 'Life' | 'Heat';
  readonly gives?: string;
  /** No other discovery ever needs it. */
  readonly isOptional?: true;
  /** Not in the game yet. */
  readonly isLater?: true;
}

export const DISCOVERIES: readonly DiscoveryDef[] = [
  { id: 'kiln', label: 'Kiln Firing', needs: [], price: { block: 10, peat: 10 }, ms: 60_000, unlocks: 'Kiln, Grinder, Ceramic Brick and Resin Sealant' },
  { id: 'mites', label: 'Mite Husbandry & Extraction', needs: ['kiln'], price: { brick: 15, cord: 10 }, ms: 60_000, unlocks: 'Thumper-Chisel Rig, Bio-Harvester, Harness Loom and Stone Track' },
  { id: 'fluids', label: 'Fluid Trenching & Breeding', needs: ['mites'], branch: 'Life', gives: 'Paste makes your mites twice as fast, and breeding makes more of them.', price: { brick: 20, sealant: 10 }, ms: 60_000, unlocks: 'Brine Scoop-Wheel, Brine Aqueduct, Fungal Vat, Mite Nursery and Nutrient Paste' },
  { id: 'revival', label: 'Carapace Revival', needs: ['fluids'], branch: 'Life', gives: 'A second Rocky works beside the first.', price: { brick: 25, grit: 15, paste: 10 }, ms: 60_000, unlocks: 'Revival Solvent, which frees the second Rocky' },
  // This way may never ask for paste, tamed mites or the second Rocky, and the other one never for steam or glass.
  { id: 'capping', label: 'Rift Capping', needs: ['mites'], branch: 'Heat', gives: 'Steam from the rift drives machines instead of Peat.', price: { brick: 30, sealant: 20, grit: 15 }, ms: 60_000, unlocks: 'Geo-Rift Cap and Steam Conduit' },
  { id: 'glass', label: 'Crude Glassblowing', needs: ['capping'], branch: 'Heat', gives: 'Glass Ampoules let mites carry brine.', price: { grit: 25, brick: 20, sealant: 15 }, ms: 60_000, unlocks: 'Glass Furnace, Fluid Cistern and Glass Ampoule' },
  { id: 'routing', label: 'Acoustic Routing', needs: ['revival', 'glass'], price: { ampoule: 35, brick: 30, grit: 25 }, ms: 60_000, unlocks: 'Chime Splitter and the first stage of the Spire', isLater: true },
  { id: 'deep', label: 'Deep Stockpile', needs: ['kiln'], price: { brick: 15 }, ms: 60_000, unlocks: 'Deeper Stockpiles, which hold 400 instead of 200', isOptional: true },
  { id: 'pannier', label: 'Ceramic Pannier', needs: ['mites'], price: { brick: 25, cord: 10 }, ms: 60_000, unlocks: 'Ceramic Pannier, with which a mite on a track carries 5 instead of 2', isOptional: true },
];

export interface FindDef {
  readonly label: string;
  readonly about: string;
  /** What Rocky gathers here by hand. It never runs out. */
  readonly gives: readonly GoodId[];
  /** Rocky cannot step on it. */
  readonly blocks?: true;
  /** What Rocky gathers on bare ground next to it. */
  readonly shoreGives?: GoodId;
}

export const FINDS: Readonly<Record<FindKind, FindDef>> = {
  basalt: { label: 'Basalt outcrop', about: 'Rocky breaks basalt here. It never runs out.', gives: ['basalt'] },
  quartz: { label: 'Quartz field', about: 'Crystals stick out of the ground. They never run out.', gives: ['quartz'] },
  grove: { label: 'Peat and resin grove', about: 'Peat in the ground, resin on the old stumps. Neither runs out.', gives: ['peat', 'resin'] },
  burrow: { label: 'Mite burrow', about: 'Wild mites live in there. A Bio-Harvester beside it catches them.', gives: [] },
  rift: { label: 'Geo-rift', about: 'Heat rises from the crack. A Geo-Rift Cap makes steam of it.', gives: [], blocks: true },
  brine: { label: 'Brine pool', about: 'Too deep to walk through. Clay lies along its shore.', gives: [], blocks: true, shoreGives: 'clay' },
};

/** The first land is a hexagon with this many tiles along each side: 271 in all (D89). The Spire stands right outside. */
export const LAND_SIDE = 10;
/**
 * The base is the signal (Marcin, D90): every building and every tile of a line carries it `range` tiles far. Rocky can go `past`
 * tiles beyond, and each of them takes `slower` percent longer than the one before. `sight` is how far beyond one can see.
 */
export const SIGNAL = { range: 10, past: 5, slower: 40, sight: 10 };
/**
 * Groups of finds beyond the first land (D90), one at most in each square of `cell` tiles, and none within `from` of the start.
 * `chance` is in percent. It falls by one for each tile of distance, down to `least`, and groups grow by their own size every `grows` tiles.
 */
export const FURTHER = { from: 19, cell: 14, margin: 2, chance: 80, least: 25, grows: 25, most: 30 };
/** The Resonance Spire covers this tile and the six around it. */
export const SPIRE: Axial = { q: 11, r: -5 };

export const PACK_SLOTS = 6;
/** Rocky takes so much from a find in one job. */
export const GATHER_COUNT = 20;
export const GATHER_MS = 1250;
/** One step from tile to tile. */
export const STEP_MS = 600;
/** Putting things down or taking them up. */
export const HANDLE_MS = 500;
export const REMOVE_MS = 3000;
/** Pouring the Revival Solvent over the shell of the second Rocky (D81). */
export const REVIVE_MS = 5000;
/** A Rocky without orders, this close to where the other one builds, makes the work twice as fast. */
export const HELP_RANGE = 2;
export const STOCKPILE_ROOM = 200;
/** Of one that Rocky made deeper, what that costs, and how long it takes (D88). */
export const DEEP_ROOM = 400;
export const DEEP_COST: Goods = { brick: 5 };
export const DEEP_MS = 10_000;
/** A machine takes the goods for so many rounds. */
export const MACHINE_ROUNDS = 10;
/** A machine stops when it holds this many finished things. */
export const MACHINE_ROOM = 40;
/** What one Peat does in a machine that burns it, and how much of it fits in. */
export const FUEL_ROUNDS = 10;
export const FUEL_ROOM = 10;

/** Stone Track, for each tile, and each hopper in the walls where it ends (D74). */
export const TILE_COST: Goods = { block: 1 };
export const HOPPER_COST: Goods = { brick: 2 };
export const TRACK_MS = 2000;
/** Brine Aqueduct and Steam Conduit, for each tile (D75, D87). */
export const AQUEDUCT_COST: Goods = { brick: 1 };
/** The speed of mites that eat Peat, and of those that eat nothing, in percent of what they do with paste. */
export const PEAT_PERCENT = 50;
export const HUNGRY_PERCENT = 25;
/** One Peat, or one Nutrient Paste, feeds one mite for this long. */
export const PEAT_MS = 120_000;
export const PASTE_MS = 240_000;
/** The larder of a track, or of a crew, holds so much of each. */
export const LARDER = 20;

/** Small goals after a discovery. They block nothing. */
export const BADGES = [
  { id: 'clay', label: 'Automate Clay to Kiln', after: 'mites' },
  { id: 'crew', label: 'Crew a Kiln', after: 'mites' },
  { id: 'four', label: 'Put 4 mites on tracks or in machines', after: 'mites' },
  { id: 'store', label: 'Store 50 Ceramic Bricks', after: 'mites' },
  { id: 'paste', label: 'Feed a track with Paste', after: 'fluids' },
  { id: 'bred', label: 'Breed Tamed Mites', after: 'fluids' },
  { id: 'twelve', label: 'Put 12 mites on tracks or in machines', after: 'fluids' },
  { id: 'freed', label: 'Free the second Rocky', after: 'revival' },
  { id: 'pair', label: 'Build something with both Rockies', after: 'revival' },
  { id: 'steam', label: 'Bring steam to a machine', after: 'capping' },
  { id: 'glass', label: 'Make a Glass Ampoule', after: 'glass' },
] as const;
export type BadgeId = (typeof BADGES)[number]['id'];
export const BADGE_MITES = 4;
export const BADGE_MORE_MITES = 12;
export const BADGE_BRICKS = 50;

/** Orders that can wait at once. */
export const MAX_JOBS = 20;

export const goodDef = (id: GoodId) => GOODS.find((g) => g.id === id)!;
export const buildingDef = (id: BuildingKind) => BUILDINGS.find((b) => b.id === id)!;
export const recipeDef = (id: string) => RECIPES.find((r) => r.id === id);
export const discoveryDef = (id: DiscoveryId) => DISCOVERIES.find((d) => d.id === id)!;

/** Entries in the order of GOODS, without those that come to nothing. */
export const goodsIn = (goods: Goods): [GoodId, number][] =>
  GOODS.flatMap(({ id }): [GoodId, number][] => (goods[id] ? [[id, goods[id]]] : []));

/** One lot of goods and another, times `factor`. Entries that come to nothing are left out. */
export const plus = (a: Goods, b: Goods, factor = 1): Goods =>
  Object.fromEntries(GOODS.flatMap(({ id }) => {
    const n = (a[id] ?? 0) + (b[id] ?? 0) * factor;
    return n === 0 ? [] : [[id, n]];
  }));

/** Every good that a recipe uses up, fuel included. */
export const usesOf = ({ needs, isFuelled }: Recipe): readonly GoodId[] => goodsIn(isFuelled ? { ...needs, peat: 1 } : needs).map(([id]) => id);

/** Whether steam can heat a machine while it makes this. */
export const isHeated = ({ isFuelled, burns }: Recipe): boolean => !!(isFuelled || burns);

/** What is laid tile by tile from one building to another. */
export type LineKind = 'track' | 'aqueduct' | 'conduit';
/** `name` and `a` are its name in a sentence. `from` and `to` are where goods come from and go to. */
export const LINES: Readonly<Record<LineKind, { readonly label: string; readonly name: string; readonly a: string; readonly from: string; readonly to: string; readonly about: string; readonly after: DiscoveryId }>> = {
  track: { name: 'track', a: 'a track', from: 'one building with goods', to: 'another', label: 'Stone Track', about: 'Goes from wall to wall of two buildings. Each further tile takes one more Basalt Block. It goes underground where something is in its way, for 6 bricks.', after: 'mites' },
  aqueduct: { name: 'aqueduct', a: 'an aqueduct', from: 'a Brine Scoop-Wheel or a Cistern', to: 'a Fungal Vat or a Cistern', label: 'Brine Aqueduct', about: 'Brings brine from a Scoop-Wheel to a Fungal Vat. Each tile takes one brick. Side by side they need none. It goes underground too, for 6 bricks.', after: 'fluids' },
  conduit: { name: 'conduit', a: 'a conduit', from: 'a Geo-Rift Cap', to: 'a machine that burns Peat', label: 'Steam Conduit', about: 'Brings steam from a Geo-Rift Cap to a machine that burns Peat. Each tile takes one brick. Side by side they need none. It goes underground too, for 6 bricks.', after: 'capping' },
};
/** An underpass (D77): so many tiles at most lie underground between its two ends, and the two ends cost this much. */
export const TUNNEL_TILES = 3;
export const TUNNEL_COST: Goods = { brick: 6 };
/** So many tiles longer may a way be before a line goes underground instead. */
export const TUNNEL_DETOUR = 4;
/** The price of a line with so many tiles above the ground, and so many underpasses. A branch of a track has only one hopper of its own (D92). */
export const lineCost = (kind: LineKind, tiles: number, tunnels = 0, hoppers = 2): Goods =>
  plus(kind === 'track' ? plus(plus({}, HOPPER_COST, hoppers), TILE_COST, tiles) : plus({}, AQUEDUCT_COST, tiles), TUNNEL_COST, tunnels);

/** What `has` lacks of `needs`. */
export const lacks = (has: Goods, needs: Goods): Goods =>
  Object.fromEntries(goodsIn(needs).flatMap(([id, n]) => (n > (has[id] ?? 0) ? [[id, n - (has[id] ?? 0)]] : [])));

/** For example "3 Clay and 1 Peat". */
export const inWords = (goods: Goods): string => {
  const parts = goodsIn(goods).map(([id, n]) => `${n} ${goodDef(id).label}`);
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
};
