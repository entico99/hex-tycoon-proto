import { chunkHexes } from './chunk.ts';
import { add as plus, DIRECTIONS, distance, hexKey, neighbors, type Axial } from './hex.ts';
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
  /** It lies across several hexes as one crack (D69). */
  readonly crack?: true;
  /** It glows through the fog from the first minute. */
  readonly landmark?: true;
}

/** Numbers are placeholders. To rebalance power, change `makes`: it counts at once, in running games too. */
export const DEPOSITS = [
  { id: 'uranium', label: 'Uranium', code: 'u', tech: 'electricity', share: 4, claimPercent: 200 },
  // A crack of several hexes, each for a clamp of its own (D69). The id is older than the name.
  { id: 'fumarole', label: 'Thermal Rift', code: 'f', claimPercent: 100, ground: 'ash', source: { tap: 'vent', makes: 2000 }, crack: true },
  { id: 'seep', label: 'Hot Seep', code: 'h', claimPercent: 100, ground: 'ash', source: { tap: 'vent', makes: 1500 } },
  { id: 'shelf', label: 'Warm Basalt Shelf', code: 'b', claimPercent: 100, ground: 'rock', source: { tap: 'vent', makes: 1000 } },
  { id: 'seam', label: 'Crystal Seam', code: 'c', claimPercent: 100, source: { tap: 'seam', makes: 2000 }, landmark: true },
] as const satisfies readonly DepositDef[];

export type DepositId = (typeof DEPOSITS)[number]['id'];

export const NO_DEPOSIT = '.';

/** Keep a region readable, so that gated hexes never look like a broken map. Sources are not gated and have rules of their own. */
export const DEPOSIT_LIMITS = {
  /** No deposits on the first land, nor this close to it. */
  clear: 1,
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

/** A thermal rift is a crack: a row of hexes that bends by 60 degrees at most from one to the next (D69). */
export const RIFT = { id: 'fumarole', least: 3, most: 4 } as const satisfies { id: DepositId; least: number; most: number };

/**
 * Where sources of power lie (D58), in hexes beyond the first land. Close to it every region gets the same
 * amounts. Further out there is one for so many hexes (`per`), so a larger region has more of them (D68).
 * The seed decides on the places. A source that finds no place is left out, which only happens on tiny maps.
 *
 * The first rift lies on the first land. Where it begins is part of the opening (`START` in world.ts, D59).
 */
export const SOURCES = {
  /** The second rift: just out of sight when the game begins, so that it is the first thing to scout for. */
  next: 2,
  /** What other vents can be. Each is as likely. */
  vents: ['fumarole', 'seep', 'shelf'],
  near: { count: 1, from: 3, to: 5 },
  far: { per: 110, from: 6, to: Infinity },
  /** Between any two vents, and between vents and seams. */
  ventGap: 4,
  seamGap: 3,
  /** Seams of three hexes that touch each other, by the place of their middle. */
  seams: [{ count: 1, from: 5, to: 6 }, { per: 200, from: 7, to: Infinity }],
  betweenSeams: 6,
} as const satisfies { vents: readonly DepositId[]; [other: string]: unknown };

/** Rings around the first land, and how much lies in them: a fixed number, or one for so many hexes. */
type Band = { readonly from: number; readonly to: number } & ({ readonly count: number } | { readonly per: number });

interface Cell {
  readonly c: number;
  readonly i: number;
  readonly hex: Axial;
  readonly ring: number;
  readonly order: number;
}

/** What the opening says about sources. */
export interface SourceStart {
  /** How far the first land reaches from the start. */
  readonly radius: number;
  /** Where the first rift begins, and the ways that it may head from there, as indexes in DIRECTIONS. */
  readonly rift: { readonly hex: Axial; readonly headings: readonly number[] };
}

/** Picks the places for all sources from cells in their random order. */
function placeSources(queue: readonly Cell[], { radius, rift }: SourceStart): Map<Cell, DepositId> {
  const placed = new Map<Cell, DepositId>();
  const cellAt = new Map(queue.map((cell) => [hexKey(cell.hex), cell]));
  /** Every hex of a vent or a rift. */
  const vents: Axial[] = [];
  /** The middle of each seam, and every hex of them. */
  const seams: Axial[] = [];
  const seamHexes: Axial[] = [];
  const isApart = (hex: Axial, others: readonly Axial[], gap: number) => others.every((o) => distance(o, hex) >= gap);
  const canLie = (cell: Cell | undefined, from: number): cell is Cell => cell !== undefined && cell.ring >= from &&
    isApart(cell.hex, vents, SOURCES.ventGap) && isApart(cell.hex, seamHexes, SOURCES.seamGap);
  const add = (cells: readonly Cell[], id: DepositId) => {
    for (const cell of cells) {
      placed.set(cell, id);
      vents.push(cell.hex);
    }
    return true;
  };
  /** A rift that begins on this cell and stays this far from the start, if there is room for one. */
  const placeRift = (first: Cell | undefined, from: number, headings: readonly number[] = [0, 1, 2, 3, 4, 5]): boolean => {
    if (!canLie(first, from)) return false;
    const { order } = first;
    const length = RIFT.least + ((order >>> 8) % (RIFT.most - RIFT.least + 1));
    return headings.some((_, i) => {
      let heading = headings[((order >>> 10) + i) % headings.length]!;
      const cells = [first];
      for (let n = 1; n < length; n++) {
        const cell = cellAt.get(hexKey(plus(cells.at(-1)!.hex, DIRECTIONS[heading]!)));
        if (!canLie(cell, from)) return false;
        cells.push(cell);
        heading = (heading + 5 + ((order >>> (12 + 3 * n)) % 3)) % 6;
      }
      return add(cells, RIFT.id);
    });
  };
  const placeVent = (cell: Cell, from: number): boolean => {
    const id = SOURCES.vents[(cell.order >>> 3) % SOURCES.vents.length]!;
    return id === RIFT.id ? placeRift(cell, from) : canLie(cell, from) && add([cell], id);
  };
  const placeSeam = (middle: Cell): boolean => {
    const around = neighbors(middle.hex);
    if (!isApart(middle.hex, vents, SOURCES.seamGap) || !isApart(middle.hex, seams, SOURCES.betweenSeams) ||
      !around.every((n) => cellAt.has(hexKey(n)))) return false;
    seams.push(middle.hex);
    const side = (middle.order >>> 5) % 6;
    for (const hex of [middle.hex, around[side]!, around[(side + 1) % 6]!]) {
      placed.set(cellAt.get(hexKey(hex))!, 'seam');
      seamHexes.push(hex);
    }
    return true;
  };
  /** Places as many as belong in a band. What does not fit once never fits later, so one look at each cell is enough. */
  const fill = (band: Band, place: (cell: Cell, from: number) => boolean) => {
    const from = radius + band.from;
    const inside = queue.filter(({ ring }) => ring >= from && ring <= radius + band.to);
    let left = 'count' in band ? band.count : Math.round(inside.length / band.per);
    for (const cell of inside) {
      if (left === 0) return;
      if (place(cell, from)) left--;
    }
  };

  placeRift(cellAt.get(hexKey(rift.hex)), 0, rift.headings);
  const next = radius + SOURCES.next;
  // Dry land has to lead there from the border.
  queue.some((cell) => cell.ring === next && neighbors(cell.hex).some((n) => cellAt.get(hexKey(n))?.ring === next - 1) && placeRift(cell, next));
  fill(SOURCES.near, placeVent);
  for (const band of SOURCES.seams) fill(band, placeSeam);
  fill(SOURCES.far, placeVent);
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
  start: SourceStart,
  /** What is dry land. Nothing lies beyond the edge of the region or under water. */
  isLand: (hex: Axial) => boolean = () => true,
  isWater: (hex: Axial) => boolean = () => false,
): string[] {
  const cells = chunks.flatMap((chunk, c) =>
    chunkHexes(chunk, chunkSize).flatMap((hex, i) => (!isLand(hex) ? [] : [{
      c, i, hex, ring: distance(origin, hex),
      // The salt keeps deposits independent of the terrain noise.
      order: mix32(mix32(mix32(seed ^ 0x5ca1ab1e) + hex.q) + hex.r),
    }])),
  );
  const ringSize = new Map<number, number>();
  for (const { ring } of cells) ringSize.set(ring, (ringSize.get(ring) ?? 0) + 1);
  const ringRoom = new Map(
    [...ringSize].map(([ring, size]) => [
      ring,
      ring <= start.radius + DEPOSIT_LIMITS.clear
        ? 0
        : Math.floor((size * DEPOSIT_LIMITS.maxPercentPerRing) / 100),
    ]),
  );
  const queue = cells.sort((a, b) => a.order - b.order || a.c - b.c || a.i - b.i);
  const codes = chunks.map(() => Array<string>(chunkSize * chunkSize).fill(NO_DEPOSIT));
  const placed = new Set<string>();
  const isOnShore = (hex: Axial) => neighbors(hex).some((n) => isWater(n));
  for (const [{ c, i, hex }, id] of placeSources(queue, start)) {
    codes[c]![i] = depositDef(id).code;
    placed.add(hexKey(hex));
  }
  for (const { code, share } of DEPOSITS.filter((d) => 'share' in d)) {
    let wanted = Math.round((queue.length * share) / 100);
    for (const { c, i, hex, ring } of queue) {
      if (wanted === 0) break;
      const crowded = [hex, ...neighbors(hex)].some((n) => placed.has(hexKey(n)));
      // Beside water it could close the only way between two lakes, or along the edge.
      if (ringRoom.get(ring)! === 0 || crowded || isOnShore(hex)) continue;
      codes[c]![i] = code;
      placed.add(hexKey(hex));
      ringRoom.set(ring, ringRoom.get(ring)! - 1);
      wanted--;
    }
  }
  return codes.map((chunk) => chunk.join(''));
}
