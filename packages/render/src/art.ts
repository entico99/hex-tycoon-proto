import { isThrottled, structureDef, type ResourceId, type Structure, type StructureKind } from '@hex/sim';

/** What a picture of a building can tell. Several statuses of the sim share one. */
export const ART_STATES = ['working', 'throttled', 'no_power', 'waste_jammed', 'paused'] as const;
export type ArtState = (typeof ART_STATES)[number];

/** A part of a picture that moves: frames side by side in one file. */
export interface Motion {
  readonly src: string;
  readonly frames: number;
  /** Game ticks that each frame shows. A throttled building takes longer. */
  readonly ticks: number;
  /** Where it goes on the picture: left, top, width and height, as shares of its side. */
  readonly box: readonly [number, number, number, number];
}

/** A square picture with a transparent background. That of a building may bring the hex it stands on. */
export interface Sprite {
  readonly src: string;
  /** Its side on the map, in units of HEX_SIZE. A hex is 2 wide and 1.73 high. */
  readonly size: number;
  readonly motion?: Motion;
}

export interface BuildingArt {
  /** One for each tier of the building. A missing tier looks like the one below it. */
  readonly tiers: readonly {
    readonly base: Sprite;
    /** Pictures for a state of their own. Without one, the base is toned. */
    readonly states?: Readonly<Partial<Record<ArtState, Sprite>>>;
  }[];
}

/**
 * Every way a channel can cross a hex, by the sides it opens to, before it is turned. Side 0 is south-east,
 * 2 is north, and they go on counterclockwise, like DIRECTIONS. A picture shows a channel through the middles of
 * those sides. Its direction is drawn on top. Only the first two exist in the game so far. A bend between
 * two sides next to each other is no piece: it takes two hexes (D64).
 */
export const CHANNEL_SHAPES = {
  straight: [2, 5],
  bend: [2, 4],
  'junction-y': [2, 4, 0],
  'junction-fan': [2, 3, 4],
  'junction-left': [2, 4, 5],
  'junction-right': [2, 3, 5],
  'junction-4-fan': [2, 3, 4, 5],
  'junction-4-skew': [2, 3, 4, 0],
  'junction-4-cross': [2, 3, 5, 0],
} as const satisfies Readonly<Record<string, readonly number[]>>;
export type ChannelShape = keyof typeof CHANNEL_SHAPES;

/** A Cargo Mite with its load, seen from above and walking down (D64): the frames of its legs side by side. */
export interface CarrierArt {
  readonly src: string;
  readonly frames: number;
  /** The size of one frame on the map, in units of HEX_SIZE. */
  readonly width: number;
  readonly height: number;
}

export interface RobotArt {
  /** How many hexes it covers, 1 to 3. */
  readonly hexes: number;
  /** The robot as it stands, seen from above, with its head down. */
  readonly sprite: Sprite;
  /** Its walk, as frames side by side, each as large as the sprite. Without one it glides. */
  readonly walk?: {
    readonly src: string;
    readonly frames: number;
    /** How far it gets in one round of its legs, in units of HEX_SIZE. */
    readonly stride: number;
  };
}

/** Which picture shows what. Null, or a file that does not load, falls back to the drawn shapes. */
export interface ArtManifest {
  readonly buildings: Readonly<Record<StructureKind, BuildingArt | null>>;
  /** One entry for each corridor tier. */
  readonly channels: readonly Readonly<Record<ChannelShape, Sprite | null>>[];
  /** Who carries a good along corridors. Without one, a line and a light on its belt show its way. */
  readonly carriers: Readonly<Record<ResourceId, CarrierArt | null>>;
  /** One entry for each robot tier. */
  readonly robots: readonly (RobotArt | null)[];
}

/** The shape that opens to these sides, and by how many sides it is turned counterclockwise. */
export function channelPiece(sides: readonly number[]): { readonly shape: ChannelShape; readonly turns: number } | undefined {
  const wanted = new Set(sides);
  for (const shape of Object.keys(CHANNEL_SHAPES) as ChannelShape[]) {
    const open: readonly number[] = CHANNEL_SHAPES[shape];
    if (open.length !== wanted.size) continue;
    for (let turns = 0; turns < 6; turns++) {
      if (open.every((side) => wanted.has((side + turns) % 6))) return { shape, turns };
    }
  }
  return undefined;
}

/** The worst thing to tell about a building comes first. */
export function artState(structure: Structure): ArtState {
  const { kind, status, speed, venting } = structure;
  if (status === 'packed') return 'paused';
  if (status === 'off-grid') return 'no_power';
  if (status === 'waste-full' || venting) return 'waste_jammed';
  if (isThrottled(structure)) return 'throttled';
  // What has no recipe never runs, such as a depot, so it does not stand still either.
  return speed > 0 || !structureDef(kind).recipe ? 'working' : 'paused';
}

/** Whether the machine turns. Waste can back up while it still runs. */
export const isMoving = ({ status, speed }: Structure): boolean => speed > 0 && status !== 'packed' && status !== 'off-grid';

/** The picture of a building, and whether it still has to be toned for its state. */
export function spriteOf(art: BuildingArt | null, tier: number, state: ArtState): { readonly sprite: Sprite; readonly isOwn: boolean } | undefined {
  const pictures = art?.tiers[Math.min(tier, art.tiers.length - 1)];
  if (!pictures) return undefined;
  const own = pictures.states?.[state];
  return { sprite: own ?? pictures.base, isOwn: own !== undefined };
}

/** How much longer each frame shows on a throttled building. */
const THROTTLED_TICKS = 3;

/** The frame to show at a game tick. The clock of the game drives it, so it stands still when the game does. */
export const frameAt = ({ frames, ticks }: Motion, tick: number, state: ArtState): number =>
  Math.floor(tick / (ticks * (state === 'throttled' ? THROTTLED_TICKS : 1))) % frames;
