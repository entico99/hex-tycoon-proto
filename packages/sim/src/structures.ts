import type { TapKind } from './deposits.ts';
import { EU_VALUES } from './eu.ts';
import { RESOURCES, scaleAmounts, type Amounts, type ResourceId } from './resources.ts';
import type { TechId } from './techs.ts';
import type { TerrainId } from './terrain.ts';

/** Room for one resource. Corridors deliver only what is accepted and take only what is offered. */
export interface Slot {
  readonly resource: ResourceId;
  /** Whole units. */
  readonly capacity: number;
  readonly accepts: boolean;
  readonly offers: boolean;
  /** Slow loss to the environment, in milli-units per second (D11). */
  readonly absorption?: number;
  /** A full slot raises the overflow/venting warning (D2). */
  readonly warnsWhenFull?: boolean;
  /** The structure cannot be removed until this slot is empty (D14). */
  readonly blocksRemoval?: boolean;
}

/**
 * What a building is to robots that fetch goods for construction (D45), in the order they prefer.
 * `storage`: everything it holds. `buffer`: a machine that gives only what it has made, never its
 * input. Without a role nothing is ever fetched there.
 */
export const PICKUP_ROLES = ['storage', 'buffer'] as const;
export type PickupRole = (typeof PICKUP_ROLES)[number];

/** How the player set the switch of a type of building (D45). Anything not set is `allow`. */
export const PICKUP_MODES = ['allow', 'block'] as const;
export type PickupMode = (typeof PICKUP_MODES)[number];

/** Which way goods pass a side of a building. */
export type PortWay = 'in' | 'out';

export interface StructureDef {
  readonly id: string;
  readonly label: string;
  /** Whole units, set aside at their sources when it is ordered (D45). No building is free (D46). */
  readonly cost: Amounts;
  /** Job ticks to build it, before tools. */
  readonly buildTicks: number;
  /** The technology it takes to build one. */
  readonly tech?: TechId;
  /** Terrain it can stand on. Left out means any but water. */
  readonly terrain?: readonly TerrainId[];
  /** What has to be researched before it can stand on some of that terrain (D67). */
  readonly terrainTech?: Partial<Readonly<Record<TerrainId, TechId>>>;
  /** Terrain that has to be on a hex beside it, where the player has seen it. */
  readonly beside?: TerrainId;
  readonly slots: readonly Slot[];
  /** Milli-units per second at full speed. */
  readonly recipe?: { readonly consumes: Amounts; readonly produces: Amounts };
  /**
   * Its part in a power grid (D25), in milli-units per second at full speed. A structure makes or
   * uses power, or hands it on to everything within `range` hexes.
   */
  readonly power?: { readonly makes?: number; readonly uses?: number; readonly range?: number };
  /** It stands only on such a source of power, and makes what the source gives (D58). */
  readonly taps?: TapKind;
  /** Milli-points per second that it changes the ecology of its hex at full speed (D3). */
  readonly ecology?: number;
  /**
   * The six sides in DIRECTIONS order, before it is turned (D33, D62): south-east, north-east, north,
   * north-west, south-west, south. A side with 'none' is a plain wall. Left out if every side can be
   * used: storage, and buildings that only take in or only give out.
   */
  readonly sides?: readonly (PortWay | 'none')[];
  /** It gives to one building only (D37). */
  readonly singleOut?: boolean;
  /** Ids of the only buildings that auto-connect lets give to this one (D36). Left out if any may. */
  readonly autoFrom?: readonly string[];
  /** Storage: it is where goods are given back, and the stock bar counts what it holds. */
  readonly bank?: boolean;
  readonly pickup?: PickupRole;
  /** Corridors fill it with one good only: the first to arrive, or the player's choice (D23). */
  readonly singleItem?: boolean;
  /**
   * A hub (D32): all its goods share this many slots, one stack each. It moves only while it is empty.
   */
  readonly storageSlots?: number;
  /**
   * A Junction: goods only pass through it, so corridors can join and split there. It goes on top of a
   * laid piece (D63). It joins up to `branches` corridors into one, or splits one into as many (D67).
   */
  readonly relay?: { readonly branches: number };
  /** Whatever arrives becomes EU in the same tick (D22). It never holds goods. */
  readonly convertsToEu?: boolean;
  /** A Studio: it uses up Components for the technology that the player picked, and only for that (D54). */
  readonly opensResearch?: boolean;
}

/** D11, D26: the slow trickle in neutral land, a fifth of what a busy Grinder makes. */
export const WASTE_ABSORPTION = 100;

const HUB_SLOTS = 6;

/** What a Junction holds of a good on its way: enough for three full Trunks at a tick of 250 ms. */
const JUNCTION_ROOM = 20;

/** As many as a backpack has (D48). It still keeps to one good. */
export const YARD_SLOTS = 4;

const yardRoom = (good: ResourceId) => YARD_SLOTS * RESOURCES.find((r) => r.id === good)!.stack;

/** In at the top and the two walls beside it, out at the bottom and the two beside that, as in its picture (D62). */
const TOP_TO_BOTTOM = ['out', 'in', 'in', 'in', 'out', 'out'] as const;
/** One way out, at the bottom (D62). */
const BOTTOM_OUT = ['none', 'none', 'none', 'none', 'none', 'out'] as const;
/** One way in, at the top (D67). */
const TOP_IN = ['none', 'none', 'in', 'none', 'none', 'none'] as const;
/** In at the top and at the bottom across from it, and one way out beside the bottom (D67). */
const TOP_AND_BOTTOM_IN = ['out', 'none', 'in', 'none', 'none', 'in'] as const;

/**
 * All numbers are placeholders for balancing. Scrap only pays for what leads up to the Grinder.
 * Everything after it costs Components (D29).
 */
export const STRUCTURES = [
  {
    id: 'extractor',
    label: 'Salvage Extractor',
    cost: { scrap: 20 }, // one trip of gathering by hand, so a base can always start again (D46)
    buildTicks: 20,
    terrain: ['scrap', 'rock'], // on rock it gives the same Scrap (D53, D67)
    terrainTech: { rock: 'basalt-extractor' },
    slots: [{ resource: 'scrap', capacity: 20, accepts: false, offers: true }],
    recipe: { consumes: {}, produces: { scrap: 2000 } },
    power: { uses: 1000 },
    sides: BOTTOM_OUT,
    singleOut: true,
    pickup: 'buffer',
  },
  {
    id: 'smelter',
    label: 'Grinder', // the id is older than the name, and saves use it (D29)
    cost: { scrap: 30 },
    buildTicks: 40,
    slots: [
      { resource: 'scrap', capacity: 20, accepts: true, offers: false },
      { resource: 'metal', capacity: 20, accepts: false, offers: true },
      {
        resource: 'slag', capacity: 30, accepts: false, offers: true,
        absorption: WASTE_ABSORPTION, warnsWhenFull: true, blocksRemoval: true,
      },
    ],
    recipe: { consumes: { scrap: 2000 }, produces: { metal: 1000, slag: 500 } },
    sides: TOP_TO_BOTTOM,
    power: { uses: 1500 },
    ecology: -600,
    pickup: 'buffer',
  },
  {
    id: 'yard',
    label: 'Storage Yard',
    cost: { scrap: 20 },
    buildTicks: 30,
    slots: [
      { resource: 'scrap', capacity: yardRoom('scrap'), accepts: true, offers: true },
      { resource: 'metal', capacity: yardRoom('metal'), accepts: true, offers: true },
    ],
    bank: true,
    pickup: 'storage',
    singleItem: true,
  },
  {
    // Waste stays in it as it is, and leaves only by corridor.
    id: 'hub',
    label: 'Supply Depot',
    cost: { metal: 25 },
    buildTicks: 40,
    slots: RESOURCES.filter((r) => r.channel !== 'fluids').map(({ id, channel, stack }) => ({
      resource: id, capacity: HUB_SLOTS * stack, accepts: true, offers: true,
      blocksRemoval: channel === 'waste',
    })),
    bank: true,
    pickup: 'storage',
    storageSlots: HUB_SLOTS,
  },
  {
    // One clears what 3 Grinders make (D60), but has a single way in, so their waste has to be joined
    // first (D67). Without it, or without power, waste still clears by absorption (D11).
    id: 'processor',
    label: 'Basic Waste Processor',
    cost: { metal: 5 },
    buildTicks: 30,
    slots: [
      {
        resource: 'slag', capacity: 60, accepts: true, offers: false,
        absorption: WASTE_ABSORPTION, blocksRemoval: true,
      },
    ],
    recipe: { consumes: { slag: 1500 }, produces: {} },
    sides: TOP_IN,
    power: { uses: 500 },
  },
  {
    id: 'depot',
    label: 'Exploration Depot',
    cost: { scrap: 20 },
    buildTicks: 40,
    // Capacity only limits what can arrive in one tick. Any corridor brings far less.
    slots: EU_VALUES.map(({ resource }) => ({
      resource, capacity: 1000, accepts: true, offers: false,
    })),
    convertsToEu: true,
    autoFrom: ['smelter'],
  },
  {
    // Crude riveted plates over a heat vent. It is where all power starts, so it needs no discovery, and
    // no Components (D58). How much it gives is up to the vent: see `source` in deposits.ts.
    id: 'clamp',
    label: 'Vent Clamp',
    cost: { scrap: 40 },
    buildTicks: 40,
    slots: [],
    recipe: { consumes: {}, produces: {} },
    taps: 'vent',
    power: { range: 2 },
  },
  {
    id: 'pylon',
    label: 'Power Pylon',
    cost: { metal: 5 },
    buildTicks: 20,
    tech: 'power-network',
    slots: [],
    power: { range: 2 },
  },
  {
    id: 'pump',
    label: 'Water Pump',
    cost: { metal: 10 },
    buildTicks: 30,
    beside: 'water',
    slots: [{ resource: 'water', capacity: 20, accepts: false, offers: true }],
    recipe: { consumes: {}, produces: { water: 2000 } },
    sides: BOTTOM_OUT,
    singleOut: true,
    power: { uses: 1000 },
  },
  {
    // One of them keeps up with one Grinder. Much less Scrap comes back than the Grinder took.
    id: 'recycler',
    label: 'Recycler',
    cost: { metal: 20 },
    buildTicks: 40,
    slots: [
      {
        resource: 'slag', capacity: 30, accepts: true, offers: false,
        absorption: WASTE_ABSORPTION, blocksRemoval: true,
      },
      { resource: 'water', capacity: 20, accepts: true, offers: false },
      { resource: 'scrap', capacity: 20, accepts: false, offers: true },
    ],
    recipe: { consumes: { slag: 500, water: 1000 }, produces: { scrap: 250 } },
    sides: TOP_AND_BOTTOM_IN,
    power: { uses: 1000 },
    pickup: 'buffer',
  },
  {
    id: 'wetland',
    label: 'Wetland',
    cost: { metal: 10 },
    buildTicks: 40,
    slots: [{ resource: 'water', capacity: 20, accepts: true, offers: false }],
    recipe: { consumes: { water: 1000 }, produces: {} },
    ecology: 1500,
  },
  {
    // Works only on a technology that the player picked (D54).
    id: 'studio',
    label: 'Research Studio',
    cost: { metal: 10 },
    buildTicks: 40,
    slots: [{ resource: 'metal', capacity: 20, accepts: true, offers: false }],
    recipe: { consumes: { metal: 1000 }, produces: {} },
    power: { uses: 1000 },
    autoFrom: ['smelter'], // like the Exploration Depot: from storage only if the player links it
    opensResearch: true,
  },
  {
    // The tap of a crystal seam: no fuel, no waste and no corridors (D30, D58).
    id: 'focus',
    label: 'Crystal Focus',
    cost: { metal: 15 },
    buildTicks: 40,
    tech: 'crystal-harness',
    slots: [],
    recipe: { consumes: {}, produces: {} },
    taps: 'seam',
    // `makes` is for one in an older save, which stands on no seam.
    power: { makes: 2000, range: 2 },
  },
  {
    // Has no numbers of its own: what goes through is up to the corridors on it (D63).
    id: 'junction',
    label: 'Junction',
    cost: { metal: 2 },
    buildTicks: 10,
    tech: 'logistic-channel',
    slots: RESOURCES.map(({ id, channel }) => ({
      resource: id, capacity: JUNCTION_ROOM, accepts: true, offers: true, blocksRemoval: channel === 'waste',
    })),
    relay: { branches: 2 },
  },
] as const satisfies readonly StructureDef[];

export type StructureKind = (typeof STRUCTURES)[number]['id'];

const byId = new Map<string, StructureDef & { readonly id: StructureKind }>(
  STRUCTURES.map((s) => [s.id, s]),
);

export const isStructureKind = (id: unknown): id is StructureKind =>
  typeof id === 'string' && byId.has(id);

export const structureDef = (kind: StructureKind) => byId.get(kind)!;

/** What research changes about buildings, in whole percent of the numbers above (D51). */
interface Improvement {
  readonly tech: TechId;
  /** The building whose whole recipe runs faster. */
  readonly recipe?: { readonly kind: StructureKind; readonly percent: number };
  /** How fast every building loses waste by itself (D11). */
  readonly absorption?: number;
}

export const IMPROVEMENTS: readonly Improvement[] = [
  { tech: 'waste-relief', recipe: { kind: 'processor', percent: 200 }, absorption: 150 },
];

const absorbs = (kind: StructureKind) => structureDef(kind).slots.some((s) => s.absorption);

const improves = ({ recipe, absorption }: Improvement, kind: StructureKind): boolean =>
  recipe?.kind === kind || (absorption !== undefined && absorbs(kind));

const improved = new Map<string, StructureDef>();

/** A building's data with what was researched. Its rates come from here, never from `structureDef` (D51). */
export function workDef(kind: StructureKind, techs: readonly TechId[]): StructureDef {
  const active = IMPROVEMENTS.filter((i) => techs.includes(i.tech) && improves(i, kind));
  if (active.length === 0) return structureDef(kind);
  const key = [kind, ...active.map((i) => i.tech)].join();
  let def = improved.get(key);
  if (!def) {
    def = structureDef(kind);
    for (const { recipe, absorption } of active) {
      const faster = (amounts: Amounts) => scaleAmounts(amounts, recipe!.percent / 100);
      def = {
        ...def,
        ...(recipe?.kind === kind && def.recipe ? { recipe: { consumes: faster(def.recipe.consumes), produces: faster(def.recipe.produces) } } : {}),
        ...(absorption ? {
          slots: def.slots.map((s) => (s.absorption ? { ...s, absorption: (s.absorption * absorption) / 100 } : s)),
        } : {}),
      };
    }
    improved.set(key, def);
  }
  return def;
}
