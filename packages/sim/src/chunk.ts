import type { Axial } from './hex.ts';

/** Chunks are size x size parallelograms in axial space, so they tile without gaps. */
export interface ChunkCoord {
  readonly cq: number;
  readonly cr: number;
}

export function assertChunkSize(size: number): void {
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new RangeError(`Chunk size must be a positive integer, got ${size}`);
  }
}

/** The chunk that contains a hex. Uses floor, so negative coordinates work. */
export function chunkOf(hex: Axial, size: number): ChunkCoord {
  assertChunkSize(size);
  return { cq: Math.floor(hex.q / size), cr: Math.floor(hex.r / size) };
}

/** Row-major index of a hex inside its chunk, in [0, size * size). */
export function localIndex(hex: Axial, size: number): number {
  const { cq, cr } = chunkOf(hex, size);
  return (hex.r - cr * size) * size + (hex.q - cq * size);
}

/** Every hex in a chunk, in localIndex order. */
export function chunkHexes(chunk: ChunkCoord, size: number): Axial[] {
  assertChunkSize(size);
  const hexes: Axial[] = [];
  for (let r = 0; r < size; r++) {
    for (let q = 0; q < size; q++) {
      hexes.push({ q: chunk.cq * size + q, r: chunk.cr * size + r });
    }
  }
  return hexes;
}

export const chunkKey = (chunk: ChunkCoord): string => `${chunk.cq},${chunk.cr}`;
