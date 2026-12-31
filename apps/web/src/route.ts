import {
  applyCommand, buildingAt, checkPiecePlace, equals, linesOf, openJobs, pieceAt, pieceWay, siteById, structureDef, survey,
  type Axial, type ChannelId, type SimState,
} from '@hex/sim';
import type { HoverInfo } from './hover.ts';
import {
  asPlanned, canEnd, cargoLabel, offersOf, plannedAt, startOf, tapMode, type LinkMode, type Mode,
} from './panel.ts';

/** A corridor that is dragged over the map. It is the same drawing as the one by clicks, and gives the same order. */
export interface Route {
  readonly mode: LinkMode;
  /** Why the corridor cannot get to where the mouse is. It stays as it was before. */
  readonly problem?: string;
}

/** What a drag from a hex draws: a corridor from a building that gives something, or on from an open end. Null if the drag is not for that. */
export function startRoute(state: SimState, mode: Mode | null, hex: Axial): LinkMode | null {
  if (mode?.type === 'link') {
    const { hexes = [] } = mode;
    const at = hexes.findIndex((h) => equals(h, hex));
    if (at >= 0) return { ...mode, hexes: hexes.slice(0, at + 1) };
    const start = startOf(state, mode);
    return start && equals(start, hex) ? { ...mode, hexes: [] } : null;
  }
  if (mode) return null;
  const site = buildingAt(state, hex) ?? plannedAt(state, hex);
  if (site) return offersOf(site).length > 0 ? { type: 'link', from: site.id, hexes: [] } : null;
  const piece = pieceAt(state, hex);
  if (!piece || state.corridors.some((c) => c.pieces.includes(piece.id))) return null;
  const isTip = linesOf(state).some((l) => !l.isRing && l.pieces.at(-1) === piece);
  return isTip ? { type: 'link', from: piece.id, channel: piece.channel, hexes: [] } : null;
}

/** The corridor once the mouse is on this hex. Going back over it takes it back. */
export function dragRoute(state: SimState, mode: LinkMode, hex: Axial, planning = false): Route {
  const { end: _, ...open } = mode;
  const { hexes = [] } = open;
  const start = startOf(state, mode);
  if (!start) return { mode: open, problem: 'That start is gone' };
  if (equals(start, hex)) return { mode: { ...open, hexes: [] } };
  const at = hexes.findIndex((h) => equals(h, hex));
  if (at >= 0) return { mode: { ...open, hexes: hexes.slice(0, at + 1) } };

  const isEnd = canEnd(state, hex);
  const blocked = isEnd ? undefined : checkPiecePlace(state, hex, openJobs(state));
  if (blocked) return { mode: open, problem: blocked };
  const way = pieceWay(state, hexes.at(-1) ?? start, hex, [start, ...hexes]);
  if (!way) return { mode: open, problem: 'No free way there over your land' };
  const next: LinkMode = { ...open, hexes: [...hexes, ...way] };
  if (isEnd) {
    const reason = refusal(state, { ...next, end: hex }, planning);
    return reason ? { mode: next, problem: reason } : { mode: { ...next, end: hex } };
  }
  const reason = refusal(state, next, planning);
  return reason ? { mode: open, problem: reason } : { mode: next };
}

/** The order that a corridor gives when the mouse lets go of it at its end. */
export function routeOrder(state: SimState, mode: LinkMode, planning: boolean) {
  const { end, ...open } = mode;
  const tap = end && tapMode(state, open, end, planning);
  return tap?.type === 'command' ? tap.command : undefined;
}

function refusal(state: SimState, mode: LinkMode, planning: boolean): string | undefined {
  const { end, hexes = [] } = mode;
  if (end) {
    const order = routeOrder(state, mode, planning);
    const result = order && applyCommand(state, asPlanned(order, planning));
    return result && !result.ok ? result.reason : undefined;
  }
  // The last piece again, as if it were clicked now.
  const tap = tapMode(state, { ...mode, hexes: hexes.slice(0, -1) }, hexes.at(-1)!, planning);
  return tap.type === 'refused' ? tap.reason : undefined;
}

const nameAt = (state: SimState, hex: Axial): string => {
  const site = buildingAt(state, hex) ?? plannedAt(state, hex);
  return site ? structureDef(site.kind).label : 'Corridor';
};

/** What the tooltip says during the drag. */
export function describeRoute(state: SimState, { mode, problem }: Route, hex: Axial, planning = false): HoverInfo {
  if (problem) {
    const isOutside = survey(state.map, hex).kind === 'outside';
    return { tooltip: isOutside ? null : { title: 'Not here', lines: [problem] }, refused: true };
  }
  const { from, hexes = [], end } = mode;
  if (hexes.length === 0 && !end) return { tooltip: null, refused: false };
  const pieces = hexes.length === 0 ? 'Side by side, no pieces' : `${hexes.length} ${hexes.length === 1 ? 'piece' : 'pieces'}`;
  if (!end) return { tooltip: { title: `Corridor, ${pieces}`, lines: ['Go on to a building or a corridor'] }, refused: false };
  const order = routeOrder(state, mode, planning);
  const channel: ChannelId | undefined = order && 'channel' in order ? order.channel : undefined;
  const site = siteById(state, from, openJobs(state));
  return {
    tooltip: {
      title: `${site ? structureDef(site.kind).label : 'Corridor'} → ${nameAt(state, end)}`,
      // What goes on from an open end may still switch its cargo when it joins (D62).
      lines: [channel && site ? `${pieces}, ${cargoLabel(channel)}` : pieces, planning ? 'Let go to add it to the plan' : 'Let go to build it'],
    },
    refused: false,
  };
}
