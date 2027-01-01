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

/** One number per chunk, for chunks up to 32,767 away from the middle. */
const chunkId = (cq: number, cr: number): number => cq * 0x10000 + cr;

const places = new WeakMap<readonly ChunkCoord[], ReadonlyMap<number, number>>();

/** Where a chunk is in a list of chunks, or undefined. Takes the same time however large the region is. */
export function placeOf(chunks: readonly ChunkCoord[], cq: number, cr: number): number | undefined {
  let known = places.get(chunks);
  if (!known) places.set(chunks, (known = new Map(chunks.map((c, i) => [chunkId(c.cq, c.cr), i]))));
  return known.get(chunkId(cq, cr));
}

/** A list with one chunk replaced by a newer version of itself. */
export function withChunk<C extends ChunkCoord>(chunks: readonly C[], place: number, chunk: C): readonly C[] {
  const next = [...chunks];
  next[place] = chunk;
  const known = places.get(chunks);
  if (known) places.set(next, known);
  return next;
}

export const chunkKey = (chunk: ChunkCoord): string => `${chunk.cq},${chunk.cr}`;
