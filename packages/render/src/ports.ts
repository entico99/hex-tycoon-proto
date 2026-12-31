import { portsOf, portViews, type Piece, type Ports, type PortView, type SimState, type Structure } from '@hex/sim';

type Layout = Pick<SimState, 'structures' | 'corridors' | 'pieces'>;

/** A ghost of a corridor gives a new list with the same pieces for every move of the mouse. */
const samePieces = (a: readonly Piece[], b: readonly Piece[]): boolean =>
  a === b || (a.length === b.length && a.every((p, i) => {
    const o = b[i]!;
    return p === o || (p.id === o.id && p.in === o.in && p.out === o.out && p.channel === o.channel
      && p.hex.q === o.hex.q && p.hex.r === o.hex.r);
  }));

/** Whether everything that decides the sides of buildings is the same: where they stand and what joins them, and for a yard its good. */
export function sameLayout(a: Layout, b: Layout): boolean {
  if (!samePieces(a.pieces, b.pieces) || a.structures.length !== b.structures.length || a.corridors.length !== b.corridors.length) return false;
  if (a.structures !== b.structures && !a.structures.every((s, i) => {
    const t = b.structures[i]!;
    return s.id === t.id && s.kind === t.kind && s.facing === t.facing && s.forced === t.forced && s.stores === t.stores
      && s.hex.q === t.hex.q && s.hex.r === t.hex.r;
  })) return false;
  return a.corridors === b.corridors || a.corridors.every((c, i) => {
    const d = b.corridors[i]!;
    return c.id === d.id && c.from === d.from && c.to === d.to && c.pieces === d.pieces;
  });
}

export interface PortCache {
  of(state: SimState, id: number): Ports;
  /** What its sides show. */
  views(state: SimState, id: number): readonly (PortView | null)[];
  /** The building with this id. */
  site(state: SimState, id: number): Structure;
}

/** `portsOf`, worked out once for each building until the layout changes. A redraw asks for it many times. */
export function createPortCache(): PortCache {
  let last: SimState | undefined;
  let known = new Map<number, Ports>();
  let seen = new Map<number, readonly (PortView | null)[]>();
  let sites: ReadonlyMap<number, Structure> = new Map();
  const look = (state: SimState) => {
    if (state === last) return;
    if (!last || !sameLayout(last, state)) [known, seen] = [new Map(), new Map()];
    if (state.structures !== last?.structures) sites = new Map(state.structures.map((s) => [s.id, s]));
    last = state;
  };
  return {
    of(state, id) {
      look(state);
      let ports = known.get(id);
      if (!ports) known.set(id, ports = portsOf(state, id));
      return ports;
    },
    views(state, id) {
      look(state);
      let views = seen.get(id);
      if (!views) seen.set(id, views = portViews(state, id));
      return views;
    },
    site(state, id) {
      look(state);
      return sites.get(id)!;
    },
  };
}
