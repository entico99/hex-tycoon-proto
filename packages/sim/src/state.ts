import { assertChunkSize, type ChunkCoord } from './chunk.ts';

/** Plain JSON data only: no classes, Maps, functions or undefined. */
export interface SimState {
  /** Ticks completed. */
  readonly tick: number;
  /** Simulated time in whole milliseconds. Integers avoid float drift. */
  readonly elapsedMs: number;
  /**
   * Phase 0 only: a rolling value fed by the seeded PRNG, so that the determinism
   * test has something real to compare. It has no gameplay meaning.
   */
  readonly probe: number;
  readonly map: {
    readonly chunkSize: number;
    readonly chunks: readonly ChunkCoord[];
  };
}

export interface MapConfig {
  readonly chunkSize: number;
  /** Chunks from -radius to +radius on both chunk axes. */
  readonly chunkRadius: number;
}

export const DEFAULT_MAP: MapConfig = { chunkSize: 8, chunkRadius: 1 };

export function createInitialState(config: MapConfig = DEFAULT_MAP): SimState {
  const { chunkSize, chunkRadius } = config;
  assertChunkSize(chunkSize);
  if (!Number.isSafeInteger(chunkRadius) || chunkRadius < 0) {
    throw new RangeError(`Chunk radius must be a non-negative integer, got ${chunkRadius}`);
  }
  const chunks: ChunkCoord[] = [];
  for (let cr = -chunkRadius; cr <= chunkRadius; cr++) {
    for (let cq = -chunkRadius; cq <= chunkRadius; cq++) chunks.push({ cq, cr });
  }
  return { tick: 0, elapsedMs: 0, probe: 0, map: { chunkSize, chunks } };
}
