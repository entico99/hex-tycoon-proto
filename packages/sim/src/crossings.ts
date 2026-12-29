import { credit } from './economy.ts';
import { crosses, distance, type Axial } from './hex.ts';
import type { Corridor, SimState } from './state.ts';

/** The first of these on the straight way between two hexes, or undefined if the way is clear. */
export function firstInTheWay<T extends { readonly hex: Axial }>(
  from: Axial, to: Axial, sites: readonly T[],
): T | undefined {
  const between = sites.filter((s) => crosses(from, to, s.hex));
  return between.sort((a, b) => distance(from, a.hex) - distance(from, b.hex))[0];
}

/** Takes a corridor away with a full refund, and marks both of its ends. */
function cut(state: SimState, corridor: Corridor): SimState {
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
