import type { ChannelId } from './channels.ts';
import { add, distance, type Axial } from './hex.ts';
import type { SimState } from './state.ts';
import type { StructureKind } from './structures.ts';

/** A layout to repeat elsewhere. Hexes are relative to its centre. */
export interface Blueprint {
  readonly structures: readonly { readonly kind: StructureKind; readonly hex: Axial }[];
  /** Corridors, as positions in `structures`. */
  readonly links: readonly { readonly from: number; readonly to: number; readonly channel?: ChannelId }[];
}

/** Copies the buildings around a hex and the corridors between them. */
export function captureBlueprint(state: SimState, center: Axial, radius: number): Blueprint {
  const inside = state.structures.filter((s) => distance(s.hex, center) <= radius);
  const at = new Map(inside.map((s, i) => [s.id, i]));
  return {
    structures: inside.map(({ kind, hex }) => ({
      kind, hex: add(hex, { q: 0 - center.q, r: 0 - center.r }),
    })),
    links: state.corridors.flatMap((c) => {
      const [from, to] = [at.get(c.from), at.get(c.to)];
      return from === undefined || to === undefined ? [] : [{ from, to, channel: c.channel }];
    }),
  };
}
