import { chunkHexes } from './chunk.ts';
import { distance, equals, hexKey, neighbors, type Axial } from './hex.ts';
import { mix32 } from './prng.ts';
import type { GameMap } from './state.ts';
import type { TechId } from './techs.ts';
import type { TerrainId } from './terrain.ts';

/** What a building has to be to draw power from a source (D58). */
export type TapKind = 'vent' | 'seam';

/** Something special about a hex: a source of power, or something that only the right technology can read (D16, D58). */
export interface DepositDef {
  readonly id: string;
  readonly label: string;
  /** One character per hex in the save. Never reuse or change one that has shipped. */
  readonly code: string;
  /** Without it, the hex is an unreadable signal: no type, no price, no claim. Left out if anyone can read it. */
  readonly tech?: TechId;
  /** Aim, in percent of the region, for deposits that need a technology. The limits in DEPOSIT_LIMITS win. */
  readonly share?: number;
  /** Scales the claim price, on top of the terrain. */
  readonly claimPercent: number;
  /** The terrain that is always under it. */
  readonly ground?: TerrainId;
  /** A source of power that never runs dry: what taps it, and what one tap makes in milli-units per second. */
  readonly source?: { readonly tap: TapKind; readonly makes: number };
  /** It glows through the fog from the first minute. */
  readonly landmark?: true;
}

/** Numbers are placeholders. To rebalance power, change `makes`: it counts at once, in running games too. */
export const DEPOSITS = [
  { id: 'uranium', label: 'Uranium', code: 'u', tech: 'electricity', share: 4, claimPercent: 200 },
  { id: 'fumarole', label: 'Fumarole', code: 'f', claimPercent: 100, ground: 'ash', source: { tap: 'vent', makes: 2000 } },
  { id: 'seep', label: 'Hot Seep', code: 'h', claimPercent: 100, ground: 'ash', source: { tap: 'vent', makes: 1500 } },
  { id: 'shelf', label: 'Warm Basalt Shelf', code: 'b', claimPercent: 100, ground: 'rock', source: { tap: 'vent', makes: 1000 } },
  { id: 'seam', label: 'Crystal Seam', code: 'c', claimPercent: 100, source: { tap: 'seam', makes: 2000 }, landmark: true },
] as const satisfies readonly DepositDef[];

export type DepositId = (typeof DEPOSITS)[number]['id'];

export const NO_DEPOSIT = '.';

/** Keep a region readable, so that gated hexes never look like a broken map. Sources are not gated and have rules of their own. */
export const DEPOSIT_LIMITS = {
  /** No deposits this close to the start. */
  clearRadius: 4,
  /** Of the hexes at any one distance from the start, at most this share has a deposit. */
  maxPercentPerRing: 10,
} as const;

const byCode = new Map<string, DepositDef & { readonly id: DepositId }>(
  DEPOSITS.map((d) => [d.code, d]),
);

export const depositByCode = (code: string) => byCode.get(code);

const byId = new Map<DepositId, DepositDef & { readonly id: DepositId }>(DEPOSITS.map((d) => [d.id, d]));

export const depositDef = (id: DepositId) => byId.get(id)!;

/** Whether a deposit cannot be read, or claimed, before a technology is known. */
export const isGated = (deposit: DepositDef | undefined): boolean => deposit?.tech !== undefined;

/**
 * Where sources of power lie (D58), in hexes from the start. Every region gets the same amounts, and
 * the seed decides on the places. A source that finds no place is left out, which only happens on tiny maps.
 */
export const SOURCES = {
  /** The first vent, on the player's own land. Where it lies is part of the opening (`START` in world.ts, D59). */
  starter: { id: 'fumarole' },
  /** The second one: just out of sight when the game begins, so that it is the first thing to scout for. */
  next: { ring: 3, id: 'fumarole' },
  /** What other vents can be. Each is as likely. */
  vents: ['fumarole', 'seep', 'shelf'],
  near: { count: 1, from: 4, to: 5 },
  far: { count: 9, from: 6, to: Infinity },
  /** Between any two vents, and between vents and seams. */
  ventGap: 4,
  seamGap: 3,
  /** Seams of three hexes that touch each other, by the distance of their middle. */
  seams: [{ from: 6, to: 7 }, { from: 8, to: Infinity }, { from: 8, to: Infinity }],
  betweenSeams: 6,
} as const satisfies {
  starter: { id: DepositId };
  next: { ring: number; id: DepositId };
  vents: readonly DepositId[];
  [other: string]: unknown;
};

interface Cell {
  readonly c: number;
  readonly i: number;
  readonly hex: Axial;
  readonly ring: number;
  readonly order: number;
}

/** What the opening says about vents: where the first one lies, and where the second one may. */
export interface VentStart {
  readonly vent: Axial;
  readonly canLieNext: (hex: Axial) => boolean;
}

/** Picks the places for all sources from cells in their random order. */
function placeSources(queue: readonly Cell[], { vent, canLieNext }: VentStart): Map<Cell, DepositId> {
  const placed = new Map<Cell, DepositId>();
  const cellAt = new Map(queue.map((cell) => [hexKey(cell.hex), cell]));
  const vents: Axial[] = [];
  const seams: Axial[] = [];
  const isApart = (hex: Axial, others: readonly Axial[], gap: number) => others.every((o) => distance(o, hex) >= gap);
  const isIn = ({ ring }: Cell, { from, to }: { from: number; to: number }) => ring >= from && ring <= to;
  const addVent = (cell: Cell | undefined, id: DepositId) => {
    if (!cell) return;
    placed.set(cell, id);
    vents.push(cell.hex);
  };
  const kindOf = ({ order }: Cell): DepositId => SOURCES.vents[(order >>> 3) % SOURCES.vents.length]!;
  const addVents = ({ count, ...where }: { count: number; from: number; to: number }) => {
    for (let n = 0; n < count; n++) {
      const cell = queue.find((x) => isIn(x, where) && isApart(x.hex, vents, SOURCES.ventGap) &&
        isApart(x.hex, [...placed.keys()].map((p) => p.hex), SOURCES.seamGap));
      if (cell) addVent(cell, kindOf(cell));
    }
  };

  addVent(cellAt.get(hexKey(vent)), SOURCES.starter.id);
  addVent(queue.find((x) => x.ring === SOURCES.next.ring && isApart(x.hex, vents, SOURCES.ventGap) && canLieNext(x.hex)), SOURCES.next.id);
  addVents(SOURCES.near);
  for (const where of SOURCES.seams) {
    const middle = queue.find((x) => isIn(x, where) && isApart(x.hex, vents, SOURCES.seamGap) &&
      isApart(x.hex, seams, SOURCES.betweenSeams) && neighbors(x.hex).every((n) => cellAt.has(hexKey(n))));
    if (!middle) continue;
    seams.push(middle.hex);
    const [around, side] = [neighbors(middle.hex), (middle.order >>> 5) % 6];
    for (const hex of [middle.hex, around[side]!, around[(side + 1) % 6]!]) placed.set(cellAt.get(hexKey(hex))!, 'seam');
  }
  addVents(SOURCES.far);
  return placed;
}

/**
 * The deposits of a region, one string per chunk. They depend on the seed alone and are saved
 * with the map, so a technology only makes them readable and never rerolls them.
 *
 * Sources of power go first. A gated deposit never touches any other, so it can never wall off land behind it.
 */
export function generateDeposits(
  seed: number,
  { chunkSize, chunks }: Pick<GameMap, 'chunkSize'> & { chunks: readonly { cq: number; cr: number }[] },
  origin: Axial,
  start: VentStart = { vent: origin, canLieNext: () => true },
): string[] {
  const cells = chunks.flatMap((chunk, c) =>
    chunkHexes(chunk, chunkSize).map((hex, i) => ({
      c, i, hex, ring: distance(origin, hex),
      // The salt keeps deposits independent of the terrain noise.
      order: mix32(mix32(mix32(seed ^ 0x5ca1ab1e) + hex.q) + hex.r),
    })),
  );
  const ringSize = new Map<number, number>();
  for (const { ring } of cells) ringSize.set(ring, (ringSize.get(ring) ?? 0) + 1);
  const ringRoom = new Map(
    [...ringSize].map(([ring, size]) => [
      ring,
      ring <= DEPOSIT_LIMITS.clearRadius
        ? 0
        : Math.floor((size * DEPOSIT_LIMITS.maxPercentPerRing) / 100),
    ]),
  );
  const queue = cells.sort((a, b) => a.order - b.order || a.c - b.c || a.i - b.i);
  const codes = chunks.map(() => Array<string>(chunkSize * chunkSize).fill(NO_DEPOSIT));
  const placed: Axial[] = [];
  for (const [{ c, i, hex }, id] of placeSources(queue, start)) {
    codes[c]![i] = depositDef(id).code;
    placed.push(hex);
  }
  for (const { code, share } of DEPOSITS.filter((d) => 'share' in d)) {
    let wanted = Math.round((queue.length * share) / 100);
    for (const { c, i, hex, ring } of queue) {
      if (wanted === 0) break;
      const crowded = [hex, ...neighbors(hex)].some((n) => placed.some((p) => equals(p, n)));
      if (ringRoom.get(ring)! === 0 || crowded) continue;
      codes[c]![i] = code;
      placed.push(hex);
      ringRoom.set(ring, ringRoom.get(ring)! - 1);
      wanted--;
    }
  }
  return codes.map((chunk) => chunk.join(''));
}
