import { chunkHexes } from './chunk.ts';
import { distance, equals, neighbors, type Axial } from './hex.ts';
import { mix32 } from './prng.ts';
import type { GameMap } from './state.ts';
import type { TechId } from './techs.ts';

/** Something under the ground that only the right technology can read (D16). */
export interface DepositDef {
  readonly id: string;
  readonly label: string;
  /** One character per hex in the save. Never reuse or change one that has shipped. */
  readonly code: string;
  /** Without it, the hex is an unreadable signal: no type, no price, no claim. */
  readonly tech: TechId;
  /** Aim, in percent of the region. The limits in DEPOSIT_LIMITS win. */
  readonly share: number;
  /** Scales the claim price, on top of the terrain. */
  readonly claimPercent: number;
}

/** Numbers are placeholders for the balance pass. */
export const DEPOSITS = [
  { id: 'uranium', label: 'Uranium', code: 'u', tech: 'electricity', share: 4, claimPercent: 200 },
] as const satisfies readonly DepositDef[];

export type DepositId = (typeof DEPOSITS)[number]['id'];

export const NO_DEPOSIT = '.';

/** Keep a region readable, so that gated hexes never look like a broken map. */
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

/**
 * The deposits of a region, one string per chunk. They depend on the seed alone and are saved
 * with the map, so a technology only makes them readable and never rerolls them.
 *
 * Deposits never touch each other. A gated hex can therefore never wall off land behind it.
 */
export function generateDeposits(
  seed: number,
  { chunkSize, chunks }: Pick<GameMap, 'chunkSize'> & { chunks: readonly { cq: number; cr: number }[] },
  origin: Axial,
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
  for (const { code, share } of DEPOSITS) {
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
