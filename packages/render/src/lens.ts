import {
  add, distance, hexKey, isWired, neighbors, powerGrids, powerRange, reportPower, resourceDef,
  RESOURCES, structureDef,
  type Axial, type ChannelId, type Structure, type StructureKind,
} from '@hex/sim';

/** The channel to point out, or null for the normal map. */
export type Lens = ChannelId | null;

/** Whether a kind of structure has anything to do with a channel. */
export function concerns(kind: StructureKind, lens: Lens): boolean {
  const { slots, power, ecology } = structureDef(kind);
  if (lens === null) return true;
  if (lens === 'power') return power !== undefined;
  if (lens === 'ecology') return ecology !== undefined;
  return slots.some((s) => resourceDef(s.resource).channel === lens);
}

/** Put before a flow rate. Solids are the normal case and stay bare. */
export const flowPrefix = (channel: ChannelId): string =>
  channel === 'solids' ? '' : `${RESOURCES.find((r) => r.channel === channel)?.label ?? ''} `;

/** A rate as the map writes it. Smaller changes are not worth a redraw. */
export const shownFlow = (milli: number): string => (milli / 1000).toFixed(1);

export interface Wire {
  readonly from: Axial;
  readonly to: Axial;
  /** The grid makes power right now. */
  readonly live: boolean;
}

/** Overhead wires: between joined pylons, and from the nearest pylon to each building it serves. */
export function powerWires(structures: readonly Structure[]): Wire[] {
  return powerGrids(structures.filter((s) => s.status !== 'packed')).flatMap((grid) => {
    const { pylons, members } = grid;
    const live = reportPower(grid).made > 0;
    return [
      ...pylons.flatMap((a, i) =>
        pylons.slice(i + 1).filter((b) => isWired(a, b)).map((b) => ({ from: a.hex, to: b.hex, live })),
      ),
      ...members.map((m) => {
        const [first, ...rest] = pylons;
        const nearest = rest.reduce(
          (best, p) => (distance(p.hex, m.hex) < distance(best.hex, m.hex) ? p : best), first!,
        );
        return { from: nearest.hex, to: m.hex, live };
      }),
    ];
  });
}

export interface RingHex {
  readonly hex: Axial;
  /** Indexes of the edges on the outside of the ring. */
  readonly edges: readonly number[];
}

/** The hexes that pylons serve together, with the outline around them. */
export function powerRing(pylons: readonly Pick<Structure, 'hex' | 'kind'>[]): RingHex[] {
  const reached = new Map<string, Axial>();
  for (const pylon of pylons) {
    const range = powerRange(pylon);
    for (let q = -range; q <= range; q++) {
      for (let r = Math.max(-range, -q - range); r <= Math.min(range, -q + range); r++) {
        const hex = add(pylon.hex, { q, r });
        reached.set(hexKey(hex), hex);
      }
    }
  }
  return [...reached.values()].map((hex) => ({
    hex, edges: neighbors(hex).flatMap((n, i) => (reached.has(hexKey(n)) ? [] : [i])),
  }));
}

/** Whole points, as shown. The map redraws only when one of these changes. */
export const ecologyPoints = (level: number): number => Math.round(level / 1000);

/** How strongly to tint a hex, from -1 for the dirtiest land to 1 for the best. */
export const ecologyTint = (level: number): number => (level - 50_000) / 50_000;
