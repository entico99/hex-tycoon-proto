import {
  canReadSignal, chunkHexes, chunkOf, DIRECTIONS, inMap, isClaimed, localIndex, neighbors, placeOf, survey,
  type Axial, type DepositDef, type GameMap, type MapChunk, type SimState, type TerrainId,
} from '@hex/sim';
import type { Size } from './camera.ts';
import type { Box, Within } from './layers.ts';
import { HEX_SIZE, hexToWorld, type Point } from './layout.ts';

/** What the land layer knows of one hex. */
export interface Cell {
  readonly hex: Axial;
  readonly center: Point;
  /** What the player may see here: a terrain, or why there is none. */
  readonly ground: TerrainId | 'fog' | 'unreadable' | 'readable';
  /** A source of power that the player can see, also through the fog if it is a landmark (D58). None under its tap, which covers it. */
  readonly source: DepositDef['source'];
  /** The sides where a rift on this hex goes on, as far as the player can tell. Undefined without a rift. */
  readonly crack: readonly number[] | undefined;
  /** Sides between claimed and unclaimed land, as indexes in DIRECTIONS. */
  readonly borders: readonly number[];
}

/** The cells of one chunk, and the box that holds their centres. */
interface Tile {
  readonly chunk: MapChunk;
  readonly cells: readonly Cell[];
  /** By localIndex. Undefined beyond the edge of the region. */
  readonly byIndex: readonly (Cell | undefined)[];
  readonly box: Box;
  readonly isFog: boolean;
}

/**
 * The land as it is drawn, chunk by chunk (D68). A region is large, so a change looks only at the
 * chunks around it, and a strip that comes into sight only at the chunks that it touches.
 */
export interface Region {
  readonly state: Pick<SimState, 'map' | 'techs'>;
  /** In the order of `map.chunks`. */
  readonly tiles: readonly Tile[];
  /** Hexes where a tap stands on its source. */
  readonly tapped: readonly Axial[];
}

const sameHex = (a: Axial, b: Axial) => a.q === b.q && a.r === b.r;

const isCrack = (map: GameMap, hex: Axial): boolean => {
  const known = survey(map, hex);
  return known.kind === 'known' && known.deposit?.crack === true;
};

function newTile(state: SimState, chunk: MapChunk, tapped: readonly Axial[]): Tile {
  const { map } = state;
  const byIndex = chunkHexes(chunk, map.chunkSize).map((hex): Cell | undefined => {
    if (!inMap(map, hex)) return undefined;
    const known = survey(map, hex);
    return {
      hex,
      center: hexToWorld(hex),
      ground:
        known.kind === 'known' ? known.terrain.id
        : known.kind === 'unreadable' ? (canReadSignal(state, hex) ? 'readable' : 'unreadable')
        : 'fog',
      source: tapped.some((t) => sameHex(t, hex)) ? undefined
        : (known.kind === 'known' ? known.deposit : known.kind === 'fog' ? known.landmark : undefined)?.source,
      crack: isCrack(map, hex) ? neighbors(hex).flatMap((n, i) => (isCrack(map, n) ? [i] : [])) : undefined,
      borders: isClaimed(map, hex) ? neighbors(hex).flatMap((n, i) => (isClaimed(map, n) ? [] : [i])) : [],
    };
  });
  const cells = byIndex.filter((c) => c !== undefined);
  const [xs, ys] = [cells.map((c) => c.center.x), cells.map((c) => c.center.y)];
  return {
    chunk, cells, byIndex, isFog: cells.every((c) => c.ground === 'fog'),
    box: { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) },
  };
}

const looksAlike = (a: Cell, b: Cell): boolean =>
  a.ground === b.ground && a.source?.tap === b.source?.tap && a.source?.makes === b.source?.makes &&
  a.borders.join() === b.borders.join() && a.crack?.join() === b.crack?.join();

/** The region after a change of the state, and the centres of what looks different. 'all' if it is another region. */
export function updateRegion(old: Region | undefined, state: SimState, tapped: readonly Axial[]): { region: Region; changed: readonly Point[] | 'all' } {
  const { map, techs } = state;
  const { chunks, chunkSize } = map;
  const isSame = old !== undefined && old.state.map.chunkSize === chunkSize && old.tiles.length === chunks.length &&
    old.tiles.every(({ chunk }, i) => chunk.cq === chunks[i]!.cq && chunk.cr === chunks[i]!.cr);
  if (!isSame) return { region: { state, tapped, tiles: chunks.map((chunk) => newTile(state, chunk, tapped)) }, changed: 'all' };

  const due = new Set<number>();
  const add = (cq: number, cr: number) => {
    const place = placeOf(chunks, cq, cr);
    if (place !== undefined) due.add(place);
  };
  chunks.forEach((chunk, i) => {
    if (chunk === old.tiles[i]!.chunk) return;
    due.add(i);
    // The border of land follows from both sides of it, and so does where a rift goes on.
    for (const d of DIRECTIONS) add(chunk.cq + d.q, chunk.cr + d.r);
  });
  const moved = [...old.tapped.filter((a) => !tapped.some((b) => sameHex(a, b))), ...tapped.filter((a) => !old.tapped.some((b) => sameHex(a, b)))];
  for (const hex of moved) {
    const { cq, cr } = chunkOf(hex, chunkSize);
    add(cq, cr);
  }
  // A technology can make signals readable.
  if (techs !== old.state.techs) old.tiles.forEach(({ isFog }, i) => isFog || due.add(i));

  const changed: Point[] = [];
  const tiles = old.tiles.map((tile, i) => {
    if (!due.has(i)) return tile;
    const next = newTile(state, chunks[i]!, tapped);
    next.cells.forEach((cell, n) => looksAlike(cell, tile.cells[n]!) || changed.push(cell.center));
    return next;
  });
  return { region: { state, tapped, tiles }, changed };
}

export const cellAt = ({ state: { map }, tiles }: Region, hex: Axial): Cell | undefined => {
  const { cq, cr } = chunkOf(hex, map.chunkSize);
  return tiles[placeOf(map.chunks, cq, cr) ?? -1]?.byIndex[localIndex(hex, map.chunkSize)];
};

/** The cells that lie within, in these boxes of the world. */
export const cellsIn = ({ tiles }: Region, near: readonly Box[], within: Within): Cell[] =>
  tiles.filter(({ box }) => near.some((b) => box.right > b.left && box.left < b.right && box.bottom > b.top && box.top < b.bottom))
    .flatMap(({ cells }) => cells.filter((c) => within(c.center)));

/** Every cell that is not under the fog. */
export const openCells = ({ tiles }: Region): Cell[] =>
  tiles.flatMap(({ isFog, cells }) => (isFog ? [] : cells.filter((c) => c.ground !== 'fog')));

/** How much room all of the region takes, in world units, if the start is in the middle. */
export const sizeOf = ({ tiles }: Region): Size => ({
  width: 2 * (HEX_SIZE + tiles.reduce((most, { box }) => Math.max(most, -box.left, box.right), 0)),
  height: 2 * (HEX_SIZE + tiles.reduce((most, { box }) => Math.max(most, -box.top, box.bottom), 0)),
});
