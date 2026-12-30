import { distance, type Axial } from './hex.ts';
import type { Structure } from './state.ts';
import { structureDef } from './structures.ts';
import { ORIGIN } from './world.ts';

/**
 * The core of the crash site, built into the first land (P6, D30). It is part of the ground: it takes
 * no hex, never moves and never runs out. It always reaches the first Scrap Fields, so a base can
 * restart from nothing (D40).
 */
export const CORE = { hex: ORIGIN, range: 1, makes: 2000 } as const;

/** What hands on power to every hex within its range: the core, a pylon or a Crystal Focus. */
export interface PowerNode {
  readonly hex: Axial;
  readonly range: number;
}

/** Structures that share one supply. Power is made and used in the same tick, never stored (D25). */
export interface PowerGrid {
  readonly nodes: readonly PowerNode[];
  /** Whether the core is one of the nodes. */
  readonly hasCore: boolean;
  /** Everything in the ring of any of these nodes that makes or uses power, in id order. */
  readonly members: readonly Structure[];
}

/** How far a structure hands on power, in hexes. Zero for everything but a pylon and a Crystal Focus. */
export const powerRange = ({ kind }: Pick<Structure, 'kind'>): number => structureDef(kind).power?.range ?? 0;

/** Nodes join by overhead wire if their rings can meet, so no hex ever lies in two grids. */
export const isWired = (a: PowerNode, b: PowerNode): boolean =>
  a !== b && distance(a.hex, b.hex) <= a.range + b.range;

/** Whether any of these nodes brings power to a hex. */
export const reaches = (nodes: readonly PowerNode[], hex: Axial): boolean =>
  nodes.some((n) => distance(n.hex, hex) <= n.range);

/** The grids follow from the core and what stands where, so nothing about them has to be saved. */
export function powerGrids(structures: readonly Structure[]): PowerGrid[] {
  let open: PowerNode[] = [
    CORE, ...structures.filter((s) => powerRange(s) > 0).map((s) => ({ hex: s.hex, range: powerRange(s) })),
  ];
  const users = structures.filter(({ kind }) => {
    const { makes = 0, uses = 0 } = structureDef(kind).power ?? {};
    return makes + uses > 0;
  });
  const grids: PowerGrid[] = [];
  while (open.length > 0) {
    const nodes = [open[0]!];
    // Grows while it is walked, until no node is left that joins.
    for (const node of nodes) {
      nodes.push(...open.filter((n) => !nodes.includes(n) && isWired(node, n)));
    }
    open = open.filter((n) => !nodes.includes(n));
    grids.push({ nodes, hasCore: nodes.includes(CORE), members: users.filter((s) => reaches(nodes, s.hex)) });
  }
  return grids;
}

export interface PowerReport {
  /** Milli-units per second used in the last tick. That is also what was made. */
  readonly used: number;
  /** What every maker gives at full speed. */
  readonly supply: number;
  /** What its users asked for in the last tick. One that has nothing to do asks for nothing (D38). */
  readonly demand: number;
  /** What its users would ask for if all of them ran at full speed. */
  readonly canUse: number;
  /** Supply / demand, 0 to 1000, and never above. Every user runs at this share of what it could. */
  readonly efficiency: number;
}

export function reportPower({ hasCore, members }: PowerGrid): PowerReport {
  let [used, supply, demand, canUse] = [0, hasCore ? CORE.makes : 0, 0, 0];
  for (const { kind, speed, wants } of members) {
    const { makes = 0, uses = 0 } = structureDef(kind).power!;
    used += Math.floor((uses * speed) / 1000);
    supply += makes;
    demand += Math.floor((uses * wants) / 1000);
    canUse += uses;
  }
  const efficiency = demand > supply ? Math.floor((supply * 1000) / demand) : 1000;
  return { used, supply, demand, canUse, efficiency };
}

/** A grid with its balance. */
export interface GridReport extends PowerReport {
  readonly grid: PowerGrid;
}

/** Every grid as it is now. Whatever is about to be moved is not a part of any. */
export const powerReports = (structures: readonly Structure[]): GridReport[] =>
  powerGrids(structures.filter((s) => s.status !== 'packed')).map((grid) => ({ grid, ...reportPower(grid) }));

/** Whether a user on a short grid runs slower than it could, whatever else holds it up. */
export const isThrottled = ({ kind, speed, wants }: Structure): boolean =>
  structureDef(kind).power?.uses !== undefined && speed < wants;

export const isShort = ({ efficiency }: PowerReport): boolean => efficiency < 1000;

/**
 * Turns the time each structure could work into the time it can work with the power there is.
 * In a shortage every user gets the same share of what it could do: supply / demand (D38). With too much, every maker gives the same share.
 * Whole milliseconds, rounded so that a grid never uses more than it makes.
 * The result has an entry for every structure in a grid, and none for the rest.
 */
export function sharePower(
  structures: readonly Structure[],
  work: ReadonlyMap<number, number>,
  dt: number,
): ReadonlyMap<number, number> {
  const shared = new Map<number, number>();
  for (const { hasCore, members } of powerGrids(structures)) {
    let [supply, demand] = [hasCore ? CORE.makes * dt : 0, 0];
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
