import type { ChannelId } from './channels.ts';
import { add, distance, type Axial } from './hex.ts';
import { wrongEnd } from './ports.ts';
import type { Corridor, SimState } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';

/** A layout to repeat elsewhere. Hexes are relative to its centre. */
export interface Blueprint {
  readonly structures: readonly {
    readonly kind: StructureKind; readonly hex: Axial; readonly facing?: number;
  }[];
  /** Pieces of longer corridors. */
  readonly pieces: readonly {
    readonly hex: Axial; readonly in: number; readonly out: number; readonly channel: ChannelId;
  }[];
  /** Links between buildings side by side, as positions in `structures`. */
  readonly links: readonly { readonly from: number; readonly to: number; readonly channel?: ChannelId }[];
}

/** Copies the buildings and pieces around a hex, and the links between them. */
export function captureBlueprint(state: SimState, center: Axial, radius: number): Blueprint {
  // A tap stands only on its source, so a copy of it would fit almost nowhere (D58).
  const inside = state.structures.filter((s) => distance(s.hex, center) <= radius && !structureDef(s.kind).taps);
  const at = new Map(inside.map((s, i) => [s.id, i]));
  // Those that need another one to lean on come last, so that the copy can be ordered in this order.
  const siteOf = (id: number) => inside[at.get(id)!]!;
  const leans = ({ from, to }: { from: number; to: number }) => wrongEnd(siteOf(from), siteOf(to), []) !== undefined;
  // An older save can hold more corridors out than a building may have now (D37). The copy gets the first.
  const isExtra = (c: Corridor) => structureDef(siteOf(c.from).kind).singleOut === true
    && state.corridors.find((o) => o.from === c.from && at.has(o.to)) !== c;
  const between = state.corridors.filter((c) => c.pieces.length === 0 && at.has(c.from) && at.has(c.to) && !isExtra(c));
  const links = [...between.filter((c) => !leans(c)), ...between.filter(leans)];
  const moved = (hex: Axial) => add(hex, { q: 0 - center.q, r: 0 - center.r });
  return {
    structures: inside.map(({ kind, hex, facing }) => ({ kind, facing, hex: moved(hex) })),
    pieces: state.pieces.filter((p) => distance(p.hex, center) <= radius)
      .map((p) => ({ hex: moved(p.hex), in: p.in, out: p.out, channel: p.channel })),
    links: links.map((c) => ({ from: at.get(c.from)!, to: at.get(c.to)!, channel: c.channel })),
  };
}
