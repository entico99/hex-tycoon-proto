import { DIRECTIONS, type Axial } from './hex.ts';
import { oppositeSide } from './lines.ts';
import type { Piece } from './state.ts';
import { structureDef, type PortWay, type StructureKind } from './structures.ts';

/** Which way each side is set, in DIRECTIONS order. Null is a side that takes either. */
export type Sides = readonly (PortWay | null)[];

/** The same for a building with sides of its own, where 'none' is a wall without a port (D62). */
export type FixedSides = readonly (PortWay | 'none' | null)[];

/** A building, or one that is planned, with how it is turned and what the player set on its sides. */
export interface Sited {
  readonly id: number;
  readonly kind: StructureKind;
  readonly hex: Axial;
  /** How often it is turned by one side, 0 to 5. */
  readonly facing: number;
  /** Sides that the player forced, for storage only (D35). Empty for everything else. */
  readonly forced: Sides;
}

/** Two ends of a corridor, built or not. */
export interface Ends {
  readonly from: number;
  readonly to: number;
  /** Its pieces. None if the two buildings stand side by side. */
  readonly pieces?: readonly number[];
}

export const AUTO_SIDES: Sides = DIRECTIONS.map(() => null);

/** Storage of any tier: all its sides are Auto until the player forces them (D35). */
export const isStorage = (kind: StructureKind): boolean => structureDef(kind).bank === true;

/** Whether turning a building makes a difference: its sides are not all alike. */
export const canRotate = (kind: StructureKind): boolean => structureDef(kind).sides !== undefined;

/** A Junction, where corridors join and split (D63). */
export const isRelay = (kind: StructureKind): boolean => structureDef(kind).relay !== undefined;

/** Whether it has sides worth showing. */
export const hasPorts = (kind: StructureKind): boolean => isStorage(kind) || isRelay(kind) || canRotate(kind);

/** What the sides of a building are fixed to, by its kind and rotation or by the player. */
export function fixedSides({ kind, facing, forced }: Pick<Sited, 'kind' | 'facing' | 'forced'>): FixedSides {
  const { sides } = structureDef(kind);
  if (sides) return DIRECTIONS.map((_, i) => sides[(i - facing + 6) % 6]!);
  return forced.length > 0 ? forced : AUTO_SIDES;
}

/** How squarely each side faces another hex. Whole numbers only. */
function facingOf(from: Axial, to: Axial): number[] {
  const [q, r] = [to.q - from.q, to.r - from.r];
  return DIRECTIONS.map((d) => q * d.q + r * d.r + (q + r) * (d.q + d.r));
}

/** The side that faces another hex, or two if the line runs right between them. */
export function sidesFacing(from: Axial, to: Axial): number[] {
  const facing = facingOf(from, to);
  const best = Math.max(...facing);
  return facing.flatMap((n, i) => (n === best ? [i] : []));
}

const allows = (fixed: FixedSides, side: number, way: PortWay): boolean =>
  fixed[side] === null || fixed[side] === way;

/** Whether a corridor fits a building by the side that faces its other end. */
export const fitsFacing = (site: Sited, other: Axial, way: PortWay): boolean =>
  sidesFacing(site.hex, other).some((i) => allows(fixedSides(site), i, way));

/**
 * Whether a corridor fits one of its two buildings. The side that faces the other end has to be set
 * the right way. If another corridor uses that side the opposite way, then a building with fixed
 * sides may use the side right next to it. So one depot can still serve a whole Grinder loop (D32).
 */
export function fitsSide(site: Sited, other: Pick<Sited, 'id' | 'hex'>, way: PortWay, links: readonly Ends[]): boolean {
  if (fitsFacing(site, other.hex, way)) return true;
  if (!canRotate(site.kind)) return false;
  const back = way === 'in' ? { from: site.id, to: other.id } : { from: other.id, to: site.id };
  if (!links.some((l) => l.from === back.from && l.to === back.to && !l.pieces?.length)) return false;
  const fixed = fixedSides(site);
  return sidesFacing(site.hex, other.hex).some((i) => [1, 5].some((by) => allows(fixed, (i + by) % 6, way)));
}

/** The end where a corridor does not fit, or undefined if it fits both. */
export function wrongEnd(from: Sited, to: Sited, links: readonly Ends[]): { site: Sited; way: PortWay } | undefined {
  if (!fitsSide(from, to, 'out', links)) return { site: from, way: 'out' };
  return fitsSide(to, from, 'in', links) ? undefined : { site: to, way: 'in' };
}

/** The rotation in which a building fits the most of these corridors. The first one of several. */
export function bestFacing(site: Sited, links: readonly Ends[], hexOf: (id: number) => Axial | undefined): number {
  if (!canRotate(site.kind)) return 0;
  const own = links.flatMap(({ from, to }) => {
    const id = from === site.id ? to : to === site.id ? from : undefined;
    const hex = id === undefined ? undefined : hexOf(id);
    return hex ? [{ other: { id: id!, hex }, way: from === site.id ? 'out' as const : 'in' as const }] : [];
  });
  const fits = DIRECTIONS.map(
    (_, facing) => own.filter(({ other, way }) => fitsSide({ ...site, facing }, other, way, links)).length,
  );
  return fits.indexOf(Math.max(...fits));
}

/** What decides which sides are used. A `SimState` has all of it. */
export interface PortLayout {
  readonly structures: readonly Sited[];
  readonly corridors: readonly (Ends & { readonly id: number })[];
  readonly pieces: readonly Piece[];
}

/** How the six sides of a building are used. It follows from its corridors, so it is never saved. */
export interface Ports {
  /** Null is a side that nothing uses. */
  readonly sides: Sides;
  /** The side that each corridor uses, by corridor id. */
  readonly byCorridor: ReadonlyMap<number, number>;
}

/**
 * Finds the side for each corridor of a building. What comes in goes first and turns the side it
 * arrives at to IN. What goes out takes the nearest side that is not IN. Only sides on Auto are
 * turned: fixed and forced ones stay. While something goes out, one side is kept for it. A line of
 * pieces always uses the side that its last piece lies at. Corridors that have a side of their own
 * go before one that leans on the side next to it, so that no two neighbours share a side (D60).
 */
export function portsOf({ structures, corridors, pieces }: PortLayout, id: number): Ports {
  const sites = new Map(structures.map((s) => [s.id, s]));
  const site = sites.get(id)!;
  const fixed = fixedSides(site);
  const sides: (PortWay | null)[] = DIRECTIONS.map(() => null);
  const byCorridor = new Map<number, number>();
  const outgoing = corridors.filter((c) => c.from === id);
  const isIn = (i: number) => fixed[i] === 'in' || sides[i] === 'in';
  const mostIn = outgoing.length > 0 && !fixed.includes('out') ? 5 : 6;

  /** The side that faces the other end best first. Of two alike, the one on the side the other end uses. */
  const ranked = (otherId: number, way: PortWay): number[] => {
    const other = sites.get(otherId)!;
    const facing = facingOf(site.hex, other.hex);
    const [q, r] = [other.hex.q - site.hex.q, other.hex.r - site.hex.r];
    const turn = (side: number) => Math.sign(q * DIRECTIONS[side]!.r - r * DIRECTIONS[side]!.q);
    let far = 0;
    if (!canRotate(site.kind) && canRotate(other.kind)) {
      const back = facingOf(other.hex, site.hex);
      const [end] = DIRECTIONS.map((_, i) => i)
        .filter((i) => allows(fixedSides(other), i, way === 'in' ? 'out' : 'in'))
        .sort((a, b) => back[b]! - back[a]! || a - b);
      far = turn(end!);
    }
    const match = (side: number) => (far !== 0 && turn(side) === far ? 0 : 1);
    return DIRECTIONS.map((_, i) => i)
      .sort((a, b) => facing[b]! - facing[a]! || match(a) - match(b) || a - b);
  };
  const use = (corridor: number, side: number, way: PortWay) => {
    sides[side] = way;
    byCorridor.set(corridor, side);
  };

  /** The side where a line of pieces ends. */
  const pieceSide = ({ pieces: ids = [] }: Ends, way: PortWay): number | undefined => {
    const end = way === 'in' ? ids.at(-1) : ids[0];
    const piece = pieces.find((p) => p.id === end);
    return piece && oppositeSide(way === 'in' ? piece.out : piece.in);
  };

  /** Whether a corridor ends on the side that faces its other end. */
  const isDirect = (c: Ends, way: PortWay) => {
    const other = way === 'in' ? c.from : c.to;
    return pieceSide(c, way) !== undefined
      || sidesFacing(site.hex, sites.get(other)!.hex).some((i) => allows(fixed, i, way) && !(way === 'out' && isIn(i)));
  };
  const directFirst = <T extends Ends>(links: readonly T[], way: PortWay): T[] => {
    const direct = new Set(links.filter((c) => isDirect(c, way)));
    return [...direct, ...links.filter((c) => !direct.has(c))];
  };
  /** The best side, or for a corridor that leans on another one, a free side beside it. */
  const pick = (c: Ends, way: PortWay, fits: (side: number) => boolean): number => {
    const otherId = way === 'in' ? c.from : c.to;
    const order = ranked(otherId, way);
    const open = order.filter(fits);
    if (isDirect(c, way)) return open[0] ?? order[0]!;
    const beside = sidesFacing(site.hex, sites.get(otherId)!.hex).flatMap((i) => [(i + 1) % 6, (i + 5) % 6]);
    return open.find((i) => sides[i] === null && beside.includes(i)) ?? open[0] ?? order[0]!;
  };

  for (const c of directFirst(corridors.filter((x) => x.to === id), 'in')) {
    const isOpen = fixed.filter((_, i) => isIn(i)).length < mostIn;
    use(c.id, pieceSide(c, 'in') ?? pick(c, 'in', (i) => allows(fixed, i, 'in') && (isOpen || isIn(i))), 'in');
  }
  for (const c of directFirst(outgoing, 'out')) {
    use(c.id, pieceSide(c, 'out') ?? pick(c, 'out', (i) => allows(fixed, i, 'out') && !isIn(i)), 'out');
  }
  return { sides, byCorridor };
}

/**
 * Two corridors of a building with fixed sides that would share one side, though they go to
 * different neighbours (D60). Goods and waste to the same neighbour may share it.
 */
export function sharedSide(layout: PortLayout, id: number): { side: number; links: readonly number[] } | undefined {
  const site = layout.structures.find((s) => s.id === id)!;
  if (!canRotate(site.kind)) return undefined;
  const { byCorridor } = portsOf(layout, id);
  const neighborOf = new Map(layout.corridors.map((c) => [c.id, c.pieces?.length ? `line ${c.id}` : `${c.from === id ? c.to : c.from}`]));
  for (let side = 0; side < 6; side++) {
    const links = [...byCorridor].flatMap(([link, at]) => (at === side ? [link] : []));
    if (new Set(links.map((l) => neighborOf.get(l))).size > 1) return { side, links };
  }
  return undefined;
}
