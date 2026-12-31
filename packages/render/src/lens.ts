import {
  add, blockersOf, distance, equals, hexKey, isShort, isThrottled, isWired, neighbors, powerReports, resourceDef,
  RESOURCES, structureDef,
  type Axial, type Blocker, type ChannelId, type Corridor, type CorridorStatus, type PowerNode, type Structure, type StructureKind,
} from '@hex/sim';
import { remember } from './remember.ts';

/** The channel to point out, how well everything runs, what is held up (D49), or null for the normal map. */
export type Lens = ChannelId | 'throughput' | 'blockers' | null;

/** The mark of each blocker, on the map and in the legend. The shape differs too, not only the colour. */
export const BLOCKER_MARKS: Readonly<Record<Blocker, string>> = {
  unpowered: '⚡', deficit: '⚠', input: '…', output: '■', waste: 'W',
};

/** Whether the lens points out a building. */
export const isShown = (structure: Structure, lens: Lens): boolean =>
  (lens === 'blockers' ? structure.cutOff || blockersOf(structure).length > 0 : concerns(structure.kind, lens));

/** Whether the lens points out a corridor. Lines that join nothing have no status. */
export const showsFlow = (channel: ChannelId, status: CorridorStatus | undefined, lens: Lens): boolean =>
  (lens === 'blockers' ? status === undefined || status === 'blocked' || status === 'filtered'
    : lens === null || lens === 'throughput' || lens === channel);

/** Whole percent of full speed, or null for a building that does not work with goods. */
export function shownSpeed({ kind, speed, status }: Structure): number | null {
  const { recipe, slots } = structureDef(kind);
  return recipe && slots.length > 0 && status !== 'packed' ? Math.floor(speed / 10) : null;
}

/** Whether a kind of structure has anything to do with a channel. */
export function concerns(kind: StructureKind, lens: Lens): boolean {
  const { slots, power, ecology } = structureDef(kind);
  if (lens === null || lens === 'blockers') return true;
  if (lens === 'throughput') return slots.length > 0;
  if (lens === 'power') return power !== undefined;
  if (lens === 'ecology') return ecology !== undefined;
  return slots.some((s) => resourceDef(s.resource).channel === lens);
}

/** Put before a flow rate. Solids are the normal case and stay bare. */
export const flowPrefix = (channel: ChannelId): string =>
  channel === 'solids' ? '' : `${RESOURCES.find((r) => r.channel === channel)?.label ?? ''} `;

/** A rate as the map writes it. Smaller changes are not worth a redraw. */
export const shownFlow = (milli: number): string => (milli > 0 && milli < 50 ? '<0.1' : (milli / 1000).toFixed(1));

/** For how many game ticks a corridor stays lit after goods moved, so that small batches do not flicker. */
export const LIT_TICKS = 10;

/**
 * The corridors where goods move, by the tick in which they last did (D62). Only the flow counts: a
 * corridor that is held up may still move a little. The light on corridors for Water and the mites follow it.
 */
export function litCorridors(before: ReadonlyMap<number, number>, corridors: readonly Corridor[], tick: number): ReadonlyMap<number, number> {
  return new Map(corridors.flatMap(({ id, flow }): [number, number][] => {
    const last = flow > 0 ? tick : before.get(id);
    // A tick from the future is from another game.
    return last !== undefined && last <= tick && tick - last < LIT_TICKS ? [[id, last]] : [];
  }));
}

/** `powerReports`, worked out once for each list of buildings. The map asks for it several times. */
export const reportsOf = remember(powerReports);

export interface Wire {
  readonly from: Axial;
  readonly to: Axial;
  /** Power flows in the grid right now. */
  readonly live: boolean;
  /** Its grid makes less than its users ask for. */
  readonly short: boolean;
}

/** Overhead wires: between joined nodes, and from the nearest node to each building it serves. */
export function powerWires(structures: readonly Structure[]): Wire[] {
  return reportsOf(structures).flatMap((report) => {
    const { nodes, members } = report.grid;
    const [live, short] = [report.used > 0, isShort(report)];
    return [
      ...nodes.flatMap((a, i) =>
        nodes.slice(i + 1).filter((b) => isWired(a, b)).map((b) => ({ from: a.hex, to: b.hex, live, short })),
      ),
      ...members.map((m) => {
        const nearest = nodes.reduce((best, n) => (distance(n.hex, m.hex) < distance(best.hex, m.hex) ? n : best));
        return { from: nearest.hex, to: m.hex, live, short };
      }),
    ].filter(({ from, to }) => !equals(from, to)); // on the node itself
  });
}

export interface RingHex {
  readonly hex: Axial;
  /** Indexes of the edges on the outside of the ring. */
  readonly edges: readonly number[];
}

/** The hexes that these nodes serve together, with the outline around them. Land in the fog is left out (D43). */
export function powerRing(nodes: readonly PowerNode[], isKnown: (hex: Axial) => boolean): RingHex[] {
  const reached = new Map<string, Axial>();
  for (const { hex: center, range } of nodes) {
    for (let q = -range; q <= range; q++) {
      for (let r = Math.max(-range, -q - range); r <= Math.min(range, -q + range); r++) {
        const hex = add(center, { q, r });
        if (isKnown(hex)) reached.set(hexKey(hex), hex);
      }
    }
  }
  return [...reached.values()].map((hex) => ({
    hex, edges: neighbors(hex).flatMap((n, i) => (reached.has(hexKey(n)) ? [] : [i])),
  }));
}

/** Whole percent of what they could do that the users on short grids get, by structure id (D38). */
export const shortShares = (structures: readonly Structure[]): ReadonlyMap<number, number> =>
  new Map(reportsOf(structures).filter(isShort).flatMap(({ grid, efficiency }) =>
    grid.members.filter(isThrottled).map((s) => [s.id, Math.floor(efficiency / 10)] as const)));

/** Whole points, as shown. The map redraws only when one of these changes. */
export const ecologyPoints = (level: number): number => Math.round(level / 1000);

/** How strongly to tint a hex, from -1 for the dirtiest land to 1 for the best. */
export const ecologyTint = (level: number): number => (level - 50_000) / 50_000;
