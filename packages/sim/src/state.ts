import type { ChannelId } from './channels.ts';
import type { ChunkCoord } from './chunk.ts';
import type { DepositId } from './deposits.ts';
import type { EcologyField } from './ecology.ts';
import type { Axial } from './hex.ts';
import type { Sides } from './ports.ts';
import type { Amounts, ResourceId } from './resources.ts';
import type { PickupMode, StructureKind } from './structures.ts';
import type { TechId } from './techs.ts';

/** A chunk of the map. Each string holds one character per hex, in localIndex order. */
export interface MapChunk extends ChunkCoord {
  /** TerrainDef.code */
  readonly terrain: string;
  /** DepositDef.code, or NO_DEPOSIT. Read it through `survey`, which knows what is unreadable. */
  readonly deposits: string;
  /** '0' under fog of war, '1' seen, '2' seen but unreadable (D16). */
  readonly seen: string;
  /** '1' if the hex belongs to the player. */
  readonly claimed: string;
}

export interface GameMap {
  readonly chunkSize: number;
  readonly chunks: readonly MapChunk[];
}

/** Why a structure ran below full speed in the last tick. */
export type StructureStatus =
  | 'idle' | 'packed' | 'running' | 'short-input' | 'output-full' | 'waste-full'
  /** No power reaches it. Building there is always allowed. */
  | 'off-grid'
  /** Its grid makes too little. */
  | 'short-power'
  /** It makes power, and its grid does not use all of it. */
  | 'spare-power';

export interface Structure {
  readonly id: number;
  readonly kind: StructureKind;
  readonly hex: Axial;
  /** What a tap draws power from (D58): the source on its hex. Null for every other building. */
  readonly source: DepositId | null;
  /** Micro-units held, one entry per slot. */
  readonly stock: Amounts;
  /** Micro-units it was bought for. Returned when it is removed, whatever the price is by then. */
  readonly paid: Amounts;
  /** Goods it could take but should not. Only a depot has a filter (D22). */
  readonly refuses: readonly ResourceId[];
  /**
   * The one good that corridors may bring (D23). Null until the first arrives, and always null for
   * structures that are not limited to one. Refunds may still leave other goods here.
   */
  readonly stores: ResourceId | null;
  /** How often it is turned by one side, 0 to 5. Always 0 if turning makes no difference (D33). */
  readonly facing: number;
  /** The six sides of storage as the player set them, null for Auto (D35). Empty for other buildings. */
  readonly forced: Sides;
  /** A corridor of it did not fit the rules when an older save was loaded, and was cut (D24, D33). Until it is linked again or the player saw it. */
  readonly cutOff: boolean;
  /** Telemetry from the last tick. Nothing in the sim reads it. */
  readonly status: StructureStatus;
  /** Share of full speed in the last tick, 0 to 1000. Ecology follows from it (D3). */
  readonly speed: number;
  /**
   * The speed it would have had with all the power it wants, 0 to 1000. Its demand for power follows
   * from this (D38). Telemetry: nothing in the sim reads it.
   */
  readonly wants: number;
  /** D2 warning: waste is backing up. Information only, it harms nothing. */
  readonly venting: boolean;
}

/**
 * `limited`: the corridor is the bottleneck. `blocked`: the far end has no room.
 * `filtered`: the far end refuses what there is, by its filter or because it stores another good.
 */
export type CorridorStatus = 'idle' | 'flowing' | 'limited' | 'blocked' | 'filtered';

/**
 * One hex of a longer corridor (D42). It takes in at one side and gives out at another, in
 * DIRECTIONS order, and joins whatever fits beside them.
 */
export interface Piece {
  readonly id: number;
  readonly hex: Axial;
  readonly in: number;
  readonly out: number;
  readonly channel: ChannelId;
  /** Index in CORRIDOR_TIERS. The slowest piece sets the speed of a line. */
  readonly tier: number;
}

/**
 * One-way link between two structures: they stand side by side, or a line of pieces joins them. Never
 * holds cargo: flow is a rate (D7). It costs nothing (D41).
 */
export interface Corridor {
  readonly id: number;
  readonly from: number;
  readonly to: number;
  readonly channel: ChannelId;
  /** Ids of its pieces, from start to end. Empty between two bays side by side. It follows from where pieces lie. */
  readonly pieces: readonly number[];
  /** Index in CORRIDOR_TIERS. */
  readonly tier: number;
  /** Telemetry from the last tick: milli-units per second. Nothing in the sim reads it. */
  readonly flow: number;
  /** What it moved in the last tick, in micro-units. Telemetry too: the map shows it as Cargo Mites (D64). */
  readonly moved: Amounts;
  readonly status: CorridorStatus;
}

/** Goods that are set aside for a job and wait to be picked up (D45). They count as gone from there. */
export interface Source {
  /** Id of the structure, or null for what a bot has in its backpack already. */
  readonly from: number | null;
  readonly resource: ResourceId;
  /** Micro-units. */
  readonly amount: number;
}

export type JobType = Job['type'];

/**
 * One thing for a bot to do. A build job passes its id on to the structure, a lay job to the piece
 * and a link job to the corridor, so that jobs in a plan can refer to things that do not exist yet.
 */
export type Job = {
  readonly id: number;
  /** Only planned: free, and not to be started yet. */
  readonly staged: boolean;
  /**
   * Micro-units it was ordered for (D18). Empty while it is only planned. All of them are in
   * `sources`, `carried` or `delivered`. Whatever is missing there was lost with its source (D45).
   */
  readonly paid: Amounts;
  /** Micro-EU paid from the bank when it was ordered. */
  readonly paidEu: number;
  /** Where the rest is still to be picked up, in that order. */
  readonly sources: readonly Source[];
  /** Micro-units in the backpack of its bot, and those already at the site (D31). */
  readonly carried: Amounts;
  readonly delivered: Amounts;
  /** Work left, set when it starts. Zero while it waits. */
  readonly remainingTicks: number;
} & (
  /** `walk` only takes the bot there: the player's right click (D65). */
  | { readonly type: 'scout' | 'signal' | 'claim' | 'gather' | 'grind' | 'walk'; readonly hex: Axial }
  | { readonly type: 'build'; readonly hex: Axial; readonly kind: StructureKind; readonly facing: number }
  | { readonly type: 'lay'; readonly hex: Axial; readonly in: number; readonly out: number; readonly channel: ChannelId }
  | { readonly type: 'relocate'; readonly structure: number; readonly hex: Axial }
  /** Only for two buildings side by side. */
  | {
      readonly type: 'link';
      readonly from: number;
      readonly to: number;
      readonly channel: ChannelId;
    }
  | { readonly type: 'upgrade'; readonly corridor: number }
  /** Brings one good to a building that takes it (D50, D55): `amount` micro-units at most, or with null all that is free. */
  | { readonly type: 'unload'; readonly structure: number; readonly resource: ResourceId; readonly amount: number | null }
  /** Takes one good from a building onto the robot (D55). What it is to take is set aside in `sources`. */
  | { readonly type: 'load'; readonly structure: number; readonly resource: ResourceId }
  | { readonly type: 'retool' }
);

export interface Bot {
  readonly hex: Axial;
  /** The neighbour it is stepping onto. */
  readonly next: Axial | null;
  /** Ticks spent on that step so far. */
  readonly stepTicks: number;
  /** The longest a step may take on this trip, or null if only the ground decides. */
  readonly maxStepTicks: number | null;
  /** Time that did not fill a whole job tick yet. */
  readonly spareMs: number;
  /** What it is working on. */
  readonly job: Job | null;
  /** Micro-units in its backpack that belong to no job: made or gathered by hand, or left from a cancelled one. They stay there (D50). */
  readonly cargo: Amounts;
}

/** Plain JSON data only: no classes, Maps, functions or undefined. */
export interface SimState {
  /** Ticks completed. */
  readonly tick: number;
  /** Simulated time in whole milliseconds. Integers avoid float drift. */
  readonly elapsedMs: number;
  readonly nextId: number;
  readonly map: GameMap;
  /** Milli-points per hex, one list per chunk of the map in its order (D8). */
  readonly ecology: EcologyField;
  /** In id order. */
  readonly structures: readonly Structure[];
  /** Pieces of longer corridors, in id order. */
  readonly pieces: readonly Piece[];
  /** In id order. */
  readonly corridors: readonly Corridor[];
  /** Pairs of buildings side by side that the player unlinked, the lower id first. Turning one never links them again (D61). */
  readonly unlinked: readonly (readonly [number, number])[];
  readonly bots: readonly Bot[];
  /** Jobs no bot has started, in order. */
  readonly jobs: readonly Job[];
  /** Index in TOOL_TIERS. */
  readonly tooling: number;
  readonly expansion: {
    /**
     * How many hexes the player has claimed since the start. This only ever goes up, so nothing
     * the player does makes expansion cheaper again (D15).
     */
    readonly claims: number;
    /** Micro-EU in the bank, shared by the whole base. It does not depend on any depot (D22). */
    readonly bankedEu: number;
  };
  /** "Allow Build Pickup" for each type of building, where the player has set it (D45). */
  readonly pickup: Readonly<Partial<Record<StructureKind, PickupMode>>>;
  /** Unlocked technologies. */
  readonly techs: readonly TechId[];
  /** What the Studios work on, and the Components in micro-units that each unfinished technology has used up (D54). */
  readonly research: { readonly active: TechId | null; readonly progress: Readonly<Partial<Record<TechId, number>>> };
}
