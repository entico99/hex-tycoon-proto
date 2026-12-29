import { DIRECTIONS, type Axial } from './hex.ts';
import type { SimState } from './state.ts';

export type PortWay = 'in' | 'out';

/** How the six sides of a hub are set (D32). It follows from its corridors, so it is never saved. */
export interface Ports {
  /** In DIRECTIONS order. Null is a side that nothing uses. */
  readonly sides: readonly (PortWay | null)[];
  /** The side that each corridor uses, by corridor id. */
  readonly byCorridor: ReadonlyMap<number, number>;
}

/** The sides of a hex, the one that faces another hex best first. Whole numbers only. */
function sidesToward(from: Axial, to: Axial): number[] {
  const [q, r] = [to.q - from.q, to.r - from.r];
  const facing = DIRECTIONS.map((d) => q * d.q + r * d.r + (q + r) * (d.q + d.r));
  return DIRECTIONS.map((_, i) => i).sort((a, b) => facing[b]! - facing[a]! || a - b);
}

/**
 * Sets the sides of a hub. What comes in goes first and turns the side it arrives at to IN. What
 * goes out takes the nearest side that is not IN. While something goes out, one side is kept for
 * it, so sides never stand in the way of a corridor.
 */
export function portsOf({ structures, corridors }: Pick<SimState, 'structures' | 'corridors'>, id: number): Ports {
  const hexes = new Map(structures.map((s) => [s.id, s.hex]));
  const center = hexes.get(id)!;
  const sides: (PortWay | null)[] = DIRECTIONS.map(() => null);
  const byCorridor = new Map<number, number>();
  const outgoing = corridors.filter((c) => c.from === id);
  const mostIn = sides.length - (outgoing.length > 0 ? 1 : 0);
  for (const c of corridors.filter((x) => x.to === id)) {
    const isOpen = sides.filter((way) => way === 'in').length < mostIn;
    const side = sidesToward(center, hexes.get(c.from)!).find((i) => isOpen || sides[i] === 'in')!;
    sides[side] = 'in';
    byCorridor.set(c.id, side);
  }
  for (const c of outgoing) {
    const side = sidesToward(center, hexes.get(c.to)!).find((i) => sides[i] !== 'in')!;
    sides[side] = 'out';
    byCorridor.set(c.id, side);
  }
  return { sides, byCorridor };
}
