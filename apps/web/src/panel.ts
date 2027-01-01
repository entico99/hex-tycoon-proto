import {
  absorptionAt, addJob, applyCommand, autoConnect, linkChanges, reconnect, cutByTurn, type FixedSides, type AnyLink, bestBend, bestRotation, lineProblem, linesOf, neighbors, nextShape, pieceAt, piecesOf, shapeOf, turnBend, canRotate, outTaken, fixedSides, isStorage, SIDE_NAMES, blockedMove, buildingAt, canReadSignal, captureBlueprint, claimFrontier, clearances, CORRIDOR_TIERS, BACKPACK_SLOTS, HAND_GRIND, isHaulGround, ORIGIN, packBeside, slotsTaken, ECOLOGY, ecologyAt, entries,
  distance, equals, funds, hasRoom, hexesOf, isClaimed, EU_VALUES, EXPANSION, euOf, JOB_TICK_MS, jobSite, jobTicks, loadOf, openJobs, orderedJobs, portsOf, quoteJob,
  amountOf, gives, homeFor, loadAmount, reservedAt, lacksRoom, leftOutNote, nextJob, packSlots, reliefFor, missingGoods, pickupMode, SOURCE_UNAVAILABLE, sourceList, UNPAID, type Quote,
  isShort, isThrottled, junctionCargo, powerRange, powerReports, reaches, refusedGoods, resourceDef, RESOURCES, scaleAmounts, siteById, storesOneGood, STRUCTURES, structureById, structureDef,
  canResearch, RESEARCH, researchProgress, workDef, type TechId,
  makesOf, sourceAt, tapFor, terrainAt, type DepositDef,
  stacksOf, stageOf, sumAmounts, type Stack, survey, techDef, terrainDef, ticksLeft, tripsFor, TOOL_TIERS, UNIT, UNREADABLE_SIGNAL, waitOf,
  type Amounts, type PortWay, type Axial, type Blueprint, type ChannelId, type Command, type Corridor, type CorridorStatus,
  type GridReport, type Job, type JobOrder, type ResourceId, type SimState, type Structure,
  lockOf, type StructureKind, type StructureStatus, type Bend, type Line, type Piece,
} from '@hex/sim';
import { LENSES } from './lenses.ts';
import type { BuildItem, PanelAction, PanelCell, PanelView, StockItem } from '@hex/ui';
import { buildingIcon, goodsIcon, ROBOT_ICON, techIcon } from './icons.ts';

/** What the next tap on the map does, if not select a hex. */
export type Mode =
  /** From a building or the open end of a line. The hexes are drawn one by one until a building ends it (D42). */
  | {
      readonly type: 'link';
      readonly from: number;
      readonly channel?: ChannelId;
      readonly hexes?: readonly Axial[];
      /** Only during a drag: the building or line under the mouse, where the corridor would end. */
      readonly end?: Axial;
    }
  /** A single piece of a corridor as a ghost. A tap elsewhere takes it there. */
  | { readonly type: 'piece'; readonly hex: Axial; readonly in: number; readonly out: number; readonly channel: ChannelId }
  | { readonly type: 'relocate'; readonly structure: number }
  | { readonly type: 'stamp'; readonly blueprint: Blueprint }
  /** A building that shows as a ghost with its corridors. A click on it builds it, one elsewhere takes it there. */
  | {
      readonly type: 'place';
      readonly kind: StructureKind;
      readonly hex: Axial;
      readonly facing: number;
      readonly connect: boolean;
      /** It was picked from the build bar: the ghost goes where the mouse goes, and stays for the next one. */
      readonly follows?: true;
      /** The player turned it, so it keeps its rotation on the way. */
      readonly turned?: true;
    }
  /** A building that stands, shown as it would be turned. A click on it turns it, one elsewhere leaves it (D61). */
  | { readonly type: 'turn'; readonly structure: number; readonly facing: number }
  /** The six sides of storage. A tap on the map leaves it. */
  | { readonly type: 'sides'; readonly structure: number }
  /** Stays on, so that several hexes can be claimed in a row. */
  | { readonly type: 'claim' };

/** What the player is looking at. */
export interface Focus {
  readonly hex: Axial | null;
  readonly mode: Mode | null;
  /** The job list is open instead of a hex. */
  readonly jobs: boolean;
  /** The robot is open: what it does, and what lies in its slots (D50). */
  readonly cargo?: boolean;
  /** The research panel is open (D53). */
  readonly research?: boolean;
  /** The player is asked whether to start over. */
  readonly restart?: boolean;
}

type TurnMode = Extract<Mode, { type: 'turn' }>;

export const NO_FOCUS: Focus = { hex: null, mode: null, jobs: false };

/** While planning, new jobs are staged. Commands that are not jobs ignore the flag. */
export const asPlanned = <T extends Command>(command: T, planning: boolean): T =>
  planning ? { ...command, staged: true } : command;

/** What a panel button does: a sim command, a new mode for the next tap, the panel of the robot, or a new game. */
export type Intent =
  | Command
  | { readonly type: 'mode'; readonly mode: Mode }
  | { readonly type: 'show-cargo' }
  | { readonly type: 'ask-restart' }
  | { readonly type: 'restart' };

export interface Panel {
  readonly view: PanelView | null;
  readonly intents: ReadonlyMap<string, Intent>;
}

const STRUCTURE_STATUS: Readonly<Record<StructureStatus, string>> = {
  idle: 'Idle',
  packed: 'Packed up, waiting to be moved',
  running: 'Running',
  'short-input': 'Short of input',
  'output-full': 'Output is full: move goods out faster',
  'waste-full': 'Waste is full',
  'off-grid': 'No power reaches it',
  'short-power': 'Slowed by a power shortage',
  'spare-power': 'Running: makes only what its grid uses',
};

const CORRIDOR_STATUS: Readonly<Record<CorridorStatus, string>> = {
  idle: 'nothing to move',
  flowing: 'flowing',
  limited: 'bottleneck, upgrade it',
  blocked: 'blocked, the far end is full',
  filtered: 'stopped',
};

const number = (micro: number) => (micro / UNIT).toFixed(1);
const rate = (milli: number) => (milli / 1000).toFixed(1);

const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;

const clock = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

export const price = (units: Amounts): string =>
  entries(units).map(([id, n]) => `${n} ${resourceDef(id).label}`).join(', ') || 'Free';

const bankedEu = ({ expansion }: SimState): number => Math.floor(expansion.bankedEu / UNIT);

const percent = (permille: number): string => `${Math.floor(permille / 10)}%`;

/** Supply and demand of the grid that is tightest, so that spare power elsewhere never hides a shortage. */
function powerItem(state: SimState): StockItem[] {
  const reports = powerReports(state.structures);
  const members = reports.filter((r) => r.grid.members.length > 0);
  const offGrid = state.structures.filter((s) => s.status === 'off-grid').length;
  if (members.length + offGrid === 0) return [];
  // Before the first vent is tapped there is no grid at all (D58).
  if (reports.length === 0) return [{ label: '⚠ Power', value: `none, ${offGrid} out of reach`, warns: true, wide: true }];
  const inUse = members.length > 0 ? members : reports;
  const spare = (r: GridReport) => r.supply - r.demand;
  const { supply, demand, efficiency } = inUse.reduce((worst, r) =>
    (r.efficiency < worst.efficiency || (r.efficiency === worst.efficiency && spare(r) < spare(worst)) ? r : worst));
  const short = inUse.filter(isShort).length;
  const balance = `${rate(supply)} / ${rate(demand)} needed`;
  if (short + offGrid === 0) return [{ label: 'Power', value: balance, wide: true }];
  const value = balance + (short > 0 ? `: ${percent(efficiency)}` : '') +
    (short > 1 ? `, ${short} grids short` : '') + (offGrid > 0 ? `, ${offGrid} out of reach` : '');
  return [{ label: '⚠ Power', value, warns: true, wide: true }];
}

export const stockItems = (state: SimState): StockItem[] => {
  const held = funds(state);
  return [
    // Waste in a Supply Depot pays for nothing.
    ...RESOURCES.flatMap(({ id, label, channel }) =>
      held[id] === undefined || channel === 'waste' ? [] : [{ label, value: String(Math.floor(held[id] / UNIT)) }],
    ),
    { label: 'EU', value: String(bankedEu(state)) },
    ...powerItem(state),
  ];
};

export type LinkMode = Extract<Mode, { type: 'link' }>;

/** Where a line starts: at a building, or at a piece that lies there. */
export const startOf = (state: SimState, { from }: LinkMode): Axial | undefined =>
  siteById(state, from, openJobs(state))?.hex ?? state.pieces.find((p) => p.id === from)?.hex;

/** The kind of goods of a new corridor. Only a building that gives several asks for one. */
function channelOf(state: SimState, { from, channel }: LinkMode): ChannelId {
  if (channel) return channel;
  const site = siteById(state, from, openJobs(state));
  const cargo = junctionCargo(state, from, openJobs(state));
  if (cargo) return cargo;
  const offered = site && structureDef(site.kind).slots.find((s) => s.offers);
  return offered ? resourceDef(offered.resource).channel : (state.pieces.find((p) => p.id === from)?.channel ?? 'solids');
}

/** The order for the line that is drawn so far, up to a building or piece, or left open. */
const lineOrder = (state: SimState, mode: LinkMode, end: Axial | null = null, hexes = mode.hexes ?? []) =>
  ({ type: 'line', from: mode.from, hexes, end, channel: channelOf(state, mode) }) as const;

/** What a building can give, by channel. A hub makes no waste, so it gives that only while it holds some. */
export function offersOf({ kind, stock = {} }: { readonly kind: StructureKind; readonly stock?: Amounts }) {
  const offered = structureDef(kind).slots.filter((s) => s.offers).map((s) => resourceDef(s.resource));
  return [...new Set(offered.map((r) => r.channel))].map((channel) => {
    const goods = offered.filter((r) => r.channel === channel);
    const isBare = channel === 'waste' && structureDef(kind).storageSlots !== undefined && !goods.some(({ id }) => stock[id]);
    return { channel, goods, isBare };
  });
}

/** The order that ends the line at a building or a piece. A line without a channel takes the first that fits there. */
function endOrder(state: SimState, mode: LinkMode, end: Axial, planning: boolean): Command {
  const { from, hexes = [] } = mode;
  const to = buildingAt(state, end)?.id ?? plannedAt(state, end)?.id;
  const isLink = hexes.length === 0 && to !== undefined && !state.pieces.some((p) => p.id === from);
  const site = mode.channel ? undefined : siteById(state, from, openJobs(state));
  const offers = site ? offersOf(site).filter((o) => !o.isBare) : [];
  const modes = offers.length > 1 ? offers.map(({ channel }) => ({ ...mode, channel })) : [mode];
  const orders = modes.map((m): Command =>
    (isLink ? { type: 'link', from, to, ...(m.channel ? { channel: m.channel } : {}) } : lineOrder(state, m, end)));
  return orders.find((o) => applyCommand(state, asPlanned(o, planning)).ok) ?? orders[0]!;
}

/** Whether there is something on a hex that a corridor can run into, now or in the plan. */
export const canEnd = (state: SimState, hex: Axial): boolean =>
  buildingAt(state, hex) !== undefined || plannedAt(state, hex) !== undefined ||
  piecesOf(state, openJobs(state)).some((p) => equals(p.hex, hex));

/**
 * What a tap means while a corridor is drawn. A free hex becomes its next piece, and a hex that is
 * drawn already goes again with all after it. A building or an open line ends it.
 */
function tapLine(state: SimState, mode: LinkMode, hex: Axial, planning: boolean): { readonly command?: Command; readonly drawn?: readonly Axial[] } {
  const { hexes = [] } = mode;
  const at = hexes.findIndex((h) => equals(h, hex));
  if (at >= 0) return { drawn: hexes.slice(0, at) };
  const start = startOf(state, mode);
  if (!start) return {};
  if (equals(start, hex)) return hexes.length > 0 ? { drawn: [] } : {};
  if (!canEnd(state, hex)) return { command: lineOrder(state, mode, null, [...hexes, hex]), drawn: [...hexes, hex] };
  return { command: endOrder(state, mode, hex, planning) };
}

/** What a tap on a hex does in a mode that takes several taps. */
export type Tap =
  | { readonly type: 'mode'; readonly mode: Mode }
  | { readonly type: 'command'; readonly command: Command }
  | { readonly type: 'refused'; readonly reason: string }
  | { readonly type: 'none' };

export function tapMode(state: SimState, mode: Mode, hex: Axial, planning = false): Tap {
  if (mode.type === 'place' || mode.type === 'piece') {
    if (!equals(mode.hex, hex)) return { type: 'mode', mode: moveGhost(state, mode, hex, planning) };
    return { type: 'command', command: mode.type === 'place' ? placeOrder(mode) : layOrder(mode) };
  }
  if (mode.type !== 'link') {
    const command = tapCommand(state, mode, hex, planning);
    return command ? { type: 'command', command } : { type: 'none' };
  }
  const { command, drawn } = tapLine(state, mode, hex, planning);
  if (!drawn) return command ? { type: 'command', command } : { type: 'none' };
  const result = command && applyCommand(state, asPlanned(command, planning));
  return result && !result.ok ? { type: 'refused', reason: result.reason } : { type: 'mode', mode: { ...mode, hexes: drawn } };
}

/** The command a tap on a hex gives in a mode, or undefined if there is nothing to act on. */
export function tapCommand(state: SimState, mode: Mode, hex: Axial, planning = false): Command | undefined {
  if (mode.type === 'stamp') return { type: 'stamp', blueprint: mode.blueprint, hex };
  if (mode.type === 'claim') return { type: 'claim', hex };
  if (mode.type === 'relocate') return { type: 'relocate', structure: mode.structure, hex };
  if (mode.type === 'turn') {
    const structure = structureById(state, mode.structure)!;
    return equals(structure.hex, hex) && structure.facing !== mode.facing ? turnOf(state, mode).command : undefined;
  }
  return mode.type === 'link' ? tapLine(state, mode, hex, planning).command : undefined;
}

export const plannedAt = (state: SimState, hex: Axial) =>
  openJobs(state).find((j): j is Extract<Job, { type: 'build' }> => j.type === 'build' && equals(j.hex, hex));

/** Hexes where a tap would work in this mode, or would if there were enough to pay for it. */
export function modeTargets(state: SimState, mode: Mode, planning = false): Axial[] {
  if (mode.type === 'place' || mode.type === 'piece' || mode.type === 'sides' || mode.type === 'turn') return [];
  if (mode.type === 'claim') return claimFrontier(state).map(({ hex }) => hex);
  const jobs = openJobs(state);
  const hexesFor = (type: Job['type']) =>
    jobs.flatMap((j) => (j.type === type && 'hex' in j ? [j.hex] : []));
  const tip = mode.type === 'link' ? (mode.hexes?.at(-1) ?? startOf(state, mode)) : undefined;
  const candidates =
    mode.type === 'link'
      ? (tip ? neighbors(tip) : [])
      : [...hexesOf(state.map).filter((h) => isClaimed(state.map, h)), ...hexesFor('claim')];
  return candidates.filter((hex) => {
    const command = tapCommand(state, mode, hex, planning);
    if (!command) return false;
    const result = applyCommand(state, asPlanned(command, planning));
    return result.ok || result.short === true;
  });
}

const seconds = (ticks: number): string => `${((ticks * JOB_TICK_MS) / 1000).toFixed(1)} s`;

/** Where the goods for an order come from, and what a switch or a missing path leaves out (D45). */
const sourceLines = (state: SimState, { sources, leftOut }: Pick<Quote, 'sources' | 'leftOut'>): string[] => {
  const note = leftOutNote(leftOut);
  return [...(sources.length > 0 ? [`Takes ${sourceList(state, sources)}`] : []), ...(note ? [note] : [])];
};

/** The switch "Allow Build Pickup" for all buildings of a type (D45). */
function offerPickup(state: SimState, kind: StructureKind, actions: Actions, label: string) {
  if (!structureDef(kind).pickup) return;
  const isOn = pickupMode(state, kind) === 'allow';
  actions.command(`${label}: ${isOn ? 'on' : 'off'}`, { type: 'pickup', kind, mode: isOn ? 'block' : 'allow' },
    isOn ? `Robots may take goods for building from every ${structureDef(kind).label}`
      : `Robots take nothing for building from any ${structureDef(kind).label}`);
}

/** What is known and worked on, and a button for each technology that still can be researched (D53, D54). */
function describeResearch(state: SimState, actions: Actions): string[] {
  const { active } = state.research;
  const known = RESEARCH.filter((t) => state.techs.includes(t));
  for (const tech of RESEARCH.filter((t) => !known.includes(t))) {
    const { label, components, effect = '' } = techDef(tech);
    const { used } = researchProgress(state, tech);
    if (tech === active) {
      actions.command(`Pause ${label}`, { type: 'research', tech: null }, 'What was used so far stays counted', techIcon(tech));
      continue;
    }
    const command = { type: 'research', tech } as const;
    const result = applyCommand(state, command);
    const so = used > 0 ? `${number(used)} used so far. ` : '';
    actions.add(`Research ${label}: ${price({ metal: components! })}`, command, result.ok, `${so}${effect}${result.ok ? '' : `. ${result.reason}`}`, techIcon(tech));
  }
  return [
    ...(known.length === RESEARCH.length ? ['Everything is researched.']
      : !canResearch(state) ? ['Research opens once a Research Studio stands. It uses up Components from a corridor, and needs power.']
        : active ? describeProgress(state, active) : ['Pick what the Research Studio should work on.']),
    ...known.map((t) => `Researched: ${techDef(t).label}. ${techDef(t).effect}.`),
  ];
}

/** How far the research is, and what every Studio does right now. */
function describeProgress(state: SimState, tech: TechId): string[] {
  const { used, total } = researchProgress(state, tech);
  const studios = state.structures.filter((s) => structureDef(s.kind).opensResearch);
  return [
    `Researching ${techDef(tech).label}: ${number(used)} of ${total / UNIT} Components used.`,
    ...studios.map((s) => `${structureName(state, s.id)}: ${describeWork(s)}`),
  ];
}

/** Collects buttons. Whether one is enabled always comes from the sim, through a dry run. */
class Actions {
  readonly list: PanelAction[] = [];
  readonly intents = new Map<string, Intent>();

  constructor(private readonly state: SimState, private readonly planning: boolean) {}

  command(label: string, command: Command, detail?: string, icon?: string) {
    const result = applyCommand(this.state, command);
    this.add(label, command, result.ok, result.ok ? detail : result.reason, icon);
  }

  /** A job, with its price and its time, or what is missing to pay for it. The button can open a mode instead. */
  order(label: string, command: JobOrder, effect = '', intent: Intent = command) {
    const result = applyCommand(this.state, asPlanned(command, this.planning));
    if (!result.ok) return this.add(label, intent, false, result.reason);
    const job = result.state.jobs.find((j) => j.id === this.state.nextId)!;
    const quote = quoteJob(this.state, job, this.planning ? openJobs(this.state) : undefined);
    // The work is nothing beside the walk, which no button counts.
    if (job.type === 'unload' || job.type === 'load') return this.add(label, intent, true, `The robot walks there${effect}`);
    const { eu, pays } = quote;
    const cost = eu === null ? price(pays) : `${eu} EU`;
    const trips = tripsFor(scaleAmounts(pays, UNIT));
    const hauling = trips > 1 ? `, ${trips} trips` : '';
    const time = seconds(jobTicks(result.state, job));
    // One that opens a ghost first shows there where its goods come from.
    const from = intent === command ? sourceLines(this.state, quote).map((line) => `. ${line}`).join('') : '';
    // Corridors have no price at all, so none is shown (D41).
    this.add(label, intent, true, `${job.type === 'upgrade' || job.type === 'lay' || job.type === 'gather' ? '' : `${cost}, `}${time}${hauling}${effect}${from}`);
  }

  add(label: string, intent: Intent, enabled = true, detail?: string, icon?: string) {
    const id = JSON.stringify(intent);
    this.intents.set(id, intent);
    this.list.push({ id, label, enabled, ...(detail === undefined ? {} : { detail }), ...iconOf(icon) });
  }
}

export const structureName = (state: SimState, id: number): string => {
  const { kind, hex } = siteById(state, id, openJobs(state))!;
  return `${structureDef(kind).label} (${hex.q},${hex.r})`;
};

const JOB_LABEL: Readonly<Record<Job['type'], string>> = {
  scout: 'Scout', signal: 'Re-scan', claim: 'Claim', build: 'Build', relocate: 'Move',
  gather: 'Gather by hand', grind: 'Grind by hand', load: 'Load', unload: 'Unload', walk: 'Walk to', link: 'Link', lay: 'Lay corridor piece', upgrade: 'Upgrade', retool: 'Better tools',
};

export function jobLabel(state: SimState, job: Job): string {
  const name = JOB_LABEL[job.type];
  const at = ({ q, r }: Axial) => `(${q},${r})`;
  switch (job.type) {
    case 'build': return `${name} ${structureDef(job.kind).label} ${at(job.hex)}`;
    case 'relocate': return `${name} ${structureDef(structureById(state, job.structure)!.kind).label} to ${at(job.hex)}`;
    case 'link': return `${name} ${structureName(state, job.from)} → ${structureName(state, job.to)}`;
    case 'upgrade': {
      const corridor = state.corridors.find((c) => c.id === job.corridor)!;
      const tier = CORRIDOR_TIERS[corridor.tier + 1]!.label;
      return `${tier} ${structureName(state, corridor.from)} → ${structureName(state, corridor.to)}`;
    }
    case 'load': return `${name} ${goodsList(job.paid) || resourceDef(job.resource).label} from ${structureName(state, job.structure)}`;
    case 'unload': return `${name} ${job.amount === null ? '' : `${amountOf(job.amount)} `}${resourceDef(job.resource).label} into ${structureName(state, job.structure)}`;
    case 'retool': return name;
    default: return `${name} ${at(job.hex)}`;
  }
}

const KEPT = `Storage Yards and Supply Depots always keep ${EU_VALUES
  .flatMap(({ resource, keep }) => (keep ? [`${keep} ${resourceDef(resource).label}`] : [])).join(', ')}.`;

/** What a yard stores, with a button for everything else it could. */
function describeYard({ id, kind, stores, stock }: Structure, actions: Actions): string[] {
  for (const { resource, accepts } of structureDef(kind).slots) {
    if (!accepts || resource === stores) continue;
    const { label } = resourceDef(resource);
    actions.command(`Store ${label}`, { type: 'assign', structure: id, resource }, `Only ${label} from now on`);
  }
  if (!stores) return ['Stores one kind of goods: the first that arrives.'];
  actions.command('Clear the choice', { type: 'assign', structure: id, resource: null }, 'Stores what arrives first');
  const label = (resource: ResourceId) => resourceDef(resource).label;
  const others = entries(stock).filter(([good, n]) => good !== stores && n > 0);
  return [
    `Stores only ${label(stores)}.`,
    ...others.map(([good]) => `The ${label(good)} here can be spent or sent on. No more comes in.`),
  ];
}

const sideList = (sides: FixedSides, way: PortWay): string =>
  sides.flatMap((s, i) => (s === way ? [SIDE_NAMES[i]!] : [])).join(', ');

const WAY_LABEL: Readonly<Record<PortWay, string>> = { in: 'IN', out: 'OUT' };

/** The six sides of storage: how many are in use, and which the player forced. */
function describeSides(state: SimState, { id, forced }: Structure, actions: Actions): string[] {
  const { sides } = portsOf(state, id);
  const using = (way: PortWay) => sides.filter((s) => s === way).length;
  const set = (['in', 'out'] as const).flatMap((way) =>
    forced.includes(way) ? [`${sideList(forced, way)} ${WAY_LABEL[way]}`] : []);
  actions.add('Set sides…', { type: 'mode', mode: { type: 'sides', structure: id } }, true, 'Auto, IN or OUT');
  return [
    `Sides: ${using('in')} IN, ${using('out')} OUT. Those on Auto set themselves when you link.`,
    ...(set.length > 0 ? [`Forced: ${set.join('. ')}.`] : []),
  ];
}

/** By one side, clockwise as seen on the screen with 1 (D62). `facing` counts the other way. */
const turned = (facing: number, way: 1 | -1): number => (facing + 6 - way) % 6;

/** What a turn would do, as the order itself works it out, and the laid corridors that stop it until the player agrees (D62). */
function turnOf(state: SimState, { structure: id, facing }: TurnMode) {
  const command = { type: 'rotate', structure: id, facing } as const;
  const result = applyCommand(state, { ...command, cut: true });
  const after = result.ok ? result.state : state;
  return { command, after, blocking: cutByTurn(state, after, id) };
}

/** How many corridors a turn keeps, adds and drops, in a few words. */
export function turnSummary(state: SimState, mode: TurnMode): string {
  const { kept, added, dropped } = linkChanges(state, turnOf(state, mode).after, mode.structure);
  const parts = [[kept.length, 'stay'], [added.length, 'join'], [dropped.length, 'detach']] as const;
  return parts.flatMap(([n, verb]) => (n > 0 ? [`${n} ${verb}${n === 1 ? (verb === 'detach' ? 'es' : 's') : ''}`] : [])).join(', ') || 'No corridors change';
}

/** The first step of turning a building that stands. Nothing happens before the player says so (D61). */
const startTurn = ({ id, facing }: Structure, way: 1 | -1): TurnMode => ({ type: 'turn', structure: id, facing: turned(facing, way) });

/** The sides of a building that can be turned, with a button that shows what a turn would do. */
function describeRotation(state: SimState, structure: Structure, actions: Actions): string[] {
  const mode = startTurn(structure, 1);
  actions.add('Rotate', { type: 'mode', mode }, true, `Shows it first. ${turnSummary(state, mode)}`);
  return describeFixed(fixedSides(structure));
}

/** A building that is being turned: what stays, what joins and what is dropped (D61). */
function describeTurning(state: SimState, mode: TurnMode, actions: Actions): string[] {
  const structure = structureById(state, mode.structure)!;
  const { command, after, blocking } = turnOf(state, mode);
  const isSame = structure.facing === mode.facing;
  if (blocking.length > 0) {
    actions.add('Disconnect and turn', { ...command, cut: true }, true, `Free. The pieces stay. ${turnSummary(state, mode)}`);
  } else actions.add('Turn it', command, !isSame, isSame ? 'It stands that way already' : `Free. ${turnSummary(state, mode)}`);
  actions.add('Rotate', { type: 'mode', mode: { ...mode, facing: turned(mode.facing, 1) } }, true, 'Turns by one side');
  const name = ({ from, to, channel, ...link }: AnyLink) => {
    const isIn = to === mode.structure;
    const pieces = 'pieces' in link ? link.pieces.length : 0;
    return `${isIn ? '←' : '→'} ${structureName(state, isIn ? from : to)}, ${cargoLabel(channel)}${pieces > 0 ? `, ${count(pieces, 'piece')}` : ''}`;
  };
  const { kept, added, dropped } = linkChanges(state, after, mode.structure);
  return [
    blocking.length > 0
      ? `Blocked by ${blocking.length === 1 ? 'a laid corridor' : `${blocking.length} laid corridors`}. Disconnect and turn, or press R to rotate on. Esc leaves it as it is.`
      : 'Click the building to turn it like this. R rotates on, Esc or right click leaves it as it is.',
    ...dropped.map((l) => `${blocking.some((c) => c.id === l.id) ? '⚠ Blocked by' : '✕ Detaches'} ${name(l)}`),
    ...added.map((l) => `+ Joins ${name(l)}`),
    ...kept.map((l) => `Stays ${name(l)}`),
    // What is dropped is listed already.
    ...reconnect(after, mode.structure).skipped.filter((s) => !dropped.some((l) => l.from === s.neighbor || l.to === s.neighbor)).map((s) => `Not connected: ${structureName(state, s.neighbor)}. ${s.reason}.`),
    ...describeFixed(fixedSides({ ...structure, facing: mode.facing })),
  ];
}

const describeFixed = (sides: FixedSides): string[] =>
  ([['in', 'Takes in'], ['out', 'Gives out']] as const).flatMap(([way, verb]) =>
    (sides.includes(way) ? [`${verb}: ${sideList(sides, way)}.`] : []));

/** One button for each side. It steps from Auto to IN to OUT, and passes over what a corridor rules out. */
function describeSideSettings(state: SimState, { id, forced }: Structure, actions: Actions): string[] {
  const steps = [null, 'in', 'out'] as const;
  const { sides } = portsOf(state, id);
  forced.forEach((way, i) => {
    const at = steps.indexOf(way);
    const options = [1, 2].map((by) => {
      const command = { type: 'side', structure: id, side: i, way: steps[(at + by) % 3]! } as const;
      return { command, result: applyCommand(state, command) };
    });
    const { command, result } = options.find((o) => o.result.ok) ?? options[0]!;
    const refused = options.flatMap(({ command: c, result: r }) =>
      (r.ok ? [] : [`${c.way ? `Not ${WAY_LABEL[c.way]}` : 'Not Auto'}: ${r.reason}`]))[0];
    const now = way ? `Forced ${WAY_LABEL[way]}` : `Auto${sides[i] ? `, now ${WAY_LABEL[sides[i]]}` : ''}`;
    actions.add(`${SIDE_NAMES[i]!}: ${now}`, command, result.ok,
      `Click for ${command.way ? `Force ${WAY_LABEL[command.way]}` : 'Auto'}${refused ? `. ${refused}` : ''}`);
  });
  return ['A forced side never changes by itself. It refuses corridors that go the other way.'];
}

/** A hub: how its slots work, and how they stand. */
function describeHub({ kind, stock }: Structure): string[] {
  const { slots } = structureDef(kind);
  const free = stacksOf(kind, stock).filter((s) => s.resource === null).length;
  const sizes = slots.map(({ resource }) => `${resourceDef(resource).stack} ${resourceDef(resource).label}`);
  return [
    `Each slot holds one good: ${sizes.slice(0, -1).join(', ')} or ${sizes.at(-1)}. ${count(free, 'slot')} free.`,
    ...(slots.some((s) => s.blocksRemoval && stock[s.resource]!)
      ? ['Waste stays until a corridor takes it to a building that clears it.'] : []),
  ];
}

const iconOf = (icon: string | undefined): { readonly icon?: string } => (icon ? { icon } : {});

const slotCell = ({ resource, amount, size }: Stack): PanelCell =>
  (resource === null
    ? { label: 'Empty', value: '', fill: 0 }
    : { label: resourceDef(resource).label, value: `${Math.floor(amount / UNIT)}/${size / UNIT}`, fill: amount / size });

/** The slots of storage, for the panel to draw. */
const slotCells = ({ kind, stock }: Structure): PanelCell[] => stacksOf(kind, stock).map(slotCell);

/**
 * One button for each channel that a building gives, so a corridor never carries the wrong thing. A
 * hub makes no waste, so its button for waste stays off until there is some in it.
 */
function offerLinks(
  state: SimState, from: number, kind: StructureKind, stock: Amounts, actions: Actions, planning: boolean, detail: string,
) {
  const taken = outTaken(state, from, planning ? openJobs(state) : orderedJobs(state));
  const cargo = junctionCargo(state, from);
  const offers = offersOf({ kind, stock }).filter((o) => !cargo || o.channel === cargo);
  for (const { channel, goods, isBare } of offers) {
    const what = offers.length === 1 ? '' : goods.length === 1 ? `${goods[0]!.label} ` : 'goods ';
    const mode: Mode = { type: 'link', from, ...(offers.length > 1 ? { channel } : {}) };
    const reason = taken ?? (isBare ? `Holds no ${goods[0]!.label}` : undefined);
    actions.add(`Link ${what}to…`, { type: 'mode', mode }, !reason, reason ?? detail);
  }
}

/** What a depot takes and gives, with a switch for every good. */
function describeDepot(state: SimState, { id, refuses }: Structure, actions: Actions): string[] {
  const goods = EU_VALUES.map(({ resource, eu }) => {
    const { label } = resourceDef(resource);
    const allow = refuses.includes(resource);
    actions.command(
      `${allow ? 'Allow' : 'Block'} ${label}`, { type: 'filter', structure: id, resource, allow },
      allow ? `Turns it into EU for good` : 'The depot stops taking it',
    );
    return `${label}: ${eu} EU each, ${allow ? 'blocked' : 'allowed'}`;
  });
  return [`Turns goods into EU for good. All depots share one bank: ${bankedEu(state)} EU.`, ...goods, KEPT];
}

/** What a claim takes from the bank and from storage, and what is still missing. */
function describeBudget(state: SimState, hex: Axial): string[] {
  const job = { ...UNPAID, id: 0, type: 'claim', hex, staged: false } as const;
  const { eu, fromBank, pays, shortEu } = quoteJob(state, job);
  const parts = entries(pays).map(([good, n]) => `${n} ${resourceDef(good).label} (${euOf({ [good]: n })} EU)`);
  return [
    `Budget: ${eu} EU. Remaining: ${shortEu} EU.`,
    `From the bank: ${fromBank} of ${bankedEu(state)} EU.`,
    ...(EXPANSION.storagePays ? [`From storage: ${parts.join(' + ') || 'nothing'}. ${KEPT}`] : []),
    ...(shortEu > 0 && !state.structures.some((s) => structureDef(s.kind).convertsToEu)
      ? ['Link goods to an Exploration Depot to bank EU.'] : []),
  ];
}

/** What a bot does for its job: fetch, bring or work, with the time for all of it. */
function progress(state: SimState, job: Job): string | undefined {
  const bot = state.bots.find((b) => b.job === job);
  if (!bot) return undefined;
  const left = `about ${seconds(ticksLeft(state, bot))} left`;
  const beside = packBeside(state, bot);
  const load = loadOf(job, beside);
  if (load) {
    const goods = entries(load.goods).map(([id, n]) => `${Math.ceil(n / UNIT)} ${resourceDef(id).label}`).join(', ');
    const trip = load.trips > 1 ? `, trip ${load.trip} of ${load.trips}` : '';
    const isBringing = stageOf(job, beside) === 'bringing';
    const from = isBringing || job.sources[0]?.from == null ? '' : ` at ${structureName(state, job.sources[0].from)}`;
    return `${isBringing ? 'bringing' : 'fetching'} ${goods}${from}${trip}, ${left}`;
  }
  const percent = Math.floor(100 * (1 - job.remainingTicks / jobTicks(state, job, [])));
  const walking = bot.next !== null || !equals(bot.hex, jobSite(state, job, []));
  return `${Math.max(0, percent)}% done, ${walking ? 'bot on its way, ' : ''}${left}`;
}

/** What a job still needs when its source is gone, or cannot be reached. */
function describeLost(job: Job): string {
  const lost = entries(missingGoods(job)).map(([id, n]) => `${amountOf(n)} ${resourceDef(id).label}`).join(', ');
  return lost ? `Needs ${lost} that it can fetch` : 'No claimed path leads there';
}

const canPay = (state: SimState, cost: Amounts): boolean =>
  entries(cost).every(([id, n]) => (funds(state)[id] ?? 0) >= n * UNIT);

/** Vents that the player has found, the nearest to the start first. */
const knownVents = ({ map }: SimState) => hexesOf(map).flatMap((hex) => {
  const known = survey(map, hex);
  return known.kind === 'known' && known.deposit?.source?.tap === 'vent' ? [{ hex, label: known.deposit.label }] : [];
}).sort((a, b) => distance(ORIGIN, a.hex) - distance(ORIGIN, b.hex));

/** The way to the first power: find a vent, claim the land up to it, and clamp it (D58). */
function ventHint(state: SimState): string {
  const clamp = tapFor('vent');
  const vents = knownVents(state);
  const own = vents.find(({ hex }) => isClaimed(state.map, hex) || openJobs(state).some((j) => j.type === 'claim' && equals(j.hex, hex)));
  const vent = own ?? vents[0];
  if (!vent) return 'Nothing runs without power, and power comes from heat vents. One lies close to your land: click the fog around it and send the robot to look.';
  const name = `${vent.label} at (${vent.hex.q},${vent.hex.r})`;
  if (!own) return `The robot found a ${name}. Claim the land up to it, then build a ${clamp.label} on it for the first power.`;
  if (canPay(state, clamp.cost)) return `There is enough for a ${clamp.label}. Build it on the ${name}: it gives the first power.`;
  return `Gather ${price(clamp.cost)} by hand on a Scrap Field, then build a ${clamp.label} on the ${name}: it gives the first power.`;
}

/** What comes after the first tap: power for a Scrap Field. */
function pylonHint(state: SimState): string | undefined {
  // Whoever has built something that uses power knows by now.
  if (state.structures.some((s) => structureDef(s.kind).power?.uses)) return undefined;
  const pylon = structureDef('pylon');
  const fields = hexesOf(state.map).filter((hex) => isClaimed(state.map, hex) && terrainAt(state.map, hex)?.byHand);
  if (lockOf(state, pylon.id) || fields.length === 0 || fields.some((hex) => isPowered(state, hex))) return undefined;
  const so = `No power reaches your Scrap Fields yet. A ${pylon.label} carries it on`;
  return canPay(state, pylon.cost) ? `${so}, and there is enough to build one.` : `${so}. Grind ${price(pylon.cost)} from Scrap by hand for one.`;
}

/** The next step of a game without any power, or else without storage. Undefined once there are both (D45, D58). */
export function openingHint(state: SimState): string | undefined {
  const has = (is: (def: ReturnType<typeof structureDef>) => boolean) => state.structures.some((s) => is(structureDef(s.kind))) ||
    openJobs(state).some((j) => j.type === 'build' && !j.staged && is(structureDef(j.kind)));
  const yard = structureDef('yard');
  if (!has((d) => d.taps !== undefined)) return ventHint(state);
  const next = pylonHint(state);
  if (next) return next;
  if (has((d) => d.bank === true)) return undefined;
  return canPay(state, yard.cost) ? `The robot carries enough for a ${yard.label}. Build one to keep more goods.`
    : `No storage yet. Gather ${price(yard.cost)} by hand on a Scrap Field, then build a ${yard.label}.`;
}

/** Grinding by hand works anywhere on the player's land (D48). */
const offerGrind = (actions: Actions, hex: Axial) =>
  actions.order(`Grind ${price(HAND_GRIND.makes)} by hand`, { type: 'grind', hex });

const goodsList = (goods: Amounts): string =>
  entries(goods).flatMap(([id, n]) => (n > 0 ? [`${amountOf(n)} ${resourceDef(id).label}`] : [])).join(', ');

/** Goods on the robot that no order has set aside. */
const freeCargo = (state: SimState): [ResourceId, number][] =>
  entries(sumAmounts(...state.bots.map((b) => b.cargo))).filter(([, held]) => held > 0);

const unloadLabel = (resource: ResourceId, held: number, where: string): string =>
  `Unload ${amountOf(held)} ${resourceDef(resource).label} ${where}`;

/** How many slots of the robot are in use, for the HUD and for buttons. */
export const cargoCount = (state: SimState): string =>
  `${packSlots(state, state.bots[0]!).filter((s) => s.resource !== null).length}/${BACKPACK_SLOTS}`;

/** The slots of the robot, with how much of each is set aside for a job. */
const cargoCells = (state: SimState): PanelCell[] => packSlots(state, state.bots[0]!).map((slot) => {
  const cell = { ...slotCell(slot), ...iconOf(slot.resource ? goodsIcon(slot.resource) : undefined) };
  return slot.reserved > 0 ? { ...cell, note: `${amountOf(slot.reserved)} reserved` } : cell;
});

/** What a bot does with goods that belong to no job, or undefined if it has none. */
function describeCargo(state: SimState, bot: SimState['bots'][number]): string | undefined {
  const goods = goodsList(bot.cargo);
  if (!goods) return undefined;
  const next = bot.job ? undefined : nextJob(state);
  const relief = next && lacksRoom(state, next, bot) ? reliefFor(state, bot) : undefined;
  return relief ? `Now: unloading into ${structureName(state, relief.home.id)}, to make room for the next job`
    : `The robot holds ${goods}, in ${slotsTaken(packBeside(state, bot))} of ${BACKPACK_SLOTS} slots. Orders can use it. See Cargo.`;
}

/** Orders whose goods are listed one by one for the robot. */
const RESERVED_SHOWN = 6;

/** The robot: what it does, what is set aside for which order, and buttons to put its goods down (D50). */
function describeRobot(state: SimState, actions: Actions): string[] {
  const bot = state.bots[0]!;
  const { job } = bot;
  const making = describeCargo(state, bot);
  const reserved = [...(job ? [job] : []), ...orderedJobs(state).filter((j) => j !== job)].flatMap((j) => {
    const onBoard = goodsList(sumAmounts(j.carried, ...j.sources.filter((s) => s.from === null).map((s) => ({ [s.resource]: s.amount }))));
    const waiting = sourceList(state, j.sources.filter((s) => s.from !== null));
    return [
      ...(onBoard ? [`Reserved on the robot: ${onBoard} for ${jobLabel(state, j)}`] : []),
      ...(waiting ? [`Reserved in storage: ${waiting} for ${jobLabel(state, j)}`] : []),
    ];
  });
  for (const [resource, held] of freeCargo(state)) {
    const home = homeFor(state, bot, resource);
    if (home) actions.order(unloadLabel(resource, held, `into ${structureName(state, home.id)}`), { type: 'unload', structure: home.id, resource });
    else actions.add(unloadLabel(resource, held, 'into storage'), { type: 'unload', structure: 0, resource }, false, `No storage in reach has room for ${resourceDef(resource).label}`);
  }
  if (job) offerCancel(state, job, actions);
  offerGrind(actions, isHaulGround(state.map, bot.hex) ? bot.hex : ORIGIN);
  const sizes = RESOURCES.flatMap(({ label, stack, channel }) => (channel === 'solids' ? [`${stack} ${label}`] : []));
  return [
    job ? `Now: ${jobLabel(state, job)}: ${jobStatus(state, job)}` : making?.startsWith('Now') ? making : 'Now: nothing to do.',
    ...reserved.slice(0, RESERVED_SHOWN),
    ...(reserved.length > RESERVED_SHOWN ? [`and ${reserved.length - RESERVED_SHOWN} more. See Jobs.`] : []),
    `A slot holds ${sizes.join(' or ')}.`,
    'Goods stay on the robot until an order uses them, you unload them, or a job needs the room. Load and unload from the panel of a building.',
  ];
}

export function jobStatus(state: SimState, job: Job): string {
  const active = progress(state, job);
  if (active) return active;
  const wait = waitOf(state, job);
  switch (wait.type) {
    case 'planned': return 'planned, not started. Start the plan under Jobs';
    case 'next': return 'ready, waiting for the bot';
    case 'earlier-job': return 'waiting for an earlier job';
    case 'other-bot': return 'waiting for another bot to finish here';
    case 'blocked': return wait.reason === SOURCE_UNAVAILABLE ? `${wait.reason}. ${describeLost(job)}` : wait.reason;
  }
}

/** A job is paid when it is ordered (D18). A plan has cost nothing. */
const offerCancel = (state: SimState, job: Job, actions: Actions) =>
  actions.command(
    `Cancel: ${jobLabel(state, job)}`, { type: 'cancel', job: job.id },
    job.type === 'load' ? 'The goods stay there' : job.type === 'unload' ? 'The goods stay on the robot' : entries(job.paid).length > 0 || job.paidEu > 0 ? 'Full refund' : 'Nothing was paid',
  );

/** Buttons shown for the job list. A longer plan is summed up, so the panel stays quick. */
const JOBS_SHOWN = 12;

/** Starts the plan, with what it takes and what would stay planned. */
function describePlan(state: SimState, staged: number, actions: Actions): string[] {
  const result = applyCommand(state, { type: 'release' });
  if (!result.ok) {
    actions.command('Start the plan', { type: 'release' });
    return result.short ? [`The plan cannot start yet. ${result.reason}.`] : [];
  }
  const left = result.state.jobs.filter((j) => j.staged);
  const started = result.state.jobs.filter((j) => !j.staged && state.jobs.some((old) => old.id === j.id && old.staged));
  const sources = sourceList(state, started.flatMap((j) => j.sources));
  actions.add('Start the plan', { type: 'release' }, true,
    left.length > 0 ? `Starts ${staged - left.length} of ${count(staged, 'job')}` : count(staged, 'job'));
  // The first one that stays behind names what is missing.
  const rest = left.length > 0 ? applyCommand(result.state, { type: 'release' }) : undefined;
  return [...(sources ? [`The plan takes ${sources}.`] : []), ...(rest && !rest.ok && rest.short ? [`Not enough for the whole plan. ${rest.reason}.`] : [])];
}

function describeJobs(state: SimState, actions: Actions, planning: boolean): string[] {
  const lines = [`Tools: ${TOOL_TIERS[state.tooling]!.label}`];
  for (const bot of state.bots) {
    const { job } = bot;
    const cargo = describeCargo(state, bot);
    if (job) lines.push(`Now: ${jobLabel(state, job)}: ${jobStatus(state, job)}`);
    if (cargo) lines.push(cargo);
    if (!job && !cargo) lines.push('The bot has nothing it can start.');
    if (job) offerCancel(state, job, actions);
  }
  const staged = state.jobs.filter((j) => j.staged).length;
  lines.push(`Waiting: ${state.jobs.length - staged}. Planned: ${staged}.`);
  if (staged > 0) {
    lines.push(...describePlan(state, staged, actions));
    actions.command('Discard the plan', { type: 'discard' });
  }
  const next = TOOL_TIERS[state.tooling + 1];
  const retool = openJobs(state).find((j) => j.type === 'retool');
  if (next && retool && (!retool.staged || planning)) actions.add(next.label, { type: 'retool' }, false, `Ordered: ${jobStatus(state, retool)}`);
  else if (next) actions.order(next.label, { type: 'retool' });
  const here = state.bots[0]!.hex;
  offerGrind(actions, isHaulGround(state.map, here) ? here : ORIGIN);
  state.jobs.slice(0, JOBS_SHOWN).forEach((job, i) => {
    const label = jobLabel(state, job);
    lines.push(`${i + 1}. ${label}: ${jobStatus(state, job)}`);
    if (i > 0 && state.jobs[i - 1]!.staged === job.staged) actions.command(`First: ${label}`, { type: 'prioritize', job: job.id }, 'Move to the front');
    offerCancel(state, job, actions);
  });
  // Every type that is there, and one that was switched off before the last of it went.
  for (const { id, label } of STRUCTURES) {
    if (state.structures.some((s) => s.kind === id) || pickupMode(state, id) === 'block') offerPickup(state, id, actions, `Build pickup, ${label}`);
  }
  const hidden = state.jobs.length - JOBS_SHOWN;
  if (hidden > 0) lines.push(`${hidden} more jobs are not listed.`);
  return lines;
}

/** The input that runs out first, for a building that is short of one. */
function missingInput({ kind, stock }: Structure): string {
  const inputs = entries(structureDef(kind).recipe?.consumes ?? {});
  const [first] = inputs.sort(([a, x], [b, y]) => stock[a]! / x - stock[b]! / y);
  return first ? `Short of ${resourceDef(first[0]).label}` : STRUCTURE_STATUS['short-input'];
}

const RECIPE_VERBS = [['consumes', 'Needs'], ['produces', 'Makes']] as const;

/** What a generator does right now. It gives power, so it is never short of it. */
function describeMaker({ status, speed }: Structure, makes: number): string {
  if (status === 'packed') return `${STRUCTURE_STATUS[status]}.`;
  if (speed === 0) return 'Ready: nothing on its grid needs its power right now.';
  if (status === 'running') return `Gives all of its ${rate(makes)} Power per s.`;
  return `Gives ${rate((makes * speed) / 1000)} of ${rate(makes)} Power per s, as much as its grid needs.`;
}

/** What taps a source of power, and what that gives (D58). */
export function describeSource(state: SimState, deposit: DepositDef | undefined): string[] {
  if (!deposit?.source) return [];
  const { tap, makes } = deposit.source;
  const { id, label } = tapFor(tap);
  const lock = lockOf(state, id);
  return [`A ${label} here gives up to ${rate(makes)} Power per s.${lock ? ` ${lock}.` : ''}`];
}

/** Everything a building takes and gives at full speed, power included. */
function describeRecipe({ techs }: SimState, structure: Structure): string[] {
  const { recipe, power } = workDef(structure.kind, techs);
  const watts = { consumes: power?.uses, produces: makesOf(structure) };
  return RECIPE_VERBS.flatMap(([side, verb]) => {
    const parts = entries(recipe?.[side] ?? {}).map(([id, n]) => `${n / 1000} ${resourceDef(id).label}`);
    if (watts[side]) parts.push(`${watts[side] / 1000} Power`);
    return parts.length > 0 ? [`${verb} ${parts.join(', ')} per s.`] : [];
  });
}

/** How many Grinders one building that only clears waste keeps up with, and how busy it is (D60). */
function describeShare({ techs, corridors }: SimState, { id, kind }: Structure): string[] {
  const { recipe } = workDef(kind, techs);
  const [clears, made] = [recipe?.consumes.slag, structureDef('smelter').recipe!.produces.slag!];
  if (!clears || entries(recipe!.produces).length > 0) return [];
  const flows = corridors.filter((c) => c.to === id).map((c) => c.flow);
  return [
    `Keeps up with ${Math.floor(clears / made)} Grinders. It has one way in, so join their corridors with Junctions first.`,
    `Coming in: ${rate(flows.reduce((sum, f) => sum + f, 0))} of ${rate(clears)} Waste per s, from ${count(flows.length, 'corridor')}.`,
  ];
}

const NO_POWER_HERE = `A ${tapFor('vent').label} on a heat vent gives power to ${tapFor('vent').power!.range} hexes around it. A ${structureDef('pylon').label} carries it on.`;

/** The grid of a pylon, or of a building that makes or uses power. */
function describePower(state: SimState, structure: Structure): string[] {
  const { power } = structureDef(structure.kind);
  if (!power || structure.status === 'packed') return [];
  const report = powerReports(state.structures).find((r) => reaches(r.grid.nodes, structure.hex));
  if (!report) return [NO_POWER_HERE];
  const { grid, supply, demand, canUse, efficiency } = report;
  const range = powerRange(structure);
  // Buildings that carry power on, by kind. They are the nodes, and only some of them are members too.
  const carriers = STRUCTURES.flatMap(({ id, label }) => {
    const n = state.structures.filter((s) => s.kind === id && powerRange(s) > 0 && reaches(grid.nodes, s.hex)).length;
    return n > 0 ? [count(n, label)] : [];
  });
  const others = grid.members.filter((s) => powerRange(s) === 0).length;
  return [
    ...(range > 0 ? [
      `Serves every building within ${range} hexes, on land you have explored. Rings that can meet join by wire.`,
      `Its grid: ${[...carriers, count(others, 'other building')].join(', ')}.`,
    ] : []),
    `Grid power per s: supply ${rate(supply)}, demand ${rate(demand)}${canUse > demand ? `, up to ${rate(canUse)} if everything runs` : ''}.`,
    ...(!isShort(report) ? []
      : supply === 0 ? ['⚠ Nothing on this grid makes power.']
      : [`⚠ Power shortage: ${rate(demand - supply)} missing, so every user on this grid runs at ${percent(efficiency)} of what it could.`]),
  ];
}

/** The recipe while the grid is short: each full rate beside the rate now (D38). */
function describeThrottle({ techs }: SimState, { kind, speed, wants, venting }: Structure): string[] {
  const { recipe, power } = workDef(kind, techs);
  const short = (milli: number) => String(Number((milli / 1000).toFixed(2)));
  const both = (label: string, full: number) => `${short(full)} → ${short((full * speed) / 1000)} ${label}`;
  const goods = (amounts: Amounts = {}) => entries(amounts).map(([id, full]) => both(resourceDef(id).label, full));
  const makes = goods(recipe?.produces);
  return [
    'Full rate → rate now, per s:',
    `Needs ${[...goods(recipe?.consumes), both('Power', power?.uses ?? 0)].join(', ')}.`,
    ...(makes.length > 0 ? [`Makes ${makes.join(', ')}.`] : []),
    ...(wants < 1000 ? [`With enough power it would run at ${percent(wants)}, because ${venting ? 'its waste is jammed' : 'goods or room are short'} too.`] : []),
  ];
}

/** What to tell the player when a technology was found, or undefined if none was. */
export function discoveryNote(before: SimState, after: SimState): string | undefined {
  const found = after.techs.filter((t) => !before.techs.includes(t));
  if (found.length === 0) return undefined;
  const researched = found.filter((t) => techDef(t).components !== undefined);
  if (researched.length > 0) return `Researched: ${researched.map((t) => `${techDef(t).label}. ${techDef(t).effect}`).join('. ')}.`;
  const names = found.map((t) => techDef(t).label).join(', ');
  const unlocked = STRUCTURES.map((s) => structureDef(s.id)).filter((s) => s.tech && found.includes(s.tech));
  const build = unlocked.length > 0 ? ` You can now build: ${unlocked.map((s) => s.label).join(', ')}.` : '';
  return `Discovered: ${names}.${build}`;
}

/** Ecology of a hex, and what it does to waste there. */
function describeEcology(state: SimState, hex: Axial): string {
  const level = ecologyAt(state, hex);
  const percent = absorptionAt(100, level);
  return `Ecology: ${Math.round((level * 100) / ECOLOGY.max)} of 100. Waste clears at ${percent}% of the normal rate here.`;
}

/** What goes through a Junction, and what it does with it (D63). */
function describeJunction(state: SimState, { id, stock }: Structure): string[] {
  const cargo = junctionCargo(state, id);
  const [ins, outs] = [state.corridors.filter((c) => c.to === id), state.corridors.filter((c) => c.from === id)];
  const flow = (list: readonly Corridor[]) => `${rate(list.reduce((sum, c) => sum + c.flow, 0))} per s`;
  return [
    'Joins 2 corridors into 1, or splits 1 into 2 evenly. What one of the two cannot take goes to the other.',
    cargo ? `Carries: ${cargoLabel(cargo)}. In: ${count(ins.length, 'corridor')}, ${flow(ins)}. Out: ${count(outs.length, 'corridor')}, ${flow(outs)}.`
      : 'Carries nothing yet. Its first corridor decides what it carries.',
    ...(ins.length > 0 && outs.length === 0 ? ['⚠ Nothing leads on from here. Drag a corridor from it to a building.'] : []),
    ...(goodsList(stock) ? [`On the way: ${goodsList(stock)}`] : []),
  ];
}

/** What a building does right now, or undefined if it only stores or hands on. */
export function describeWork(structure: Structure): string | undefined {
  const { kind, status, speed } = structure;
  const { recipe, taps } = structureDef(kind);
  if (!recipe) return undefined;
  if (taps) return describeMaker(structure, makesOf(structure));
  if (structureDef(kind).opensResearch && status === 'idle') return 'Waits for a technology to research (0% speed)';
  const now = status === 'short-power' && speed === 0 ? 'Stopped: no power on its grid'
    : status === 'short-input' ? missingInput(structure) : STRUCTURE_STATUS[status];
  return `${now} (${Math.round(speed / 10)}% speed)`;
}

function describeStructure(state: SimState, structure: Structure, actions: Actions, planning: boolean): string[] {
  const { id, kind, stock, status, venting } = structure;
  const def = structureDef(kind);
  const lines: string[] = [];
  if (def.recipe) {
    lines.push(describeWork(structure)!,
      ...(status !== 'off-grid' && status !== 'packed' && isThrottled(structure) ? describeThrottle(state, structure) : describeRecipe(state, structure)),
      ...describeShare(state, structure));
  }
  lines.push(...describePower(state, structure));
  if (venting) lines.push(`⚠ Venting: ${wasteJam(state, id)}. It clears slowly by itself.`);
  if (structure.cutOff) {
    lines.push('⚠ A corridor here did not fit the rules any more and was cut. Link it again if you need it.');
    actions.command('Hide the warning', { type: 'dismiss', structure: id });
  }
  if (storesOneGood(structure)) lines.push(...describeYard(structure, actions));
  if (def.convertsToEu) lines.push(...describeDepot(state, structure, actions));
  else if (def.storageSlots) lines.push(...describeHub(structure));
  else if (def.relay) lines.push(...describeJunction(state, structure));
  else {
    for (const { resource, capacity } of def.slots) {
      if (storesOneGood(structure) && structure.stores !== resource && !stock[resource]) continue;
      lines.push(`${resourceDef(resource).label}: ${number(stock[resource]!)} / ${capacity}`);
    }
  }

  if (def.ecology || def.slots.some((s) => s.absorption)) {
    const effect = def.ecology ? `${def.ecology > 0 ? 'Raises' : 'Lowers'} ecology while it runs. ` : '';
    lines.push(effect + describeEcology(state, structure.hex));
  }
  if (def.opensResearch) lines.push(...describeResearch(state, actions));
  offerLinks(state, id, kind, stock, actions, planning, 'Or drag from the building');
  if (isStorage(kind)) lines.push(...describeSides(state, structure, actions));
  if (canRotate(kind)) lines.push(...describeRotation(state, structure, actions));

  const describeCorridor = (corridor: Corridor, other: string) => lines.push(...describeFlow(state, corridor, other));
  lines.push(...describeOpenLines(state, id));
  for (const corridor of state.corridors.filter((c) => c.from === id)) {
    const name = structureName(state, corridor.to) + cargoNote(state, corridor);
    describeCorridor(corridor, `→ ${name}`);
    offerUpgrade(state, corridor, `→ ${name}`, actions, planning);
    actions.command(`Unlink → ${name}`, { type: 'unlink', corridor: corridor.id }, unlinkHint(corridor));
  }
  for (const corridor of state.corridors.filter((c) => c.to === id)) {
    const name = structureName(state, corridor.from) + cargoNote(state, corridor);
    describeCorridor(corridor, `← ${name}`);
    const job = upgradeOf(state, corridor);
    if (job) offerCancel(state, job, actions);
    actions.command(`Unlink ← ${name}`, { type: 'unlink', corridor: corridor.id }, unlinkHint(corridor));
  }
  const incoming = state.corridors.some((c) => c.to === id);
  for (const { resource, amount, etaMs } of clearances(state, structure)) {
    const left = `${number(amount)} ${resourceDef(resource).label} left`;
    const when = etaMs === null ? ''
      : `, about ${clock(etaMs)} ${incoming ? 'after you unlink what comes in (←)' : 'from now'}`;
    lines.push(`To remove it, empty it first: ${left}${when}.`);
  }
  offerPickup(state, kind, actions, 'Allow build pickup');
  offerCargo(state, structure, actions);
  const held = blockedMove(state, structure);
  const relocate: Intent = { type: 'mode', mode: { type: 'relocate', structure: id } };
  actions.add(`Move ${def.label}`, relocate, !held, held ?? (state.corridors.some((c) => c.from === id || c.to === id)
    ? 'Only to where its corridors still fit. Unlink it to go further' : 'Takes its goods along'));
  actions.command(`Remove ${def.label}`, { type: 'remove', structure: id }, 'Full refund');
  return lines;
}

/** Buttons to take goods from a building onto the robot, and to put down what it holds (D50, D55). */
function offerCargo(state: SimState, { id, kind, stock }: Structure, actions: Actions) {
  const { slots, convertsToEu } = structureDef(kind);
  const reserved = reservedAt(orderedJobs(state), id);
  for (const { id: resource, label, channel } of RESOURCES) {
    if (channel !== 'solids' || !gives(kind, resource)) continue;
    // Storage lists only what lies there, a machine always what it makes.
    if (isStorage(kind) && !stock[resource] && !reserved[resource]) continue;
    const amount = loadAmount(state, id, resource);
    actions.order(`Load ${amount > 0 ? `${amountOf(amount)} ` : ''}${label}`, { type: 'load', structure: id, resource },
      amount < stock[resource]! ? '. No room for more' : '');
  }
  for (const [resource, held] of freeCargo(state)) {
    if (!isStorage(kind) && !slots.some((s) => s.accepts && s.resource === resource)) continue;
    actions.order(unloadLabel(resource, held, 'here'), { type: 'unload', structure: id, resource },
      convertsToEu ? '. It becomes EU at once' : isStorage(kind) ? '' : '. What does not fit stays on the robot');
  }
}

/** Beside a hub there can be a corridor for goods and one for waste, so the one for waste says so. */
const cargoNote = (state: SimState, { from, to, channel }: Corridor): string =>
  channel === 'waste' && [from, to].some((id) => structureDef(structureById(state, id)!.kind).storageSlots)
    ? `, ${RESOURCES.find((r) => r.channel === channel)!.label}` : '';

const unlinkHint = ({ pieces }: Corridor): string =>
  (pieces.length > 0 ? `Stops this flow and takes away its ${count(pieces.length, 'piece')}` : 'Stops this flow');

/** The upgrade of a corridor that is ordered, planned or under way. */
const upgradeOf = (state: SimState, { id }: Corridor) =>
  openJobs(state).find((j) => j.type === 'upgrade' && j.corridor === id);

/** How a corridor runs, and what holds it up. */
export function describeFlow(state: SimState, corridor: Corridor, name: string): string[] {
  const job = upgradeOf(state, corridor);
  const tier = CORRIDOR_TIERS[corridor.tier]!;
  const target = structureById(state, corridor.to)!;
  const refused = refusedGoods(state, corridor).map((r) => resourceDef(r).label).join(' and ');
  const why = target.stores
    ? `this yard stores only ${resourceDef(target.stores).label}, not ${refused}`
    : `the depot blocks ${refused}`;
  const status = job && corridor.status === 'limited' ? 'bottleneck' : CORRIDOR_STATUS[corridor.status];
  return [
    `${name}: ${tier.label} ${rate(corridor.flow)} / ${rate(tier.capacity)} per s, ${status}${refused ? `, ${why}` : ''}`,
    ...(job ? [`Upgrade to ${CORRIDOR_TIERS[corridor.tier + 1]!.label}: ${jobStatus(state, job)}`] : []),
  ];
}

function offerUpgrade(state: SimState, corridor: Corridor, name: string, actions: Actions, planning: boolean) {
  const next = CORRIDOR_TIERS[corridor.tier + 1];
  const job = upgradeOf(state, corridor);
  const upgrade = { type: 'upgrade', corridor: corridor.id } as const;
  if (job && (!job.staged || planning)) { // a plan never stands in the way of an order (D18)
    actions.add(`${next!.label} ${name}`, upgrade, false, `Upgrade ordered: ${jobStatus(state, job)}`);
  } else if (next) actions.order(`${next.label} ${name}`, upgrade);
  if (job) offerCancel(state, job, actions);
}

export const isJoined = (state: SimState, { pieces }: Line): boolean =>
  state.corridors.some((c) => c.pieces.includes(pieces[0]!.id));

/** Why the waste of a building backs up: nothing takes it away, or what does cannot keep up. */
export const wasteJam = (state: SimState, id: number): string =>
  (state.corridors.some((c) => c.from === id && c.channel === 'waste')
    ? 'waste is backing up faster than its corridor takes it' : 'waste is backing up, because no corridor takes it away');

/** Lines of pieces that touch a building but carry nothing yet, and why. */
export const describeOpenLines = (state: SimState, id: number): string[] =>
  linesOf(state).filter((l) => (l.from === id || l.to === id) && !isJoined(state, l)).map((l) =>
    `${l.from === id ? '→' : '←'} Unfinished corridor, ${count(l.pieces.length, 'piece')}. ${lineProblem(state, l) ?? ''}.`);

/** What pieces can carry: everything that is stored somewhere. */
const CARGO: readonly ChannelId[] = [...new Set(RESOURCES.map((r) => r.channel))];

export const cargoLabel = (channel: ChannelId): string => LENSES.find((l) => l.id === channel)!.label;

const nextCargo = (channel: ChannelId): ChannelId => CARGO[(CARGO.indexOf(channel) + 1) % CARGO.length]!;

/** Sharp bends are only in games from before D64. */
const shapeLabel = (bend: Bend): string => shapeOf(bend)?.label ?? 'Sharp bend from an older game';

const describeBend = (bend: Bend, channel: ChannelId): string[] => [
  `${shapeLabel(bend)}. Takes in: ${SIDE_NAMES[bend.in]}. Gives out: ${SIDE_NAMES[bend.out]}.`,
  `Carries: ${cargoLabel(channel)}.`,
];

/** A piece of a corridor on the map, and the line it is part of (D42). */
function describePiece(state: SimState, piece: Piece, actions: Actions, planning: boolean): string[] {
  const { id, channel } = piece;
  const line = linesOf(state).find((l) => l.pieces.includes(piece))!;
  const corridor = state.corridors.find((c) => c.pieces.includes(id));
  const at = line.pieces.indexOf(piece) + 1;
  const place = line.pieces.length > 1 ? [`Piece ${at} of ${line.pieces.length}, counted the way goods go.`] : [];
  const flow = corridor
    ? describeFlow(state, corridor, `${structureName(state, corridor.from)} → ${structureName(state, corridor.to)}`)
    : [`⚠ It carries nothing yet. ${lineProblem(state, line) ?? ''}.`];
  if (corridor) offerUpgrade(state, corridor, 'for the whole corridor', actions, planning);
  if (!corridor && at === line.pieces.length) {
    actions.add('Continue from here…', { type: 'mode', mode: { type: 'link', from: id, channel } }, true, 'Click hex after hex, or drag from here');
  }
  const reshape = (bend: Bend, cargo = channel) => ({ type: 'reshape', piece: id, in: bend.in, out: bend.out, channel: cargo }) as const;
  const effect = corridor ? 'Free. Breaks this corridor' : 'Free, at once';
  actions.command('Rotate', reshape(turnPiece(piece, 1)), effect);
  actions.command('Shape', reshape(nextShape(piece)), `${effect}. Next: ${shapeLabel(nextShape(piece))}`);
  if (!corridor) actions.command(`Carries ${cargoLabel(channel)}`, reshape(piece, nextCargo(channel)), `Click for ${cargoLabel(nextCargo(channel))}`);
  const junction = { kind: 'junction', hex: piece.hex, facing: 0 } as const;
  actions.order(`${structureDef('junction').label} here`, { type: 'build', ...junction }, '. Join or split corridors here', { type: 'place', ...junction, connect: true });
  actions.command('Remove this piece', { type: 'lift', pieces: [id] }, corridor ? 'Stops this flow' : 'At once');
  if (line.pieces.length > 1) {
    actions.command('Remove the whole corridor', { type: 'lift', pieces: line.pieces.map((p) => p.id) }, count(line.pieces.length, 'piece'));
  }
  return [...describeBend(piece, channel), ...place, ...flow];
}

type PieceMode = Extract<Mode, { type: 'piece' }>;

/** The first ghost of a single piece: it joins what is around it as well as it can. */
function pieceMode(state: SimState, hex: Axial, planning: boolean): PieceMode {
  const jobs = planning ? openJobs(state) : orderedJobs(state);
  const beside = piecesOf(state, jobs).find((p) => neighbors(hex).some((n) => equals(n, p.hex)));
  const channel = beside?.channel ?? 'solids';
  return { type: 'piece', hex, ...bestBend(state, hex, channel, jobs), channel };
}

const MOVE_HINT = 'Click it to build, or another hex to move it there.';

function describeLaying(mode: PieceMode, actions: Actions, planning: boolean): string[] {
  const { channel } = mode;
  actions.order(planning ? 'Add to the plan' : 'Build', layOrder(mode));
  const to = (change: Partial<PieceMode>): Intent => ({ type: 'mode', mode: { ...mode, ...change } });
  actions.add('Rotate', to({ ...mode, ...turnPiece(mode, 1) }), true, 'Turns by one side');
  actions.add('Shape', to(nextShape(mode)), true, `Next: ${shapeLabel(nextShape(mode))}`);
  actions.add(`Carries ${cargoLabel(channel)}`, to({ channel: nextCargo(channel) }), true, `Click for ${cargoLabel(nextCargo(channel))}`);
  return [...describeBend(mode, channel), MOVE_HINT];
}

/** A corridor while it is drawn. */
function describeDrawing(state: SimState, mode: LinkMode, actions: Actions, planning: boolean): string[] {
  const { hexes = [] } = mode;
  if (hexes.length === 0) return ['Buildings side by side link at once. For a longer way, drag from the building to the other one, or click free hexes one by one, then the building at the end.'];
  const order = lineOrder(state, mode);
  const result = applyCommand(state, asPlanned(order, planning));
  actions.add(planning ? 'Add to the plan' : 'Build as it is', order, result.ok,
    result.ok ? 'Goods flow once it reaches a building' : result.reason);
  actions.add('Undo the last piece', { type: 'mode', mode: { ...mode, hexes: hexes.slice(0, -1) } });
  return [`${count(hexes.length, 'piece')} so far. Drag on from the last piece, or click a building to finish. A click on the last piece takes it back.`];
}

export type PlaceMode = Extract<Mode, { type: 'place' }>;

const layOrder = ({ hex, in: takes, out, channel }: PieceMode) => ({ type: 'lay', hex, in: takes, out, channel }) as const;

const placeOrder = ({ kind, hex, facing, connect }: PlaceMode) => ({ type: 'place', kind, hex, facing, connect }) as const;

/** What a building would connect to, as the order itself works it out. */
const connectionsOf = (state: SimState, { kind, hex, facing }: PlaceMode, planning: boolean) =>
  autoConnect(state, asPlanned({ type: 'build', kind, hex, facing }, planning));

/** The ghost on another hex. One that follows the mouse turns by itself until the player turns it. */
export function moveGhost<T extends PlaceMode | PieceMode>(state: SimState, mode: T, hex: Axial, planning: boolean): T {
  if (mode.type !== 'place' || !mode.follows || mode.turned) return { ...mode, hex };
  return { ...mode, hex, facing: placeMode(state, mode.kind, hex, planning).facing };
}

/** The kinds of buildings with their keys, for the bar below the map. */
const BUILD_KEYS = '1234567890-=[]\\';

export const buildItems = (state: SimState, mode: Mode | null): BuildItem[] =>
  STRUCTURES.map(({ id, label }, i) => {
    const lock = lockOf(state, id);
    return {
      id, label, key: BUILD_KEYS[i] ?? '', detail: lock ?? price(structureDef(id).cost), enabled: !lock,
      active: mode?.type === 'place' && mode.follows === true && mode.kind === id,
      icon: buildingIcon(id),
    };
  });

/** Clockwise on the screen with 1, like buildings. */
const turnPiece = (bend: Bend, way: 1 | -1): Bend => (way === -1 ? turnBend(bend) : [1, 2, 3, 4, 5].reduce(turnBend, bend));

/** What the rotate key does: it turns the ghost, or shows the building on a hex turned, or turns the piece there. */
export function rotateAt(state: SimState, mode: Mode | null, hex: Axial | null, way: 1 | -1): Tap {
  if (mode?.type === 'place') {
    if (!canRotate(mode.kind)) return { type: 'refused', reason: 'Turning it makes no difference' };
    return { type: 'mode', mode: { ...mode, facing: turned(mode.facing, way), turned: true } };
  }
  if (mode?.type === 'piece') return { type: 'mode', mode: { ...mode, ...turnPiece(mode, way) } };
  if (mode?.type === 'turn') return { type: 'mode', mode: { ...mode, facing: turned(mode.facing, way) } };
  if (mode || !hex) return { type: 'none' };
  const structure = buildingAt(state, hex);
  if (structure) {
    return canRotate(structure.kind) ? { type: 'mode', mode: startTurn(structure, way) }
      : { type: 'refused', reason: 'Turning it makes no difference' };
  }
  const piece = pieceAt(state, hex);
  if (!piece) return { type: 'none' };
  const bend = turnPiece(piece, way);
  return { type: 'command', command: { type: 'reshape', piece: piece.id, in: bend.in, out: bend.out, channel: piece.channel } };
}

/** The first ghost: turned to get the most corridors by itself. */
export function placeMode(state: SimState, kind: StructureKind, hex: Axial, planning: boolean): PlaceMode {
  const facing = canRotate(kind) ? bestRotation(state, asPlanned({ type: 'build', kind, hex }, planning)) : 0;
  return { type: 'place', kind, hex, facing, connect: true };
}

/** What to draw of a line: up to where it would end, or without that end if it does not fit there. */
function drawnOrder(state: SimState, mode: LinkMode, planning: boolean): Command | undefined {
  const order = mode.end && endOrder(state, mode, mode.end, planning);
  if (order && applyCommand(state, asPlanned(order, planning)).ok) return order;
  return mode.hexes?.length ? lineOrder(state, mode) : undefined;
}

/** The game with the building that is being placed, and its corridors, as planned jobs. For drawing only. */
export function shownState(state: SimState, { mode }: Focus, planning = false): SimState {
  const isNew = (j: Job) => j.id >= state.nextId;
  const drawn = mode?.type === 'piece' ? ({ type: 'lay', hex: mode.hex, in: mode.in, out: mode.out, channel: mode.channel } as const)
    : mode?.type === 'link' ? drawnOrder(state, mode, planning) : undefined;
  if (drawn) {
    const order = asPlanned(drawn, planning);
    // A link between buildings side by side would open at once, and then there is no job to draw.
    const added = order.type === 'link' ? addJob(state, order) : applyCommand(state, order);
    if (typeof added === 'string' || ('ok' in added && !added.ok)) return state;
    return { ...added.state, jobs: added.state.jobs.map((j) => (isNew(j) ? { ...j, staged: true } : j)) };
  }
  if (mode?.type === 'turn') return turnOf(state, mode).after;
  if (mode?.type !== 'place') return state;
  const { preview } = connectionsOf(state, mode, planning);
  if (!preview) return state;
  return {
    ...preview,
    jobs: preview.jobs.filter((j) => !isNew(j) || j.type === 'build' || mode.connect)
      .map((j) => (isNew(j) ? { ...j, staged: true } : j)),
  };
}

/** The kind of building a mode is placing or moving, if it uses power. */
function powerSeeker(state: SimState, mode: Mode | null): StructureKind | undefined {
  const kind = mode?.type === 'place' ? mode.kind
    : mode?.type === 'relocate' ? structureById(state, mode.structure)?.kind : undefined;
  return kind && structureDef(kind).power?.uses ? kind : undefined;
}

export const seeksPower = (state: SimState, mode: Mode | null): boolean => powerSeeker(state, mode) !== undefined;

/** Whether power reaches a hex now, or will once what is ordered or planned stands. */
const isPowered = (state: SimState, hex: Axial): boolean =>
  powerReports(state.structures).some((r) => reaches(r.grid.nodes, hex)) ||
  openJobs(state).some((j) => j.type === 'build' && distance(j.hex, hex) <= powerRange(j));

/** What a new user would find on the grid here, with what is ordered, if everything ran at full speed (D40). */
function describePowerHere(state: SimState, mode: PlaceMode): string[] {
  const uses = structureDef(powerSeeker(state, mode) ?? 'yard').power?.uses;
  if (!uses) return [];
  const report = powerReports(state.structures).find((r) => reaches(r.grid.nodes, mode.hex));
  if (!report) {
    return isPowered(state, mode.hex) ? [`Uses ${rate(uses)} Power per s, from a grid that is still to be built.`]
      : ['No power reaches this hex yet. You can build here anyway: it stands idle until power reaches it.'];
  }
  const coming = openJobs(state).flatMap((j) =>
    (j.type === 'build' && reaches(report.grid.nodes, j.hex)
      ? [{ uses: structureDef(j.kind).power?.uses, makes: makesOf({ kind: j.kind, source: sourceAt(state.map, j.hex) }) }] : []));
  const sum = (key: 'uses' | 'makes') => coming.reduce((n, p) => n + (p[key] ?? 0), 0);
  const needed = report.canUse + sum('uses') + uses;
  const supply = report.supply + sum('makes');
  const share = needed > supply ? `: ${percent((supply * 1000) / needed)} speed for all when busy` : '';
  return [`Uses ${rate(uses)} Power per s. This grid then has ${rate(supply)} for up to ${rate(needed)}${share}.`];
}

/** The building that is being placed: what it connects to, what it costs, and how to change that. */
function describePlacing(state: SimState, mode: PlaceMode, actions: Actions, planning: boolean): string[] {
  const { kind, facing, connect } = mode;
  const { preview, reason, links, lines, skipped } = connectionsOf(state, mode, planning);
  const command = placeOrder(mode);
  const result = applyCommand(state, asPlanned(command, planning));
  const cost = price(structureDef(kind).cost);
  // On the way to a button the mouse would drag the ghost along, so a click on the map builds it.
  if (!mode.follows) actions.add(planning ? 'Add to the plan' : 'Build', command, result.ok, result.ok ? cost : result.reason);
  if (canRotate(kind)) {
    actions.add('Rotate', { type: 'mode', mode: { ...mode, facing: turned(facing, 1), ...(mode.follows ? { turned: true } : {}) } }, true, 'Turns by one side');
  }
  if (structureDef(kind).slots.length > 0) {
    actions.add(`Auto-connect: ${connect ? 'on' : 'off'}`, { type: 'mode', mode: { ...mode, connect: !connect } }, true,
      `Click to switch ${connect ? 'off' : 'on'}`);
  }
  const at = (id: number) => structureName(preview!, id);
  const job = preview?.jobs.find((j) => j.id === state.nextId);
  const quote = job && quoteJob(state, job, planning ? openJobs(state) : orderedJobs(state));
  return [
    ...(mode.follows ? [`${cost}. Click the map to ${planning ? 'plan' : 'build'}. R rotates, Esc or right click stops.`] : []),
    ...(reason ? [`${reason}.`] : []),
    // Without a Build button, the panel says itself why a click would be refused.
    ...(mode.follows && !reason && !result.ok ? [`${result.reason}.`] : quote ? sourceLines(state, quote).map((line) => `${line}.`) : []),
    ...(connect ? links.map(({ order, neighbor, goods }) =>
      `${order.from === neighbor ? '←' : '→'} ${at(neighbor)}: ${goods.map((g) => resourceDef(g).label).join(', ')}`) : []),
    ...lines.map(({ from, to, pieces }) => {
      const isIn = to === state.nextId;
      return `${isIn ? '←' : '→'} ${at(isIn ? from : to)}, by the corridor of ${count(pieces.length, 'piece')} that ends here`;
    }),
    ...(connect ? skipped.map((s) => `Not connected: ${at(s.neighbor)}. ${s.reason}.`) : []),
    ...(connect && preview && links.length + lines.length + skipped.length === 0 ? ['No building next to it to connect.'] : []),
    ...describePowerHere(state, mode),
    ...(canRotate(kind) ? describeFixed(fixedSides({ kind, facing, forced: [] })) : []),
    ...(mode.follows ? [] : [MOVE_HINT]),
  ];
}

const buttonsFirst = ({ view, intents }: Panel): Panel => ({ view: view && { ...view, buttonsFirst: true }, intents });

/** A block is a hex and its neighbours. */
const BLUEPRINT_RADIUS = 1;

/** Turns the state and the player's focus into panel text and buttons. */
export function describePanel(state: SimState, focus: Focus, planning = false): Panel {
  const actions = new Actions(state, planning);
  const panel = (title: string, lines: string[], cells: PanelCell[] = []): Panel => ({
    view: { title, lines, cells, actions: actions.list },
    intents: actions.intents,
  });

  if (focus.mode) {
    const { type } = focus.mode;
    if (type === 'piece') return buttonsFirst(panel('Place corridor piece', describeLaying(focus.mode, actions, planning)));
    const any = modeTargets(state, focus.mode, planning).length > 0;
    if (type === 'place') return buttonsFirst(panel(`Place ${structureDef(focus.mode.kind).label}`, describePlacing(state, focus.mode, actions, planning)));
    if (type === 'turn') {
      const { kind } = structureById(state, focus.mode.structure)!;
      return buttonsFirst(panel(`Turn ${structureDef(kind).label}`, describeTurning(state, focus.mode, actions)));
    }
    if (type === 'sides') {
      const storage = structureById(state, focus.mode.structure)!;
      return buttonsFirst(panel(`Sides of ${structureDef(storage.kind).label}`, describeSideSettings(state, storage, actions)));
    }
    const title = {
      link: 'New corridor', relocate: 'Move building', stamp: 'Place blueprint', claim: 'Claim land',
    }[type];
    const pick = type === 'claim' ? 'Click a hex with a number: its price in Exploration Units (EU).' : 'Click a highlighted hex.';
    const hints = {
      relocate: 'It stops working until it stands again. A place where a corridor would break is refused: unlink it first.',
      claim: `You have ${bankedEu(state)} EU. Amber takes at least half of it, red is more than that.`,
      stamp: 'Click where the middle should go. Corridors are included, at the basic tier.',
    };
    const more = type === 'link' ? describeDrawing(state, focus.mode, actions, planning) : [hints[type]];
    const drawing = panel(title, [any ? pick : 'There is no place for it right now.', ...more]);
    return type === 'link' ? buttonsFirst(drawing) : drawing;
  }
  if (focus.restart) {
    actions.add('Start over', { type: 'restart' }, true, 'This cannot be undone');
    return panel('New game', [
      'Your current game ends, and so does its auto-save.',
      'What you stored with the Save button stays, and Load brings it back.',
    ]);
  }
  if (focus.jobs) {
    const lines = describeJobs(state, actions, planning);
    actions.add('New game…', { type: 'ask-restart' }, true, 'Asks first');
    return panel('Jobs', lines);
  }

  if (focus.research) return panel('Research', describeResearch(state, actions));
  if (focus.cargo) {
    const { view, intents } = panel('Robot', describeRobot(state, actions), cargoCells(state));
    return { view: { ...view!, icon: ROBOT_ICON }, intents };
  }

  const { hex } = focus;
  const known = hex && survey(state.map, hex);
  if (!hex || !known || known.kind === 'outside') return { view: null, intents: actions.intents };

  const offerRobot = () => {
    if (state.bots.some((b) => equals(b.hex, hex))) actions.add('Robot', { type: 'show-cargo' }, true, `Cargo: ${cargoCount(state)} slots`);
  };
  // On a building or a corridor its own buttons come first.
  const isBuilt = buildingAt(state, hex) !== undefined || pieceAt(state, hex) !== undefined;
  if (!isBuilt) offerRobot();
  const jobs = openJobs(state).filter((j) => 'hex' in j && equals(j.hex, hex));
  /** Buttons to drop the jobs on this hex, and why each one is waiting. */
  const cancel = (): string[] => jobs.map((job) => {
    offerCancel(state, job, actions);
    return `${jobLabel(state, job)}: ${jobStatus(state, job)}`;
  });
  const offerBuildings = () => {
    if (known.kind === 'known' && terrainDef(known.terrain.id).noBuilding) return;
    const powered = isPowered(state, hex);
    // Building never needs power, only running does. What makes power needs none at all (D43).
    // On a source of power only its tap is worth a button: everything else would be refused.
    const tap = known.kind === 'known' ? known.deposit?.source?.tap : undefined;
    for (const { id, label } of tap ? [tapFor(tap)] as { id: StructureKind; label: string }[] : STRUCTURES) {
      const { power } = structureDef(id);
      const alone = power?.uses && !powered ? ', stands idle until power reaches it' : '';
      // Whatever takes corridors shows as a ghost first (D36).
      const build = { type: 'build', kind: id, hex } as const;
      const hasGoods = structureDef(id).slots.length > 0;
      const isOpen = hasGoods && applyCommand(state, asPlanned(build, planning)).ok;
      actions.order(label, build, alone, isOpen ? { type: 'mode', mode: placeMode(state, id, hex, planning) } : build);
    }
    if (tap) return;
    const piece = pieceMode(state, hex, planning);
    actions.order('Corridor piece', { type: 'lay', hex, in: piece.in, out: piece.out, channel: piece.channel }, '', { type: 'mode', mode: piece });
  };
  const scout = () => actions.order('Send bot here', { type: 'scout', hex });
  const offerGather = () => {
    const byHand = known.kind === 'known' ? terrainDef(known.terrain.id).byHand : undefined;
    if (byHand) actions.order(`Gather ${price(byHand)} by hand`, { type: 'gather', hex });
  };
  const at = `(${hex.q},${hex.r})`;

  if (known.kind === 'fog') {
    const lines = cancel();
    scout();
    const { landmark } = known;
    return landmark ? panel(`${landmark.label}, unexplored ${at}`, ['Its glow shows through the fog.', ...describeSource(state, landmark), ...lines])
      : panel(`Unexplored ${at}`, ['Send the bot to see what is here.', ...lines]);
  }
  // Never says what the deposit is, or what would read it (D16).
  if (known.kind === 'unreadable') {
    const lines = cancel();
    actions.order('Re-scan the signal', { type: 'signal', hex });
    scout();
    const scan = canReadSignal(state, hex) ? 'Your sensors can read this now. Scan it again.' : 'It cannot be read yet.';
    return panel(`${UNREADABLE_SIGNAL} ${at}`, [scan, ...lines]);
  }
  const ground = [known.terrain, known.deposit].flatMap((d) => (d ? [d.label] : [])).join(', ');
  const where = `${ground} ${at}`;
  const note = [
    ...(terrainDef(known.terrain.id).noBuilding ? ['Nothing can stand here. A Water Pump goes on land next to it.'] : []),
    ...describeSource(state, known.deposit),
  ];
  if (isClaimed(state.map, hex)) {
    const building = buildingAt(state, hex);
    const piece = pieceAt(state, hex);
    const lines = building ? describeStructure(state, building, actions, planning)
      : piece ? describePiece(state, piece, actions, planning) : [];
    lines.push(...cancel());
    const planned = plannedAt(state, hex);
    if (planned) {
      offerLinks(state, planned.id, planned.kind, {}, actions, planning, 'From the planned building');
    }
    if (isBuilt) offerRobot();
    offerGather();
    if (!building) offerGrind(actions, hex);
    if (hasRoom(state, hex, planning ? openJobs(state) : orderedJobs(state))) offerBuildings();
    const blueprint = captureBlueprint(state, hex, BLUEPRINT_RADIUS);
    if (blueprint.structures.length + blueprint.pieces.length > 0) {
      const size = [
        count(blueprint.structures.length, 'building'), count(blueprint.links.length, 'link'),
        ...(blueprint.pieces.length > 0 ? [count(blueprint.pieces.length, 'corridor piece')] : []),
      ].join(', ');
      actions.add('Copy this block', { type: 'mode', mode: { type: 'stamp', blueprint } }, true, size);
    }
    if (!building) scout();
    const hint = openingHint(state);
    if (hint && !building && !piece) lines.push(hint);
    return panel(building ? structureDef(building.kind).label : piece ? `Corridor ${at}` : where, building || piece || jobs.length > 0 ? lines : ['Your land', ...note, ...lines, describeEcology(state, hex)],
      building && isStorage(building.kind) ? slotCells(building) : []);
  }
  // Land that is about to be claimed can already be planned on.
  if (jobs.some((j) => j.type === 'claim')) {
    const lines = cancel();
    if (hasRoom(state, hex, planning ? openJobs(state) : orderedJobs(state))) offerBuildings();
    const claim = jobs.find((j) => j.type === 'claim')!;
    const goods = Object.fromEntries(entries(claim.paid).map(([id, n]) => [id, n / UNIT]));
    const paid = claim.paidEu / UNIT + euOf(goods);
    const budget = paid > 0
      ? [`Paid: ${paid} EU. Remaining: 0 EU.`]
      : describeBudget(state, hex);
    return panel(where, [...note, ...lines, ...budget]);
  }
  actions.order('Claim', { type: 'claim', hex });
  const lines = cancel();
  scout();
  return panel(where, [...note, ...describeBudget(state, hex), ...lines]);
}
