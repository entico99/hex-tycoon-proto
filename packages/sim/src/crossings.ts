import { credit } from './economy.ts';
import { crosses, distance, wayBetween, type Axial } from './hex.ts';
import type { Corridor, GameMap, SimState } from './state.ts';
import { terrainDef } from './terrain.ts';
import { survey } from './world.ts';

/** The first of these on the straight way between two hexes, or undefined if the way is clear. */
export function firstInTheWay<T extends { readonly hex: Axial }>(
  from: Axial, to: Axial, sites: readonly T[],
): T | undefined {
  const between = sites.filter((s) => crosses(from, to, s.hex));
  return between.sort((a, b) => distance(from, a.hex) - distance(from, b.hex))[0];
}

/** Ground that a new corridor cannot cross, and why. */
export interface GroundBlock {
  readonly hex: Axial;
  /** 'fog' for land nobody has looked at. It is refused whatever lies there, so it gives nothing away. */
  readonly ground: 'fog' | 'blocked';
  readonly label: string;
}

const groundBlock = (map: GameMap, hex: Axial): GroundBlock | undefined => {
  const known = survey(map, hex);
  if (known.kind === 'fog') return { hex, ground: 'fog', label: 'Unexplored land' };
  if (known.kind !== 'known') return undefined;
  const { label, noCorridor } = terrainDef(known.terrain.id);
  return noCorridor ? { hex, ground: 'blocked', label } : undefined;
};

/**
 * The first ground on the straight way between two hexes that stops a new corridor (D34). Along an
 * edge, one side that is open is enough: the corridor then runs on the shore.
 */
export function groundInTheWay(map: GameMap, from: Axial, to: Axial): GroundBlock | undefined {
  for (const hexes of wayBetween(from, to)) {
    const blocks = hexes.map((hex) => groundBlock(map, hex));
    if (blocks.every((b) => b !== undefined)) return blocks.find((b) => b.ground === 'fog') ?? blocks[0];
  }
  return undefined;
}

/** Takes a corridor away with a full refund, and marks both of its ends. */
export function cut(state: SimState, corridor: Corridor): SimState {
  const ends = [corridor.from, corridor.to];
  return credit(
    {
      ...state,
      corridors: state.corridors.filter((c) => c !== corridor),
      structures: state.structures.map((s) => (ends.includes(s.id) ? { ...s, cutOff: true } : s)),
    },
    corridor.paid,
  );
}

/**
 * No corridor ever runs through a building it does not stop at (D24). An order that would do that is
 * refused, so only corridors from older saves are ever cut.
 */
export function resolveCrossings(state: SimState): { readonly state: SimState; readonly cut: number } {
  const at = new Map(state.structures.map((s) => [s.id, s.hex]));
  const crossing = state.corridors.filter((c) => firstInTheWay(at.get(c.from)!, at.get(c.to)!, state.structures));
  return { state: crossing.reduce(cut, state), cut: crossing.length };
}
