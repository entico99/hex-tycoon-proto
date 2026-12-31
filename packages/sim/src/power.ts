import { depositDef } from './deposits.ts';
import { distance, type Axial } from './hex.ts';
import type { Structure } from './state.ts';
import { structureDef } from './structures.ts';

/** What hands on power to every hex within its range: a pylon or a tap. */
export interface PowerNode {
  readonly hex: Axial;
  readonly range: number;
}

/** Structures that share one supply. Power is made and used in the same tick, never stored (D25). */
export interface PowerGrid {
  readonly nodes: readonly PowerNode[];
  /** Everything in the ring of any of these nodes that makes or uses power, in id order. */
  readonly members: readonly Structure[];
}

/** How far a structure hands on power, in hexes. Zero for everything but pylons and taps. */
export const powerRange = ({ kind }: Pick<Structure, 'kind'>): number => structureDef(kind).power?.range ?? 0;

/** Milli-units per second that a building makes at full speed. A tap makes what its source gives (D58). */
export const makesOf = ({ kind, source }: Pick<Structure, 'kind' | 'source'>): number =>
  (source ? depositDef(source).source?.makes : undefined) ?? structureDef(kind).power?.makes ?? 0;

/** Nodes join by overhead wire if their rings can meet, so no hex ever lies in two grids. */
export const isWired = (a: PowerNode, b: PowerNode): boolean =>
  a !== b && distance(a.hex, b.hex) <= a.range + b.range;

/** Whether any of these nodes brings power to a hex. */
export const reaches = (nodes: readonly PowerNode[], hex: Axial): boolean =>
  nodes.some((n) => distance(n.hex, hex) <= n.range);

/** The grids follow from what stands where, so nothing about them has to be saved. */
export function powerGrids(structures: readonly Structure[]): PowerGrid[] {
  let open: PowerNode[] = structures.filter((s) => powerRange(s) > 0).map((s) => ({ hex: s.hex, range: powerRange(s) }));
  const users = structures.filter((s) => makesOf(s) + (structureDef(s.kind).power?.uses ?? 0) > 0);
  const grids: PowerGrid[] = [];
  while (open.length > 0) {
    const nodes = [open[0]!];
    // Grows while it is walked, until no node is left that joins.
    for (const node of nodes) {
      nodes.push(...open.filter((n) => !nodes.includes(n) && isWired(node, n)));
    }
    open = open.filter((n) => !nodes.includes(n));
    grids.push({ nodes, members: users.filter((s) => reaches(nodes, s.hex)) });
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

export function reportPower({ members }: PowerGrid): PowerReport {
  let [used, supply, demand, canUse] = [0, 0, 0, 0];
  for (const member of members) {
    const { kind, speed, wants } = member;
    const { uses = 0 } = structureDef(kind).power!;
    used += Math.floor((uses * speed) / 1000);
    supply += makesOf(member);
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
): ReadonlyMap<number, number> {
  const shared = new Map<number, number>();
  for (const { members } of powerGrids(structures)) {
    let [supply, demand] = [0, 0];
    for (const member of members) {
      const ms = work.get(member.id)!;
      supply += makesOf(member) * ms;
      demand += (structureDef(member.kind).power!.uses ?? 0) * ms;
    }
    for (const member of members) {
      const { id } = member;
      const ms = work.get(id)!;
      if (makesOf(member) > 0) shared.set(id, demand >= supply ? ms : Math.ceil((ms * demand) / supply));
      else shared.set(id, supply >= demand ? ms : Math.floor((ms * supply) / demand));
    }
  }
  return shared;
}
