import { portsOf, type Ports, type SimState } from '@hex/sim';

type Layout = Pick<SimState, 'structures' | 'corridors' | 'pieces'>;

/** Whether everything that decides the sides of buildings is the same: where they stand and what joins them. */
export function sameLayout(a: Layout, b: Layout): boolean {
  if (a.pieces !== b.pieces || a.structures.length !== b.structures.length || a.corridors.length !== b.corridors.length) return false;
  if (a.structures !== b.structures && !a.structures.every((s, i) => {
    const t = b.structures[i]!;
    return s.id === t.id && s.kind === t.kind && s.facing === t.facing && s.forced === t.forced
      && s.hex.q === t.hex.q && s.hex.r === t.hex.r;
  })) return false;
  return a.corridors === b.corridors || a.corridors.every((c, i) => {
    const d = b.corridors[i]!;
    return c.id === d.id && c.from === d.from && c.to === d.to && c.pieces === d.pieces;
  });
}

/** `portsOf`, worked out once for each building until the layout changes. A redraw asks for it many times. */
export function createPortCache(): (state: SimState, id: number) => Ports {
  let last: SimState | undefined;
  let known = new Map<number, Ports>();
  return (state, id) => {
    if (state !== last) {
      if (!last || !sameLayout(last, state)) known = new Map();
      last = state;
    }
    let ports = known.get(id);
    if (!ports) known.set(id, ports = portsOf(state, id));
    return ports;
  };
}
