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
] as const satisfies readonly { readonly id: string; readonly label: string; readonly stack: number }[];

export type GoodId = (typeof GOODS)[number]['id'];
export type Goods = Readonly<Partial<Record<GoodId, number>>>;

export type DiscoveryId = 'kiln' | 'mites';
export type BuildingKind = 'lab' | 'stockpile' | 'kiln' | 'grinder';

export interface Recipe {
  readonly id: string;
  /** `hand`: Rocky makes it wherever Rocky stands. */
  readonly madeIn: 'hand' | BuildingKind;
  readonly needs: Goods;
  readonly gives: Goods;
  readonly ms: number;
}

export const RECIPES: readonly Recipe[] = [
  { id: 'block', madeIn: 'hand', needs: { basalt: 1 }, gives: { block: 1 }, ms: 2000 },
  { id: 'cord', madeIn: 'hand', needs: { peat: 2 }, gives: { cord: 1 }, ms: 2000 },
  { id: 'grit', madeIn: 'hand', needs: { quartz: 1 }, gives: { grit: 1 }, ms: 3000 },
  { id: 'grind', madeIn: 'grinder', needs: { quartz: 1 }, gives: { grit: 2 }, ms: 3000 },
  { id: 'brick', madeIn: 'kiln', needs: { clay: 2, peat: 1 }, gives: { brick: 2 }, ms: 6000 },
  { id: 'sealant', madeIn: 'kiln', needs: { resin: 2 }, gives: { sealant: 1 }, ms: 4000 },
];

export interface BuildingDef {
  readonly id: BuildingKind;
  readonly label: string;
  readonly about: string;
  readonly cost: Goods;
  readonly buildMs: number;
  /** Null can be built from the start. */
  readonly after: DiscoveryId | null;
}

export const BUILDINGS: readonly BuildingDef[] = [
  { id: 'lab', label: 'Research Lab', about: 'Turns goods into discoveries.', cost: { block: 10 }, buildMs: 10_000, after: null },
  { id: 'stockpile', label: 'Stockpile', about: 'Holds 200 of one good.', cost: { block: 5 }, buildMs: 10_000, after: null },
  { id: 'kiln', label: 'Kiln', about: 'Fires bricks from clay, or boils resin into sealant.', cost: { block: 10, cord: 5 }, buildMs: 15_000, after: 'kiln' },
  { id: 'grinder', label: 'Grinder', about: 'Makes twice as much grit as grinding by hand.', cost: { block: 10, cord: 2 }, buildMs: 15_000, after: 'kiln' },
];

export interface DiscoveryDef {
  readonly id: DiscoveryId;
  readonly label: string;
  readonly price: Goods;
  readonly ms: number;
  /** What it unlocks, in words. */
  readonly unlocks: string;
  /** Not in the game yet. It shows as the next goal. */
  readonly isLater?: true;
}

export const DISCOVERIES: readonly DiscoveryDef[] = [
  { id: 'kiln', label: 'Kiln Firing', price: { block: 10, peat: 10 }, ms: 60_000, unlocks: 'Kiln, Grinder, Ceramic Brick and Resin Sealant' },
  { id: 'mites', label: 'Mite Husbandry & Extraction', price: { brick: 15, cord: 10 }, ms: 60_000, unlocks: 'Digging machines, tracks and the first Worker Mites', isLater: true },
];

export type FindKind = 'basalt' | 'quartz' | 'grove' | 'burrow' | 'rift' | 'brine';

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
  burrow: { label: 'Mite burrow', about: 'Something moves in there. It needs the discovery of Mite Husbandry.', gives: [] },
  rift: { label: 'Geo-rift', about: 'Heat rises from the crack. It needs a later discovery.', gives: [], blocks: true },
  brine: { label: 'Brine pool', about: 'Too deep to walk through. Clay lies along its shore.', gives: [], blocks: true, shoreGives: 'clay' },
};

/** The first land is a hexagon with this many tiles along each side: 91 in all. */
export const LAND_SIDE = 6;
/** The Resonance Spire covers this tile and the six around it. */
export const SPIRE: Axial = { q: 8, r: -4 };

export const PACK_SLOTS = 6;
/** Rocky takes so much from a find in one job. */
export const GATHER_COUNT = 20;
export const GATHER_MS = 1250;
/** One step from tile to tile. */
export const STEP_MS = 600;
/** Putting things down or taking them up. */
export const HANDLE_MS = 500;
export const REMOVE_MS = 3000;
export const STOCKPILE_ROOM = 200;
/** A machine takes the goods for so many rounds. */
export const MACHINE_ROUNDS = 10;
/** A machine stops when it holds this many finished things. */
export const MACHINE_ROOM = 40;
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

/** What `has` lacks of `needs`. */
export const lacks = (has: Goods, needs: Goods): Goods =>
  Object.fromEntries(goodsIn(needs).flatMap(([id, n]) => (n > (has[id] ?? 0) ? [[id, n - (has[id] ?? 0)]] : [])));

/** For example "3 Clay and 1 Peat". */
export const inWords = (goods: Goods): string => {
  const parts = goodsIn(goods).map(([id, n]) => `${n} ${goodDef(id).label}`);
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
};
