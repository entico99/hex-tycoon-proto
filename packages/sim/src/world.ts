import { assertChunkSize, chunkHexes, chunkOf, localIndex, placeOf, withChunk, type ChunkCoord } from './chunk.ts';
import { depositByCode, generateDeposits, type DepositId, type SourceStart } from './deposits.ts';
import { neutralEcology } from './ecology.ts';
import { FLEET } from './fleet.ts';
import { add, distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import { generateLakes } from './lakes.ts';
import { mix32 } from './prng.ts';
import { AUTO_SIDES, isStorage } from './ports.ts';
import { entries, UNIT, type Amounts } from './resources.ts';
import type { Bot, GameMap, MapChunk, SimState, Structure } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';
import { reconTier, scoutRange, SIGNAL_TIER } from './recon.ts';
import type { TechId } from './techs.ts';
import { terrainByCode, terrainDef, TERRAINS, VOID, type TerrainId } from './terrain.ts';

export interface MapConfig {
  readonly chunkSize: number;
  /** The region is a hexagon with this many hexes along each side, the robot in the middle (D68). */
  readonly side: number;
}

/** 10,621 hexes. To change the size of new regions, change `side`: what lies in them follows from it. */
export const DEFAULT_MAP: MapConfig = { chunkSize: 8, side: 60 };

/** Seen around land when it is claimed: just its border. */
export const CLAIM_SIGHT = 1;

/** The middle of the first land. Distance for the cost of expansion counts from here. */
export const ORIGIN: Axial = { q: 0, r: 0 };

/** The same opening on every seed, so every region can be played. */
export const START = {
  /** The first land is a hexagon with this many hexes along each side: 91 in all (D69). */
  side: 6,
  /** The first rift begins beside the robot and heads away from it, so that nothing covers it (D59, D69). */
  rift: { hex: { q: 0, r: -1 }, headings: [1, 2] },
  /** Three fields beside the robot, whatever the seed puts elsewhere. */
  scrapFields: [{ q: 1, r: 0 }, { q: 0, r: 1 }, { q: 1, r: -1 }],
  /** EU in the bank. None: the first rift lies on the first land, and a depot earns what the next one costs (D59). */
  eu: 0,
} as const satisfies {
  side: number;
  rift: SourceStart['rift'];
  scrapFields: readonly Axial[];
  eu: number;
};

/** How far the first land reaches from the start. */
export const LAND_RADIUS = START.side - 1;

export const createInitialState = (seed: number, config: MapConfig = DEFAULT_MAP): SimState =>
  startOn(generateMap(seed, config.chunkSize, chunksOf(config), (hex) => distance(ORIGIN, hex) < config.side));

/** A new game in a region that nobody has seen yet. */
export function startOn(blank: GameMap, land: readonly Axial[] = hexesWithin(ORIGIN, LAND_RADIUS).filter((h) => inMap(blank, h))): SimState {
  const map = land.reduce((m, hex) => claimHex(m, hex, []), blank);
  return {
    tick: 0,
    elapsedMs: 0,
    nextId: 1,
    map,
    ecology: neutralEcology(map),
    // None: the robot gathers its first Scrap by hand (D45), and there is no power before the first tap (D58).
    structures: [],
    pieces: [],
    corridors: [], unlinked: [],
    bots: Array.from({ length: FLEET.startingBots }, () => newBot(ORIGIN)),
    jobs: [],
    tooling: 0,
    expansion: { claims: 0, bankedEu: START.eu * UNIT },
    pickup: {},
    techs: [],
    research: { active: null, progress: {} },
  };
}

export const newBot = (hex: Axial): Bot => ({
  hex, next: null, stepTicks: 0, maxStepTicks: null, spareMs: 0, job: null, cargo: {},
});

export function newStructure(
  id: number,
  kind: StructureKind,
  hex: Axial,
  units: Amounts = {},
  paid: Amounts = {},
  facing = 0,
): Structure {
  const stock = Object.fromEntries(
    structureDef(kind).slots.map((s) => [s.resource, (units[s.resource] ?? 0) * UNIT]),
  );
  const stores = structureDef(kind).singleItem
    ? (entries(stock).find(([, amount]) => amount > 0)?.[0] ?? null)
    : null;
  return {
    id, kind, hex, source: null, stock, paid, refuses: [], stores, cutOff: false,
    facing, forced: isStorage(kind) ? AUTO_SIDES : [],
    status: 'idle', speed: 0, wants: 0, venting: false,
  };
}

/** The chunks that hold any hex of the region. */
function chunksOf({ chunkSize, side }: MapConfig): ChunkCoord[] {
  if (!Number.isSafeInteger(side) || side < 1) throw new RangeError(`A side must be a positive integer, got ${side}`);
  assertChunkSize(chunkSize);
  const reach = Math.ceil(side / chunkSize);
  const coords: ChunkCoord[] = [];
  for (let cr = -reach; cr < reach; cr++) {
    for (let cq = -reach; cq < reach; cq++) {
      if (chunkHexes({ cq, cr }, chunkSize).some((hex) => distance(ORIGIN, hex) < side)) coords.push({ cq, cr });
    }
  }
  return coords;
}

/** A region as it is before anyone has seen it. It follows from the seed and the shape alone. */
export function generateMap(
  seed: number, chunkSize: number, coords: readonly ChunkCoord[], isInside: (hex: Axial) => boolean = () => true,
): GameMap {
  assertChunkSize(chunkSize);
  const hexes = coords.flatMap((chunk) => chunkHexes(chunk, chunkSize)).filter(isInside);
  const lakes = generateLakes(seed, hexes, ORIGIN, LAND_RADIUS, terrainDef('water').share);
  const isWater = (hex: Axial) => lakes.has(hexKey(hex));
  const isLand = (hex: Axial) => isInside(hex) && !isWater(hex);
  const deposits = generateDeposits(seed, { chunkSize, chunks: coords }, ORIGIN, { radius: LAND_RADIUS, rift: START.rift }, isLand, isWater);
  const terrain = generateTerrain(seed, chunkSize, coords, isInside, isWater);
  const blank = '0'.repeat(chunkSize * chunkSize);
  let map: GameMap = {
    chunkSize,
    chunks: coords.map(({ cq, cr }, c) => ({
      cq, cr, terrain: terrain[c]!, deposits: deposits[c]!, seen: blank, claimed: blank,
    })),
  };
  for (const hex of hexesOf(map)) {
    const { ground } = depositAt(map, hex) ?? {};
    if (ground) map = setAt(map, hex, 'terrain', terrainDef(ground).code);
  }
  for (const hex of START.scrapFields) if (inMap(map, hex)) map = setAt(map, hex, 'terrain', terrainDef('scrap').code);
  return map;
}

/** The terrain of a region, one string per chunk, before the opening is laid over it. */
function generateTerrain(
  seed: number, chunkSize: number, coords: readonly ChunkCoord[],
  isInside: (hex: Axial) => boolean, isWater: (hex: Axial) => boolean,
): string[] {
  // Random values averaged over neighbours twice give patches instead of speckle.
  const raw = ({ q, r }: Axial) => mix32(mix32(mix32(seed) + q) + r) >>> 12;
  const around = (value: (h: Axial) => number) => (h: Axial) =>
    neighbors(h).reduce((sum, n) => sum + value(n), value(h));
  const noise = around(around(raw));

  // Ranking the hexes, rather than cutting at fixed values, gives every seed the same shares.
  const cells = coords.flatMap((chunk, c) =>
    chunkHexes(chunk, chunkSize).flatMap((hex, i) => (isInside(hex) ? [{ c, i, value: noise(hex), isWater: isWater(hex) }] : [])),
  );
  const codes = coords.map(() => Array<string>(chunkSize * chunkSize).fill(VOID));
  const dry = cells.filter((cell) => {
    if (cell.isWater) codes[cell.c]![cell.i] = terrainDef('water').code;
    return !cell.isWater;
  }).sort((a, b) => a.value - b.value || a.c - b.c || a.i - b.i);
  const kinds = TERRAINS.filter(({ id }) => id !== 'water');
  const all = kinds.reduce((sum, { share }) => sum + share, 0);
  let end = 0;
  let from = 0;
  for (const { code, share } of kinds) {
    end += share;
    const to = Math.round((dry.length * end) / all);
    for (const { c, i } of dry.slice(from, to)) codes[c]![i] = code;
    from = to;
  }
  return codes.map((chunk) => chunk.join(''));
}

type Layer = 'terrain' | 'deposits' | 'seen' | 'claimed';

const chunkAt = (map: GameMap, hex: Axial): MapChunk | undefined => {
  const { cq, cr } = chunkOf(hex, map.chunkSize);
  const place = placeOf(map.chunks, cq, cr);
  return place === undefined ? undefined : map.chunks[place];
};

const layerAt = (map: GameMap, hex: Axial, layer: Layer): string | undefined =>
  chunkAt(map, hex)?.[layer][localIndex(hex, map.chunkSize)];

/** Returns the same map if nothing changes, so callers can compare by reference. */
function setAt(map: GameMap, hex: Axial, layer: Layer, char: string): GameMap {
  const chunk = chunkAt(map, hex);
  if (!chunk || layerAt(map, hex, layer) === char) return map;
  const i = localIndex(hex, map.chunkSize);
  const text = chunk[layer];
  const changed = { ...chunk, [layer]: text.slice(0, i) + char + text.slice(i + 1) };
  return { ...map, chunks: withChunk(map.chunks, placeOf(map.chunks, chunk.cq, chunk.cr)!, changed) };
}

function hexesWithin(center: Axial, radius: number): Axial[] {
  const hexes: Axial[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = -radius; dr <= radius; dr++) {
      const hex = add(center, { q: dq, r: dr });
      if (distance(center, hex) <= radius) hexes.push(hex);
    }
  }
  return hexes;
}

const FOG = '0';
const SEEN = '1';
const UNREADABLE = '2';

/** Explored ground that is not water. An unreadable signal counts, because water never hides one. */
export const isKnownLand = (map: GameMap, hex: Axial): boolean => {
  const known = survey(map, hex);
  return known.kind === 'unreadable' || (known.kind === 'known' && !terrainDef(known.terrain.id).shoreOnly);
};

/**
 * Whether a hex lies off the shore, as far as the player can tell: it is water or fog, next to
 * water, and touches no explored land. Later research may open it (D34).
 */
export const isOffshore = (map: GameMap, hex: Axial): boolean => {
  const { kind } = survey(map, hex);
  if (kind === 'outside' || isKnownLand(map, hex)) return false;
  const around = neighbors(hex);
  if (around.some((n) => isKnownLand(map, n))) return false;
  return kind === 'known' || around.some((n) => survey(map, n).kind === 'known');
};

/**
 * Lifts the fog from these hexes. A deposit whose technology is missing becomes an unreadable
 * signal, and stays one until a signal job reads it. A lake shows once explored land touches it, so land
 * goes first. Nothing that was read is ever forgotten.
 */
function revealHexes(map: GameMap, hexes: readonly Axial[], techs: readonly TechId[], signalTier: number): GameMap {
  const isShoreOnly = (hex: Axial) => terrainAt(map, hex)?.shoreOnly;
  const land = hexes.filter((h) => !isShoreOnly(h)).reduce((m, hex) => {
    if (isSeen(m, hex)) return m;
    const deposit = depositAt(m, hex);
    if (!deposit?.tech || techs.includes(deposit.tech)) return setAt(m, hex, 'seen', SEEN);
    return reconTier(techs) < signalTier ? m : setAt(m, hex, 'seen', UNREADABLE);
  }, map);
  return hexes.filter((h) => isShoreOnly(h) && !isSeen(map, h) && neighbors(h).some((n) => isKnownLand(land, n)))
    .reduce(revealLake, land);
}

/** Nothing stands in the way over water, so from the shore all of a lake shows (D70). */
function revealLake(map: GameMap, shore: Axial): GameMap {
  const open = [shore];
  for (const hex of open) {
    if (isSeen(map, hex)) continue;
    map = setAt(map, hex, 'seen', SEEN);
    open.push(...neighbors(hex).filter((n) => terrainAt(map, n)?.shoreOnly && !isSeen(map, n)));
  }
  return map;
}

/** Lifts the fog around a point. */
export const reveal = (
  map: GameMap,
  center: Axial,
  radius: number,
  techs: readonly TechId[],
  signalTier: number = SIGNAL_TIER,
): GameMap => revealHexes(map, hexesWithin(center, radius), techs, signalTier);

/** What a bot on an exploring trip sees from a hex. Its sensors only work as far from claimed land as it may scout. */
export const revealAround = ({ map, techs }: SimState, center: Axial): GameMap =>
  revealHexes(
    map, hexesWithin(center, 1).filter((hex) => isNearClaim(map, hex, scoutRange({ techs }))), techs, SIGNAL_TIER,
  );

/** Makes a signal readable. The deposit is the one the seed put there. */
export const readSignal = (map: GameMap, hex: Axial): GameMap => setAt(map, hex, 'seen', SEEN);

export const claimHex = (map: GameMap, hex: Axial, techs: readonly TechId[]): GameMap =>
  reveal(setAt(map, hex, 'claimed', '1'), hex, CLAIM_SIGHT, techs);

/** Finds hexes chunk by chunk. A chunk is looked through once, until something in it changes. */
function hexesWhere(has: (chunk: MapChunk, i: number) => boolean): (map: GameMap) => Axial[] {
  const byChunk = new WeakMap<MapChunk, readonly Axial[]>();
  return (map) => map.chunks.flatMap((chunk) => {
    let hexes = byChunk.get(chunk);
    if (!hexes) byChunk.set(chunk, (hexes = chunkHexes(chunk, map.chunkSize).filter((_, i) => has(chunk, i))));
    return hexes;
  });
}

/** Every hex of the region, chunk by chunk. A region is large: nothing that runs in every tick or frame may ask for it. */
export const hexesOf = hexesWhere(({ terrain }, i) => terrain[i] !== VOID);
/** The land of the player. */
export const claimedHexes = hexesWhere(({ claimed }, i) => claimed[i] === '1');
/** What lies open to the player. Signals that nobody can read are left out. */
export const knownHexes = hexesWhere(({ seen }, i) => seen[i] === SEEN);

export const inMap = (map: GameMap, hex: Axial): boolean => (layerAt(map, hex, 'terrain') ?? VOID) !== VOID;
export const isSeen = (map: GameMap, hex: Axial): boolean =>
  (layerAt(map, hex, 'seen') ?? FOG) !== FOG;
export const isClaimed = (map: GameMap, hex: Axial): boolean => layerAt(map, hex, 'claimed') === '1';

/** Whether any claimed hex lies within this distance. */
export function isNearClaim(map: GameMap, center: Axial, range: number): boolean {
  for (let dq = -range; dq <= range; dq++) {
    for (let dr = Math.max(-range, -dq - range); dr <= Math.min(range, -dq + range); dr++) {
      if (isClaimed(map, add(center, { q: dq, r: dr }))) return true;
    }
  }
  return false;
}

/** Terrain of a hex, or undefined outside the map. */
export const terrainAt = (map: GameMap, hex: Axial) =>
  terrainByCode(layerAt(map, hex, 'terrain') ?? '');

/** What lies under a hex, whether or not the player can read it. */
export const depositAt = (map: GameMap, hex: Axial) =>
  depositByCode(layerAt(map, hex, 'deposits') ?? '');

/** The source of power on a hex (D58), or null. */
export const sourceAt = (map: GameMap, hex: Axial): DepositId | null => {
  const deposit = depositAt(map, hex);
  return deposit?.source ? deposit.id : null;
};

/** What the player knows about a hex. Anything shown to the player must come from here. */
export type Survey =
  | { readonly kind: 'outside' }
  /** A landmark glows through the fog. Everything else about the hex stays hidden. */
  | { readonly kind: 'fog'; readonly landmark?: NonNullable<ReturnType<typeof depositAt>> }
  | { readonly kind: 'unreadable' }
  | {
      readonly kind: 'known';
      readonly terrain: NonNullable<ReturnType<typeof terrainAt>>;
      readonly deposit: ReturnType<typeof depositAt>;
    };

export function survey(map: GameMap, hex: Axial): Survey {
  const terrain = terrainAt(map, hex);
  if (!terrain) return { kind: 'outside' };
  const seen = layerAt(map, hex, 'seen');
  if (seen === FOG) {
    const deposit = depositAt(map, hex);
    return deposit?.landmark ? { kind: 'fog', landmark: deposit } : { kind: 'fog' };
  }
  if (seen === UNREADABLE) return { kind: 'unreadable' };
  return { kind: 'known', terrain, deposit: depositAt(map, hex) };
}

export const allowsTerrain = (kind: StructureKind, terrain: TerrainId): boolean =>
  structureDef(kind).terrain?.includes(terrain) ?? !terrainDef(terrain).noBuilding;

/** Whether the player knows of a terrain on one of the six hexes around this one. */
export const touchesTerrain = (map: GameMap, hex: Axial, terrain: TerrainId): boolean =>
  neighbors(hex).some((n) => {
    const known = survey(map, n);
    return known.kind === 'known' && known.terrain.id === terrain;
  });

/** The building on a hex. There is never more than one. */
export const buildingAt = (state: SimState, hex: Axial): Structure | undefined =>
  state.structures.find((s) => equals(s.hex, hex));

export const structureById = (state: SimState, id: number): Structure | undefined =>
  state.structures.find((s) => s.id === id);
