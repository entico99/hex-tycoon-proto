import {
  applyCommand, buildingAt, canReadSignal, canRotate, clearances, entries, equals, hexKey, isClaimed, isStorage, isThrottled, lineProblem, linesOf, openJobs,
  pieceAt, powerReports, reaches, resourceDef, structureDef, survey, UNIT, UNREADABLE_SIGNAL,
  type Axial, type SimState, type Structure,
} from '@hex/sim';
import type { TooltipView } from '@hex/ui';
import {
  asPlanned, cargoLabel, describeFlow, describeOpenLines, describeSource, describeWork, isJoined, jobLabel, jobStatus, structureName, tapMode, turnSummary, wasteJam, type Mode,
} from './panel.ts';

/** A tooltip stays short. The panel tells the rest. */
const FLOWS_SHOWN = 4;

const stockLine = ({ kind, stock }: Structure): string[] => {
  const held = entries(stock).filter(([, n]) => n > 0);
  if (held.length === 0) return isStorage(kind) ? ['Empty'] : [];
  return [held.map(([id, n]) => `${(n / UNIT).toFixed(1)} ${resourceDef(id).label}`).join(', ')];
};

function describeBuilding(state: SimState, structure: Structure): string[] {
  const { id, hex, status, venting, cutOff } = structure;
  const work = describeWork(structure);
  const report = powerReports(state.structures).find((r) => reaches(r.grid.nodes, hex));
  const flows = state.corridors.flatMap((c) =>
    (c.from === id ? describeFlow(state, c, `→ ${structureName(state, c.to)}`).slice(0, 1)
      : c.to === id ? describeFlow(state, c, `← ${structureName(state, c.from)}`).slice(0, 1) : []));
  return [
    ...(work ? [work] : []),
    ...(status !== 'packed' && status !== 'short-power' && isThrottled(structure) && report ? [`⚠ Power shortage: its grid gives ${Math.floor(report.efficiency / 10)}%`] : []),
    ...(venting ? [`⚠ Venting: ${wasteJam(state, id)}`] : []),
    ...describeOpenLines(state, id).slice(0, 1),
    ...(cutOff ? ['⚠ A corridor was cut here'] : []),
    ...stockLine(structure),
    ...(venting ? clearances(state, structure).slice(0, 1).map(({ resource }) => `${resourceDef(resource).label} must leave before it can be removed`) : []),
    ...(canRotate(structure.kind) ? [`R rotates it: ${turnSummary(state, { type: 'turn', structure: id, facing: (structure.facing + 5) % 6 })}`] : []),
    ...flows.slice(0, FLOWS_SHOWN),
    ...(flows.length > FLOWS_SHOWN ? [`and ${flows.length - FLOWS_SHOWN} more corridors`] : []),
  ];
}

/** What stands or lies on a hex, or what can be done with it. Null off the map. */
function describeHex(state: SimState, hex: Axial, planning: boolean): TooltipView | null {
  const known = survey(state.map, hex);
  if (known.kind === 'outside') return null;
  const jobs = openJobs(state).filter((j) => 'hex' in j && equals(j.hex, hex)).map((j) => `${jobLabel(state, j)}: ${jobStatus(state, j)}`);
  if (known.kind === 'fog') {
    const scout = applyCommand(state, asPlanned({ type: 'scout', hex }, planning));
    return { title: known.landmark ? `${known.landmark.label}, unexplored` : 'Unexplored', lines: [...describeSource(state, known.landmark), ...jobs, ...(jobs.length > 0 ? [] : [scout.ok ? 'The bot can go and look' : scout.reason])] };
  }
  if (known.kind === 'unreadable') {
    return { title: UNREADABLE_SIGNAL, lines: [canReadSignal(state, hex) ? 'Your sensors can read this now' : 'It cannot be read yet', ...jobs] };
  }
  const building = buildingAt(state, hex);
  if (building) return { title: structureDef(building.kind).label, lines: [...describeBuilding(state, building), ...jobs] };
  const piece = pieceAt(state, hex);
  if (piece) {
    const line = linesOf(state).find((l) => l.pieces.includes(piece))!;
    const corridor = state.corridors.find((c) => c.pieces.includes(piece.id));
    return {
      title: `Corridor: ${cargoLabel(piece.channel)}`,
      lines: corridor && isJoined(state, line)
        ? describeFlow(state, corridor, `${structureName(state, corridor.from)} → ${structureName(state, corridor.to)}`)
        : [`⚠ It carries nothing yet. ${lineProblem(state, line) ?? ''}.`],
    };
  }
  const title = [known.terrain, known.deposit].flatMap((d) => (d ? [d.label] : [])).join(', ');
  const gives = describeSource(state, known.deposit);
  if (isClaimed(state.map, hex) || jobs.length > 0) return { title, lines: [...gives, ...(jobs.length > 0 ? jobs : ['Your land'])] };
  const claim = applyCommand(state, asPlanned({ type: 'claim', hex }, planning));
  const spent = claim.ok ? Math.round((state.expansion.bankedEu - claim.state.expansion.bankedEu) / UNIT) : 0;
  return { title, lines: [...gives, claim.ok ? (spent > 0 ? `Can be claimed for ${spent} EU` : 'Can be claimed') : claim.reason] };
}

export interface HoverInfo {
  readonly tooltip: TooltipView | null;
  /** A click here would be refused in this mode. */
  readonly refused: boolean;
}

/**
 * `describeHover`, worked out once for each hex until something else that it depends on changes. The
 * state is a new object after every game step, so nothing here is ever older than one step.
 */
export function createHoverCache(): typeof describeHover {
  let last: readonly unknown[] = [];
  let known = new Map<string, HoverInfo>();
  return (state, mode, hex, planning = false) => {
    const from = [state, mode, planning];
    if (from.some((x, i) => x !== last[i])) known = new Map();
    last = from;
    const key = hexKey(hex);
    let info = known.get(key);
    if (!info) known.set(key, info = describeHover(state, mode, hex, planning));
    return info;
  };
}

/** What to tell about the hex under the mouse. In a mode, why a click there would do nothing comes first. */
export function describeHover(state: SimState, mode: Mode | null, hex: Axial, planning = false): HoverInfo {
  const about = describeHex(state, hex, planning);
  if (!about) return { tooltip: null, refused: false };
  if (!mode || mode.type === 'sides' || mode.type === 'claim') return { tooltip: about, refused: false };
  const tap = tapMode(state, mode, hex, planning);
  const command = tap.type === 'command' ? tap.command : undefined;
  const result = command && applyCommand(state, asPlanned(command, planning));
  const reason = tap.type === 'refused' ? tap.reason : result && !result.ok ? result.reason : undefined;
  if (reason && mode.type === 'turn') {
    return { tooltip: { title: 'Blocked by a corridor', lines: [`${reason}, or choose Disconnect and turn in the panel`] }, refused: true };
  }
  if (reason) return { tooltip: { title: 'Not here', lines: [reason] }, refused: true };
  // Off its way, a mode has nothing to say, so the hex speaks for itself.
  return { tooltip: tap.type === 'none' ? about : null, refused: false };
}
