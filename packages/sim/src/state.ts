import type { ChannelId } from './channels.ts';
import type { ChunkCoord } from './chunk.ts';
import type { Axial } from './hex.ts';
import type { Amounts } from './resources.ts';
import type { StructureKind } from './structures.ts';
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
export type StructureStatus = 'idle' | 'running' | 'short-input' | 'output-full' | 'waste-full';

export interface Structure {
  readonly id: number;
  readonly kind: StructureKind;
  readonly hex: Axial;
  /** Micro-units held, one entry per slot. */
  readonly stock: Amounts;
  /** Micro-units it was bought for. Returned when it is removed, whatever the price is by then. */
  readonly paid: Amounts;
  /** Telemetry from the last tick. Nothing in the sim reads it. */
  readonly status: StructureStatus;
  /** Share of full speed in the last tick, 0 to 1000. */
  readonly speed: number;
  /** D2 warning: waste is backing up. Information only, it harms nothing. */
  readonly venting: boolean;
}

/** `limited`: the corridor is the bottleneck. `blocked`: the far end has no room. */
export type CorridorStatus = 'idle' | 'flowing' | 'limited' | 'blocked';

/** One-way link between two structures. Never holds cargo: flow is a rate (D7). */
export interface Corridor {
  readonly id: number;
  readonly from: number;
  readonly to: number;
  readonly channel: ChannelId;
  /** Index in CORRIDOR_TIERS. */
  readonly tier: number;
  /** Telemetry from the last tick: milli-units per second. Nothing in the sim reads it. */
  readonly flow: number;
  readonly status: CorridorStatus;
}

export type TaskType = 'move' | 'build' | 'claim';

export interface Task {
  readonly id: number;
  readonly type: TaskType;
  readonly hex: Axial;
  /** What to build. Null unless type is 'build'. */
  readonly kind: StructureKind | null;
  /** Micro-units already paid, returned if the task is cancelled. */
  readonly paid: Amounts;
  /** Work left once the bot is there. */
  readonly workMs: number;
}

export interface Bot {
  readonly hex: Axial;
  /** The neighbour it is stepping onto. */
  readonly next: Axial | null;
  /** Time spent on that step so far. */
  readonly stepMs: number;
  /** Done in order. The first one is active. */
  readonly tasks: readonly Task[];
}

/** Plain JSON data only: no classes, Maps, functions or undefined. */
export interface SimState {
  /** Ticks completed. */
  readonly tick: number;
  /** Simulated time in whole milliseconds. Integers avoid float drift. */
  readonly elapsedMs: number;
  readonly nextId: number;
  readonly map: GameMap;
  /** In id order. */
  readonly structures: readonly Structure[];
  /** In id order. */
  readonly corridors: readonly Corridor[];
  readonly bot: Bot;
  /** Unlocked technologies. */
  readonly techs: readonly TechId[];
}
