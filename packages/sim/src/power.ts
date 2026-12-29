import { distance } from './hex.ts';
import type { Structure } from './state.ts';
import { structureDef } from './structures.ts';

/** Structures that share one supply. Power is made and used in the same tick, never stored (D25). */
export interface PowerGrid {
  readonly pylons: readonly Structure[];
  /** Everything in the ring of any of these pylons that makes or uses power, in id order. */
  readonly members: readonly Structure[];
}

/** How far a structure hands on power, in hexes. Zero for everything but pylons. */
export const powerRange = ({ kind }: Pick<Structure, 'kind'>): number => structureDef(kind).power?.range ?? 0;

/** Pylons join by overhead wire if their rings can meet, so no hex ever lies in two grids. */
export const isWired = (a: Structure, b: Structure): boolean =>
  a !== b && distance(a.hex, b.hex) <= powerRange(a) + powerRange(b);

const isReached = (s: Structure, pylons: readonly Structure[]): boolean =>
  pylons.some((p) => distance(p.hex, s.hex) <= powerRange(p));

/** The grids follow from where the pylons stand, so nothing about them has to be saved. */
export function powerGrids(structures: readonly Structure[]): PowerGrid[] {
  let open = structures.filter((s) => powerRange(s) > 0);
  if (open.length === 0) return [];
  const users = structures.filter(({ kind }) => {
    const { makes = 0, uses = 0 } = structureDef(kind).power ?? {};
    return makes + uses > 0;
  });
  const grids: PowerGrid[] = [];
  while (open.length > 0) {
    const pylons = [open[0]!];
    // Grows while it is walked, until no pylon is left that joins.
    for (const pylon of pylons) {
      pylons.push(...open.filter((p) => !pylons.includes(p) && isWired(pylon, p)));
    }
    open = open.filter((p) => !pylons.includes(p));
    grids.push({ pylons, members: users.filter((s) => isReached(s, pylons)) });
  }
  return grids;
}

export interface PowerReport {
  /** Milli-units per second made in the last tick. */
  readonly made: number;
  /** What the grid makes and uses with every member at full speed. */
  readonly canMake: number;
  readonly canUse: number;
}

export function reportPower({ members }: PowerGrid): PowerReport {
  let [made, canMake, canUse] = [0, 0, 0];
  for (const { kind, speed } of members) {
    const { makes = 0, uses = 0 } = structureDef(kind).power!;
    made += Math.floor((makes * speed) / 1000);
    canMake += makes;
    canUse += uses;
  }
  return { made, canMake, canUse };
}

/**
 * Turns the time each structure could work into the time it can work with the power there is.
 * In a shortage every user gets the same share. With too much, every maker gives the same share
 * and burns only that. Whole milliseconds, rounded so that a grid never uses more than it makes.
 * The result has an entry for every structure in a grid, and none for the rest.
 */
export function sharePower(
  structures: readonly Structure[],
  work: ReadonlyMap<number, number>,
): ReadonlyMap<number, number> {
  const shared = new Map<number, number>();
  for (const { members } of powerGrids(structures)) {
    let [supply, demand] = [0, 0];
    for (const { id, kind } of members) {
      const { makes = 0, uses = 0 } = structureDef(kind).power!;
      supply += makes * work.get(id)!;
      demand += uses * work.get(id)!;
    }
    for (const { id, kind } of members) {
      const ms = work.get(id)!;
      if (structureDef(kind).power!.makes) shared.set(id, demand >= supply ? ms : Math.ceil((ms * demand) / supply));
      else shared.set(id, supply >= demand ? ms : Math.floor((ms * supply) / demand));
    }
  }
  return shared;
}
