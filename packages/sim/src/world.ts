import { assertChunkSize, chunkHexes, chunkOf, localIndex, type ChunkCoord } from './chunk.ts';
import { depositByCode, generateDeposits, NO_DEPOSIT } from './deposits.ts';
import { neutralEcology } from './ecology.ts';
import { FLEET } from './fleet.ts';
import { add, distance, equals, neighbors, type Axial } from './hex.ts';
import { mix32 } from './prng.ts';
import { entries, UNIT, type Amounts } from './resources.ts';
import type { Bot, GameMap, MapChunk, SimState, Structure } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';
import { reconTier, scoutRange, SIGNAL_TIER } from './recon.ts';
import type { TechId } from './techs.ts';
import { terrainByCode, terrainDef, TERRAINS, type TerrainId } from './terrain.ts';

export interface MapConfig {
  readonly chunkSize: number;
  /** Chunks from -radius to +radius on both chunk axes. */
  readonly chunkRadius: number;
}

export const DEFAULT_MAP: MapConfig = { chunkSize: 8, chunkRadius: 1 };

/** Seen around land when it is claimed: just its border. */
export const CLAIM_SIGHT = 1;

/** The middle of the first land. Distance for the cost of expansion counts from here. */
export const ORIGIN: Axial = { q: 0, r: 0 };

/** The same opening on every seed, so every region can be played. */
const START = {
  claimRadius: 1,
  sight: 2,
  scrapFields: [{ q: 1, r: 0 }, { q: 0, r: 1 }],
  /** Within sight, and beside land that the core powers, so that a first pump has a place. */
  water: [{ q: -2, r: 1 }, { q: -2, r: 2 }],
  structures: [
    { kind: 'yard', hex: { q: 0, r: -1 }, units: { scrap: 60 } },
  ],
} as const satisfies {
  claimRadius: number;
  sight: number;
  scrapFields: readonly Axial[];
  water: readonly Axial[];
  structures: readonly { kind: StructureKind; hex: Axial; units: Amounts }[];
};

export function createInitialState(seed: number, config: MapConfig = DEFAULT_MAP): SimState {
  let map = generateMap(seed, config);
  map = setWithin(map, ORIGIN, START.claimRadius, (m, h) => setAt(m, h, 'claimed', '1'));
  map = reveal(map, ORIGIN, START.sight, []);
  const structures = START.structures.map(({ kind, hex, units }, i) =>
    newStructure(i + 1, kind, hex, units),
  );
  return {
    tick: 0,
    elapsedMs: 0,
    nextId: structures.length + 1,
    map,
    ecology: neutralEcology(map),
    structures,
    corridors: [],
    bots: Array.from({ length: FLEET.startingBots }, () => newBot(ORIGIN)),
    jobs: [],
    tooling: 0,
    expansion: { claims: 0, bankedEu: 0 },
    techs: [],
  };
}

export const newBot = (hex: Axial): Bot => ({
  hex, next: null, stepTicks: 0, maxStepTicks: null, spareMs: 0, job: null,
});

export function newStructure(
  id: number,
  kind: StructureKind,
  hex: Axial,
  units: Amounts = {},
  paid: Amounts = {},
): Structure {
  const stock = Object.fromEntries(
    structureDef(kind).slots.map((s) => [s.resource, (units[s.resource] ?? 0) * UNIT]),
  );
  const stores = structureDef(kind).singleItem
    ? (entries(stock).find(([, amount]) => amount > 0)?.[0] ?? null)
    : null;
  return {
    id, kind, hex, stock, paid, refuses: [], stores, cutOff: false,
    status: 'idle', speed: 0, venting: false,
  };
}

function generateMap(seed: number, { chunkSize, chunkRadius }: MapConfig): GameMap {
  assertChunkSize(chunkSize);
  if (!Number.isSafeInteger(chunkRadius) || chunkRadius < 0) {
    throw new RangeError(`Chunk radius must be a non-negative integer, got ${chunkRadius}`);
  }
  const coords: ChunkCoord[] = [];
  for (let cr = -chunkRadius; cr <= chunkRadius; cr++) {
    for (let cq = -chunkRadius; cq <= chunkRadius; cq++) coords.push({ cq, cr });
  }

  const deposits = generateDeposits(seed, { chunkSize, chunks: coords }, ORIGIN);
  const terrain = generateTerrain(seed, chunkSize, coords, deposits);
  const blank = '0'.repeat(chunkSize * chunkSize);
  let map: GameMap = {
    chunkSize,
    chunks: coords.map((coord, c) => ({
      ...coord, terrain: terrain[c]!, deposits: deposits[c]!, seen: blank, claimed: blank,
    })),
  };
  // The first land is all ground to build on.
  map = setWithin(map, ORIGIN, START.claimRadius, (m, h) =>
    terrainAt(m, h)?.noBuilding ? setAt(m, h, 'terrain', terrainDef('rock').code) : m,
  );
  for (const hex of START.scrapFields) map = setAt(map, hex, 'terrain', terrainDef('scrap').code);
  for (const hex of START.water) map = setAt(map, hex, 'terrain', terrainDef('water').code);
  return map;
}

/** The terrain of a region, one string per chunk, before the opening is laid over it. */
export function generateTerrain(
  seed: number, chunkSize: number, coords: readonly ChunkCoord[], deposits: readonly string[],
): string[] {
  // Random values averaged over neighbours twice give patches instead of speckle.
  const raw = ({ q, r }: Axial) => mix32(mix32(mix32(seed) + q) + r) >>> 12;
  const around = (value: (h: Axial) => number) => (h: Axial) =>
    neighbors(h).reduce((sum, n) => sum + value(n), value(h));
  const noise = around(around(raw));

  // Ranking the hexes, rather than cutting at fixed values, gives every seed the same shares.
  const cells = coords.flatMap((chunk, c) =>
    chunkHexes(chunk, chunkSize).map((hex, i) => ({ c, i, value: noise(hex) })),
  );
  const ranked = [...cells].sort((a, b) => a.value - b.value || a.c - b.c || a.i - b.i);
  const codes = coords.map((): string[] => []);
  let open = ranked;
  let end = 0;
  let from = 0;
  for (const { id, code, share } of TERRAINS) {
    end += share;
    const to = Math.round((ranked.length * end) / 100);
    const fits = terrainDef(id).noBuilding ? open.filter(({ c, i }) => deposits[c]![i] === NO_DEPOSIT) : open;
    const taken = new Set(fits.slice(0, to - from));
    for (const { c, i } of taken) codes[c]![i] = code;
    open = open.filter((cell) => !taken.has(cell));
    from = to;
  }
  return codes.map((chunk) => chunk.join(''));
}

type Layer = 'terrain' | 'deposits' | 'seen' | 'claimed';

const chunkAt = (map: GameMap, hex: Axial): MapChunk | undefined => {
  const { cq, cr } = chunkOf(hex, map.chunkSize);
  return map.chunks.find((c) => c.cq === cq && c.cr === cr);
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
  return { ...map, chunks: map.chunks.map((c) => (c === chunk ? changed : c)) };
}

function setWithin(
  map: GameMap,
  center: Axial,
  radius: number,
  change: (map: GameMap, hex: Axial) => GameMap,
): GameMap {
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = -radius; dr <= radius; dr++) {
      const hex = add(center, { q: dq, r: dr });
      if (distance(center, hex) <= radius) map = change(map, hex);
    }
  }
  return map;
}

const FOG = '0';
const SEEN = '1';
const UNREADABLE = '2';

/**
 * Lifts the fog around a point. A deposit whose technology is missing becomes an unreadable
 * signal, and stays one until a signal job reads it. Nothing that was read is ever forgotten.
 */
export const reveal = (
  map: GameMap,
  center: Axial,
  radius: number,
  techs: readonly TechId[],
  signalTier: number = SIGNAL_TIER,
): GameMap =>
  setWithin(map, center, radius, (m, hex) => {
    if (isSeen(m, hex)) return m;
    const deposit = depositAt(m, hex);
    if (!deposit || techs.includes(deposit.tech)) return setAt(m, hex, 'seen', SEEN);
    return reconTier(techs) < signalTier ? m : setAt(m, hex, 'seen', UNREADABLE);
  });

/** What a bot sees from a hex. Its sensors only work as far from claimed land as it may scout. */
export const revealAround = ({ map, techs }: SimState, center: Axial): GameMap =>
  [center, ...neighbors(center)].reduce(
    (m, hex) => (isNearClaim(m, hex, scoutRange({ techs })) ? reveal(m, hex, 0, techs) : m), map,
  );

/** Makes a signal readable. The deposit is the one the seed put there. */
export const readSignal = (map: GameMap, hex: Axial): GameMap => setAt(map, hex, 'seen', SEEN);

export const claimHex = (map: GameMap, hex: Axial, techs: readonly TechId[]): GameMap =>
  reveal(setAt(map, hex, 'claimed', '1'), hex, CLAIM_SIGHT, techs);

/** Every hex of the region, chunk by chunk. */
export const hexesOf = (map: GameMap): Axial[] =>
  map.chunks.flatMap((chunk) => chunkHexes(chunk, map.chunkSize));

export const inMap = (map: GameMap, hex: Axial): boolean => chunkAt(map, hex) !== undefined;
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

/** What the player knows about a hex. Anything shown to the player must come from here. */
export type Survey =
  | { readonly kind: 'outside' }
  | { readonly kind: 'fog' }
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
  if (seen === FOG) return { kind: 'fog' };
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
