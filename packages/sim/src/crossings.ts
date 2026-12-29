import { sharedResources } from './corridors.ts';
import { credit } from './economy.ts';
import { crosses, distance, type Axial } from './hex.ts';
import { entries, type Amounts } from './resources.ts';
import type { Corridor, SimState, Structure } from './state.ts';

/** The first of these on the straight way between two hexes, or undefined if the way is clear. */
export function firstInTheWay<T extends { readonly hex: Axial }>(
  from: Axial, to: Axial, sites: readonly T[],
): T | undefined {
  const between = sites.filter((s) => crosses(from, to, s.hex));
  return between.sort((a, b) => distance(from, a.hex) - distance(from, b.hex))[0];
}

/** Divides what was paid by length. The parts always add up to the whole. */
function splitPaid(paid: Amounts, part: number, whole: number): [Amounts, Amounts] {
  const first = entries(paid).map(([id, n]) => [id, Math.floor((n * part) / whole)] as const);
  const taken = Object.fromEntries(first) as Amounts;
  return [taken, Object.fromEntries(entries(paid).map(([id, n]) => [id, n - taken[id]!]))];
}

/** Adds a corridor. If there is one like it, the better of the two stays and the other is refunded. */
function addCorridor(state: SimState, added: Corridor): SimState {
  const twin = state.corridors.find(
    (c) => c.from === added.from && c.to === added.to && c.channel === added.channel,
  );
  if (!twin) {
    const corridors = [...state.corridors, added].sort((a, b) => a.id - b.id);
    return { ...state, corridors };
  }
  const [best, spare] = added.tier > twin.tier ? [added, twin] : [twin, added];
  const kept = { ...twin, tier: best.tier, paid: best.paid };
  const corridors = state.corridors.map((c) => (c === twin ? kept : c));
  return credit({ ...state, corridors }, spare.paid);
}

/**
 * Runs a corridor through a structure on its way, or undefined if goods can never pass there. What
 * yards store is left out: it can change while a building goes up, and a half that does not fit it
 * then only stops and says why.
 */
function splice(state: SimState, corridor: Corridor, middle: Structure): SimState | undefined {
  const { id, from, to, channel, paid } = corridor;
  const [a, b] = [from, to].map((end) => state.structures.find((s) => s.id === end)!) as [Structure, Structure];
  const passes = (x: Structure, y: Structure) =>
    sharedResources(x.kind, y.kind, channel).length > 0 &&
    !state.corridors.some((c) => c.channel === channel && c.from === y.id && c.to === x.id);
  if (!passes(a, middle) || !passes(middle, b)) return undefined;
  const [first, second] = splitPaid(paid, distance(a.hex, middle.hex), distance(a.hex, b.hex));
  const half = { ...corridor, flow: 0, status: 'idle' } as const;
  const without = {
    ...state, nextId: state.nextId + 1, corridors: state.corridors.filter((c) => c !== corridor),
  };
  return addCorridor(
    addCorridor(without, { ...half, id, to: middle.id, paid: first }),
    { ...half, id: state.nextId, from: middle.id, paid: second },
  );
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

export interface Crossings {
  readonly state: SimState;
  readonly spliced: number;
  readonly cut: number;
}

/**
 * No corridor ever runs through a building it does not stop at (D24). One that would is joined to
 * that building. Oldest corridor first, nearest building first. An order that could not join is
 * refused, so only corridors from older saves are ever cut.
 */
export function resolveCrossings(state: SimState): Crossings {
  let [spliced, removed] = [0, 0];
  for (;;) {
    const at = new Map(state.structures.map((s) => [s.id, s.hex]));
    let found: { corridor: Corridor; middle: Structure } | undefined;
    for (const corridor of state.corridors) {
      const middle = firstInTheWay(at.get(corridor.from)!, at.get(corridor.to)!, state.structures);
      if (!middle) continue;
      found = { corridor, middle };
      break;
    }
    if (!found) return { state, spliced, cut: removed };
    // Both halves are shorter than the whole, so this always ends.
    const joined = splice(state, found.corridor, found.middle);
    if (joined) spliced++;
    else removed++;
    state = joined ?? cut(state, found.corridor);
  }
}
