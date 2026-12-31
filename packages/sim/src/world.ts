import { assertChunkSize, chunkHexes, chunkOf, localIndex, type ChunkCoord } from './chunk.ts';
import { depositByCode, generateDeposits, isGated, NO_DEPOSIT, SOURCES, type DepositId } from './deposits.ts';
import { neutralEcology } from './ecology.ts';
import { FLEET } from './fleet.ts';
import { add, distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import { mix32 } from './prng.ts';
import { AUTO_SIDES, isStorage } from './ports.ts';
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

interface Opening {
  readonly kind: StructureKind;
  readonly hex: Axial;
  readonly units: Amounts;
}

/** The same opening on every seed, so every region can be played. */
const START = {
  sight: 2,
  /** A vent on the player's own land, one hex from the robot, so that nothing covers it (D59). */
  vent: { q: 0, r: -1 },
  /** Everything within 2 hexes of the vent and close to the robot. So a first loop fits, all in reach of one clamp. */
  land: [
    { q: 0, r: 0 }, { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 },
    { q: 0, r: -2 }, { q: 1, r: -2 }, { q: 2, r: -2 }, { q: 2, r: -1 }, { q: -1, r: -1 }, { q: -2, r: 0 },
    { q: 1, r: -3 }, { q: -1, r: -2 },
  ],
  scrapFields: [{ q: 1, r: 0 }, { q: 0, r: 1 }, { q: 1, r: -1 }],
  /** Within sight, and beside the first land, so that a first pump has a place. */
  water: [{ q: -2, r: 1 }, { q: -2, r: 2 }],
  /** Nothing: the robot gathers its first Scrap by hand (D45), and there is no power before the first tap (D58). */
  structures: [],
  /** EU in the bank. None: the first vent lies on the first land, and a depot earns what the next one costs (D59). */
  eu: 0,
} as const satisfies {
  sight: number;
  vent: Axial;
  land: readonly Axial[];
  scrapFields: readonly Axial[];
  water: readonly Axial[];
  structures: readonly Opening[];
  eu: number;
};

export function createInitialState(seed: number, config: MapConfig = DEFAULT_MAP): SimState {
  const blank = generateMap(seed, config.chunkSize, chunksOf(config));
  const map = START.land.reduce((m, hex) => claimHex(m, hex, []), reveal(blank, ORIGIN, START.sight, []));
  const opening: readonly Opening[] = START.structures;
  const structures = opening.map(({ kind, hex, units }, i) =>
    newStructure(i + 1, kind, hex, units),
  );
  return {
    tick: 0,
    elapsedMs: 0,
    nextId: structures.length + 1,
    map,
    ecology: neutralEcology(map),
    structures,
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

function chunksOf({ chunkRadius }: MapConfig): ChunkCoord[] {
  if (!Number.isSafeInteger(chunkRadius) || chunkRadius < 0) {
    throw new RangeError(`Chunk radius must be a non-negative integer, got ${chunkRadius}`);
  }
  const coords: ChunkCoord[] = [];
  for (let cr = -chunkRadius; cr <= chunkRadius; cr++) {
    for (let cq = -chunkRadius; cq <= chunkRadius; cq++) coords.push({ cq, cr });
  }
  return coords;
}

const isStartWater = (hex: Axial) => START.water.some((w) => equals(w, hex));

/** The hexes that could lead from the first land to the second vent. */
const waysTo = (vent: Axial): Axial[] =>
  neighbors(vent).filter((n) => distance(ORIGIN, n) === SOURCES.next.ring - 1 && !isStartWater(n));

/** Whether the second vent may lie here: just out of sight when the game begins, off the water, with a way there. */
const canLieNext = (hex: Axial): boolean =>
  distance(ORIGIN, hex) > START.sight && START.land.every((h) => distance(h, hex) > CLAIM_SIGHT) &&
  !neighbors(hex).some(isStartWater) && waysTo(hex).length > 0;

/** A region as it is before anyone has seen it. It follows from the seed alone. */
export function generateMap(seed: number, chunkSize: number, coords: readonly ChunkCoord[]): GameMap {
  assertChunkSize(chunkSize);
  const deposits = generateDeposits(seed, { chunkSize, chunks: coords }, ORIGIN, { vent: START.vent, canLieNext });
  const terrain = generateTerrain(seed, chunkSize, coords, deposits);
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
  // The first land is all ground to build on, and so is a way to the second vent.
  const dry = (m: GameMap, h: Axial) =>
    terrainAt(m, h)?.noBuilding ? setAt(m, h, 'terrain', terrainDef('rock').code) : m;
  map = START.land.reduce(dry, map);
  const vent = hexesOf(map).find((h) => distance(ORIGIN, h) === SOURCES.next.ring && sourceAt(map, h));
  const ways = vent ? waysTo(vent) : [];
  if (ways.every((h) => terrainAt(map, h)!.noBuilding)) map = ways.slice(0, 1).reduce(dry, map);
  for (const hex of START.scrapFields) map = setAt(map, hex, 'terrain', terrainDef('scrap').code);
  for (const hex of START.water) map = setAt(map, hex, 'terrain', terrainDef('water').code);
  return joinLand(map);
}

/**
 * Only water along the shore can be claimed, so a wide lake could cut land off. Where it would, the
 * water around that land gives way to rock until claims can reach it.
 */
function joinLand(map: GameMap): GameMap {
  /** What claims meet on each hex. A deposit stops them until its technology is known. */
  const ground = new Map<string, 'land' | 'water' | 'deposit'>();
  const land: Axial[] = [];
  for (const hex of hexesOf(map)) {
    const isWater = terrainAt(map, hex)!.shoreOnly === true;
    ground.set(hexKey(hex), isWater ? 'water' : isGated(depositAt(map, hex)) ? 'deposit' : 'land');
    if (!isWater) land.push(hex);
  }
  for (;;) {
    const reached = reachableByClaims(ground);
    const cutOff = land.filter((h) => !reached.has(hexKey(h)) && !neighbors(h).some((n) => reached.has(hexKey(n))));
    const drained = cutOff.flatMap(neighbors).filter((n) => {
      if (ground.get(hexKey(n)) !== 'water') return false;
      ground.set(hexKey(n), 'land');
      return true;
    });
    if (drained.length === 0) return map;
    map = drained.reduce((m, h) => setAt(m, h, 'terrain', terrainDef('rock').code), map);
    land.push(...drained);
  }
}

/** Everything that claims can reach from the first land without any technology. */
function reachableByClaims(ground: ReadonlyMap<string, 'land' | 'water' | 'deposit'>): ReadonlySet<string> {
  const reached = new Set([hexKey(ORIGIN)]);
  const open = [ORIGIN];
  for (const hex of open) {
    const from = ground.get(hexKey(hex));
    for (const next of neighbors(hex)) {
      const key = hexKey(next);
      const to = ground.get(key);
      if (to === undefined || to === 'deposit' || reached.has(key)) continue;
      if (from === 'water' && to === 'water') continue; // off the shore
      reached.add(key);
      open.push(next);
    }
  }
  return reached;
}

/** The terrain of a region, one string per chunk, before the opening is laid over it. */
function generateTerrain(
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
 * signal, and stays one until a signal job reads it. Water shows only beside explored land, so land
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
  return hexes.filter((h) => isShoreOnly(h) && neighbors(h).some((n) => isKnownLand(land, n)))
    .reduce((m, hex) => setAt(m, hex, 'seen', SEEN), land);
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
