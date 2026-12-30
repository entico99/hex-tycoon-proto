import {
  absorptionAt, applyCommand, autoConnect, bestRotation, canRotate, outTaken, fixedSides, isStorage, SIDE_NAMES, sumAmounts, blockedMove, buildingAt, canReadSignal, captureBlueprint, claimFrontier, clearances, CORE, CORRIDOR_TIERS, ECOLOGY, ecologyAt, entries,
  distance, equals, funds, groundInTheWay, hasRoom, hexesOf, isClaimed, EU_VALUES, EXPANSION, euOf, JOB_TICK_MS, jobSite, jobTicks, loadOf, openJobs, orderedJobs, portsOf, quoteJob,
  isShort, isThrottled, powerRange, powerReports, reaches, refusedGoods, resourceDef, RESOURCES, scaleAmounts, siteById, storesOneGood, STRUCTURES, structureById, structureDef,
  stacksOf, stageOf, survey, techDef, terrainDef, ticksLeft, tripsFor, TOOL_TIERS, UNIT, UNREADABLE_SIGNAL, waitOf,
  type Amounts, type PortWay, type Sides, type Axial, type Blueprint, type ChannelId, type Command, type Corridor, type CorridorStatus,
  type GridReport, type Job, type JobOrder, type ResourceId, type SimState, type Structure,
  type StructureKind, type StructureStatus,
} from '@hex/sim';
import type { PanelAction, PanelCell, PanelView, StockItem } from '@hex/ui';

/** What the next tap on the map does, if not select a hex. */
export type Mode =
  | { readonly type: 'link'; readonly from: number; readonly channel?: ChannelId }
  | { readonly type: 'relocate'; readonly structure: number }
  | { readonly type: 'stamp'; readonly blueprint: Blueprint }
  /** A building that shows as a ghost with its corridors. A tap elsewhere takes it there. */
  | {
      readonly type: 'place';
      readonly kind: StructureKind;
      readonly hex: Axial;
      readonly facing: number;
      readonly connect: boolean;
    }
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
  /** The player is asked whether to start over. */
  readonly restart?: boolean;
}

export const NO_FOCUS: Focus = { hex: null, mode: null, jobs: false };

/** While planning, new jobs are staged. Commands that are not jobs ignore the flag. */
export const asPlanned = <T extends Command>(command: T, planning: boolean): T =>
  planning ? { ...command, staged: true } : command;

/** What a panel button does: a sim command, a new mode for the next tap, or a new game. */
export type Intent =
  | Command
  | { readonly type: 'mode'; readonly mode: Mode }
  | { readonly type: 'ask-restart' }
  | { readonly type: 'restart' };

export interface Panel {
  readonly view: PanelView | null;
  readonly intents: ReadonlyMap<string, Intent>;
}

/** The steps of the lens button: the normal map, then each channel. */
export const LENSES: readonly { readonly channel: ChannelId | null; readonly label: string; readonly hint: string }[] = [
  { channel: null, label: 'All', hint: 'All channels' },
  { channel: 'solids', label: 'Solids', hint: 'Solid goods and where they get stuck' },
  { channel: 'fluids', label: 'Water', hint: 'Water: pumps and what they feed' },
  { channel: 'power', label: 'Power', hint: 'Power: what the base core and pylons reach' },
  { channel: 'waste', label: 'Waste', hint: 'Waste: who makes it and who clears it' },
  { channel: 'ecology', label: 'Ecology', hint: 'Ecology from 0 to 100: green land absorbs waste faster' },
];

const STRUCTURE_STATUS: Readonly<Record<StructureStatus, string>> = {
  idle: 'Idle',
  packed: 'Packed up, waiting to be moved',
  running: 'Running',
  'short-input': 'Short of input',
  'output-full': 'Output is full: move goods out faster',
  'waste-full': 'Waste is full',
  'off-grid': 'No power reaches it',
  'not-connected': 'Ready, but not connected to a grid',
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

const price = (units: Amounts): string =>
  entries(units).map(([id, n]) => `${n} ${resourceDef(id).label}`).join(', ') || 'Free';

const bankedEu = ({ expansion }: SimState): number => Math.floor(expansion.bankedEu / UNIT);

const percent = (permille: number): string => `${Math.floor(permille / 10)}%`;

/** Supply and demand of the grid that is tightest, so that spare power elsewhere never hides a shortage. */
function powerItem(state: SimState): StockItem[] {
  const reports = powerReports(state.structures);
  const members = reports.filter((r) => r.grid.members.length > 0);
  const offGrid = state.structures.filter((s) => s.status === 'off-grid').length;
  if (members.length + offGrid === 0) return [];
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

/** The command a tap on a hex gives in a mode, or undefined if there is nothing to act on. */
export function tapCommand(state: SimState, mode: Mode, hex: Axial): JobOrder | StampOrder | undefined {
  if (mode.type === 'stamp') return { type: 'stamp', blueprint: mode.blueprint, hex };
  if (mode.type === 'claim') return { type: 'claim', hex };
  if (mode.type === 'place' || mode.type === 'sides') return undefined;
  if (mode.type === 'relocate') return { type: 'relocate', structure: mode.structure, hex };
  const to = buildingAt(state, hex)?.id ?? plannedAt(state, hex)?.id;
  return to === undefined ? undefined : { ...mode, to };
}

type StampOrder = Extract<Command, { type: 'stamp' }>;

const plannedAt = (state: SimState, hex: Axial) =>
  openJobs(state).find((j): j is Extract<Job, { type: 'build' }> => j.type === 'build' && equals(j.hex, hex));

/** Hexes where a tap would work in this mode, or would if there were enough to pay for it. */
export function modeTargets(state: SimState, mode: Mode, planning = false): Axial[] {
  if (mode.type === 'place' || mode.type === 'sides') return [];
  if (mode.type === 'claim') return claimFrontier(state).map(({ hex }) => hex);
  const jobs = openJobs(state);
  const hexesFor = (type: Job['type']) =>
    jobs.flatMap((j) => (j.type === type && 'hex' in j ? [j.hex] : []));
  const candidates =
    mode.type === 'link'
      ? [...state.structures.map((s) => s.hex), ...hexesFor('build')]
      : [...hexesOf(state.map).filter((h) => isClaimed(state.map, h)), ...hexesFor('claim')];
  return candidates.filter((hex) => {
    const command = tapCommand(state, mode, hex);
    if (!command) return false;
    const result = applyCommand(state, asPlanned(command, planning));
    return result.ok || result.short === true;
  });
}

const seconds = (ticks: number): string => `${((ticks * JOB_TICK_MS) / 1000).toFixed(1)} s`;

/** Collects buttons. Whether one is enabled always comes from the sim, through a dry run. */
class Actions {
  readonly list: PanelAction[] = [];
  readonly intents = new Map<string, Intent>();

  constructor(private readonly state: SimState, private readonly planning: boolean) {}

  command(label: string, command: Command, detail?: string) {
    const result = applyCommand(this.state, command);
    this.add(label, command, result.ok, result.ok ? detail : result.reason);
  }

  /** A job, with its price and its time, or what is missing to pay for it. The button can open a mode instead. */
  order(label: string, command: JobOrder, effect = '', intent: Intent = command) {
    const result = applyCommand(this.state, asPlanned(command, this.planning));
    if (!result.ok) return this.add(label, intent, false, result.reason);
    const job = result.state.jobs.find((j) => j.id === this.state.nextId)!;
    const { eu, pays } = quoteJob(this.state, job, this.planning ? openJobs(this.state) : undefined);
    const cost = eu === null ? price(pays) : `${eu} EU`;
    const trips = tripsFor(scaleAmounts(pays, UNIT));
    const hauling = trips > 1 ? `, ${trips} trips` : '';
    this.add(label, intent, true, `${cost}, ${seconds(jobTicks(result.state, job))}${hauling}${effect}`);
  }

  add(label: string, intent: Intent, enabled = true, detail?: string) {
    const id = JSON.stringify(intent);
    this.intents.set(id, intent);
    this.list.push({ id, label, enabled, ...(detail === undefined ? {} : { detail }) });
  }
}

const structureName = (state: SimState, id: number): string => {
  const { kind, hex } = siteById(state, id, openJobs(state))!;
  return `${structureDef(kind).label} (${hex.q},${hex.r})`;
};

const JOB_LABEL: Readonly<Record<Job['type'], string>> = {
  scout: 'Scout', signal: 'Re-scan', claim: 'Claim', build: 'Build', relocate: 'Move',
  link: 'Link', upgrade: 'Upgrade', retool: 'Better tools',
};

function jobLabel(state: SimState, job: Job): string {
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

const sideList = (sides: Sides, way: PortWay): string =>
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

/** The sides of a building that can be turned, with a button that turns it as its corridors allow. */
function describeRotation(state: SimState, structure: Structure, actions: Actions): string[] {
  const { id, facing } = structure;
  const turns = [1, 2, 3, 4, 5].map((by) => {
    const command = { type: 'rotate', structure: id, facing: (facing + by) % 6 } as const;
    return { command, result: applyCommand(state, command) };
  });
  const [next] = turns;
  const open = turns.find(({ result }) => result.ok);
  const blocker = next!.result.ok ? undefined : next!.result.reason;
  const detail = !blocker ? 'Free' : open ? `Free. Skips a turn: ${blocker}` : blocker;
  actions.add('Rotate', (open ?? next!).command, open !== undefined, detail);
  return describeFixed(fixedSides(structure));
}

const describeFixed = (sides: Sides): string[] =>
  [`Takes in: ${sideList(sides, 'in')}.`, `Gives out: ${sideList(sides, 'out')}.`];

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
      `Tap for ${command.way ? `Force ${WAY_LABEL[command.way]}` : 'Auto'}${refused ? `. ${refused}` : ''}`);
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

/** The slots of a hub, for the panel to draw. */
const hubCells = ({ kind, stock }: Structure): PanelCell[] =>
  stacksOf(kind, stock).map(({ resource, amount, size }) =>
    resource === null
      ? { label: 'Empty', value: '', fill: 0 }
      : { label: resourceDef(resource).label, value: `${Math.floor(amount / UNIT)}/${size / UNIT}`, fill: amount / size },
  );

/**
 * One button for each channel that a building gives, so a corridor never carries the wrong thing. A
 * hub makes no waste, so its button for waste stays off until there is some in it.
 */
function offerLinks(
  state: SimState, from: number, kind: StructureKind, stock: Amounts, actions: Actions, planning: boolean, detail: string,
) {
  const taken = outTaken(state, from, planning ? openJobs(state) : orderedJobs(state));
  const offered = structureDef(kind).slots.filter((s) => s.offers).map((s) => resourceDef(s.resource));
  const channels = [...new Set(offered.map((r) => r.channel))];
  for (const channel of channels) {
    const goods = offered.filter((r) => r.channel === channel);
    const what = channels.length === 1 ? '' : goods.length === 1 ? `${goods[0]!.label} ` : 'goods ';
    const mode: Mode = { type: 'link', from, ...(channels.length > 1 ? { channel } : {}) };
    const isBare = channel === 'waste' && structureDef(kind).storageSlots !== undefined
      && !goods.some(({ id }) => stock[id]);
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
  const job = { id: 0, type: 'claim', hex, staged: false, paid: {}, paidEu: 0, carried: 0, delivered: 0, remainingTicks: 0 } as const;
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
  const load = loadOf(job);
  if (load) {
    const goods = entries(load.goods).map(([id, n]) => `${Math.ceil(n / UNIT)} ${resourceDef(id).label}`).join(', ');
    const trip = load.trips > 1 ? `, trip ${load.trip} of ${load.trips}` : '';
    return `${stageOf(job) === 'bringing' ? 'bringing' : 'fetching'} ${goods}${trip}, ${left}`;
  }
  const percent = Math.floor(100 * (1 - job.remainingTicks / jobTicks(state, job, [])));
  const walking = bot.next !== null || !equals(bot.hex, jobSite(state, job, []));
  return `${Math.max(0, percent)}% done, ${walking ? 'bot on its way, ' : ''}${left}`;
}

function jobStatus(state: SimState, job: Job): string {
  const active = progress(state, job);
  if (active) return active;
  const wait = waitOf(state, job);
  switch (wait.type) {
    case 'planned': return 'planned, not started. Start the plan under Jobs';
    case 'next': return 'ready, waiting for the bot';
    case 'earlier-job': return 'waiting for an earlier job';
    case 'other-bot': return 'waiting for another bot to finish here';
    case 'blocked': return wait.reason;
  }
}

/** A job is paid when it is ordered (D18). A plan has cost nothing. */
const offerCancel = (state: SimState, job: Job, actions: Actions) =>
  actions.command(
    `Cancel: ${jobLabel(state, job)}`, { type: 'cancel', job: job.id },
    entries(job.paid).length > 0 || job.paidEu > 0 ? 'Full refund' : 'Nothing was paid',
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
  actions.add('Start the plan', { type: 'release' }, true,
    left.length > 0 ? `Starts ${staged - left.length} of ${count(staged, 'job')}` : count(staged, 'job'));
  // The first one that stays behind names what is missing.
  const rest = left.length > 0 ? applyCommand(result.state, { type: 'release' }) : undefined;
  return rest && !rest.ok && rest.short ? [`Not enough for the whole plan. ${rest.reason}.`] : [];
}

function describeJobs(state: SimState, actions: Actions, planning: boolean): string[] {
  const lines = [`Tools: ${TOOL_TIERS[state.tooling]!.label}`];
  for (const { job } of state.bots) {
    lines.push(
      job
        ? `Now: ${jobLabel(state, job)}: ${jobStatus(state, job)}`
        : 'The bot has nothing it can start.',
    );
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
  state.jobs.slice(0, JOBS_SHOWN).forEach((job, i) => {
    const label = jobLabel(state, job);
    lines.push(`${i + 1}. ${label}: ${jobStatus(state, job)}`);
    if (i > 0 && state.jobs[i - 1]!.staged === job.staged) actions.command(`First: ${label}`, { type: 'prioritize', job: job.id }, 'Move to the front');
    offerCancel(state, job, actions);
  });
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
  if (status === 'not-connected' || status === 'packed') return `${STRUCTURE_STATUS[status]}.`;
  if (speed === 0) return 'Ready: nothing on its grid needs its power right now.';
  if (status === 'running') return `Gives all of its ${rate(makes)} Power per s.`;
  return `Gives ${rate((makes * speed) / 1000)} of ${rate(makes)} Power per s, as much as its grid needs.`;
}

/** Everything a building takes and gives at full speed, power included. */
function describeRecipe(kind: StructureKind): string[] {
  const { recipe, power } = structureDef(kind);
  const watts = { consumes: power?.uses, produces: power?.makes };
  return RECIPE_VERBS.flatMap(([side, verb]) => {
    const parts = entries(recipe?.[side] ?? {}).map(([id, n]) => `${n / 1000} ${resourceDef(id).label}`);
    if (watts[side]) parts.push(`${watts[side] / 1000} Power`);
    return parts.length > 0 ? [`${verb} ${parts.join(', ')} per s.`] : [];
  });
}

/** The grid of a pylon, or of a building that makes or uses power. */
function describePower(state: SimState, structure: Structure): string[] {
  const { power } = structureDef(structure.kind);
  if (!power || structure.status === 'packed') return [];
  const report = powerReports(state.structures).find((r) => reaches(r.grid.nodes, structure.hex));
  if (!report && power.makes) return ['It has to stand in the ring of the base core or of a Power Pylon.'];
  if (!report) return [`The base core powers ${CORE.range} hex around it. Power Pylons carry power further.`];
  const { grid, supply, demand, canUse, efficiency } = report;
  const pylons = count(grid.nodes.length - (grid.hasCore ? 1 : 0), 'pylon');
  const range = powerRange(structure);
  return [
    ...(range > 0 ? [
      `Serves every building within ${range} hexes. Pylons up to ${range * 2} hexes apart join by wire.`,
      `Its grid: ${grid.hasCore ? 'base core, ' : ''}${pylons}, ${count(grid.members.length, 'building')}.`,
    ] : []),
    `Grid power per s: supply ${rate(supply)}, demand ${rate(demand)}${canUse > demand ? `, up to ${rate(canUse)} if everything runs` : ''}.`,
    ...(!isShort(report) ? []
      : supply === 0 ? ['⚠ Nothing on this grid makes power.']
      : [`⚠ Power shortage: ${rate(demand - supply)} missing, so every user on this grid runs at ${percent(efficiency)} of what it could.`]),
  ];
}

/** The recipe while the grid is short: each full rate beside the rate now (D38). */
function describeThrottle({ kind, speed, wants, venting }: Structure): string[] {
  const { recipe, power } = structureDef(kind);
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

/** Tells the player about the core, on the hex it lies under. */
const describeCore = (hex: Axial): string[] =>
  equals(hex, CORE.hex)
    ? [`The base core lies here: up to ${rate(CORE.makes)} Power per s for buildings within ${CORE.range} hex.`]
    : [];

/** What to tell the player when a technology was found, or undefined if none was. */
export function discoveryNote(before: SimState, after: SimState): string | undefined {
  const found = after.techs.filter((t) => !before.techs.includes(t));
  if (found.length === 0) return undefined;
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

function describeStructure(state: SimState, structure: Structure, actions: Actions, planning: boolean): string[] {
  const { id, kind, stock, status, speed, venting } = structure;
  const def = structureDef(kind);
  const lines: string[] = [];
  if (def.recipe) {
    const now = status === 'short-power' && speed === 0 ? 'Stopped: no power on its grid'
      : status === 'short-input' ? missingInput(structure) : STRUCTURE_STATUS[status];
    const makes = def.power?.makes;
    lines.push(makes ? describeMaker(structure, makes) : `${now} (${Math.round(speed / 10)}% speed)`,
      ...(status !== 'off-grid' && status !== 'packed' && isThrottled(structure) ? describeThrottle(structure) : describeRecipe(kind)));
  }
  lines.push(...describePower(state, structure));
  if (venting) lines.push('⚠ Venting: waste is backing up. It clears slowly by itself.');
  if (structure.cutOff) {
    lines.push('⚠ A corridor here did not fit the rules any more and was cut. Its price came back. Link it again if you need it.');
    actions.command('Hide the warning', { type: 'dismiss', structure: id });
  }
  if (storesOneGood(structure)) lines.push(...describeYard(structure, actions));
  if (def.convertsToEu) lines.push(...describeDepot(state, structure, actions));
  else if (def.storageSlots) lines.push(...describeHub(structure));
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
  offerLinks(state, id, kind, stock, actions, planning, 'New corridor');
  if (isStorage(kind)) lines.push(...describeSides(state, structure, actions));
  if (canRotate(kind)) lines.push(...describeRotation(state, structure, actions));

  /** The upgrade of a corridor that is ordered, planned or under way. */
  const upgradeOf = ({ id: corridor }: Corridor) =>
    openJobs(state).find((j) => j.type === 'upgrade' && j.corridor === corridor);
  const describeCorridor = (corridor: Corridor, other: string) => {
    const job = upgradeOf(corridor);
    const tier = CORRIDOR_TIERS[corridor.tier]!;
    const target = structureById(state, corridor.to)!;
    const refused = refusedGoods(state, corridor).map((r) => resourceDef(r).label).join(' and ');
    const why = target.stores
      ? `this yard stores only ${resourceDef(target.stores).label}, not ${refused}`
      : `the depot blocks ${refused}`;
    lines.push(
      `${other}: ${tier.label} ${rate(corridor.flow)} / ${rate(tier.capacity)} per s, ` +
        (job && corridor.status === 'limited' ? 'bottleneck' : CORRIDOR_STATUS[corridor.status]) +
        (refused ? `, ${why}` : ''),
    );
    if (job) {
      const next = CORRIDOR_TIERS[corridor.tier + 1]!.label;
      lines.push(`Upgrade to ${next}: ${jobStatus(state, job)}`);
    }
  };
  for (const corridor of state.corridors.filter((c) => c.from === id)) {
    const name = structureName(state, corridor.to) + cargoNote(state, corridor);
    describeCorridor(corridor, `→ ${name}`);
    const next = CORRIDOR_TIERS[corridor.tier + 1];
    const job = upgradeOf(corridor);
    const upgrade = { type: 'upgrade', corridor: corridor.id } as const;
    if (job && (!job.staged || planning)) { // a plan never stands in the way of an order (D18)
      actions.add(`${next!.label} → ${name}`, upgrade, false, `Upgrade ordered: ${jobStatus(state, job)}`);
    } else if (next) actions.order(`${next.label} → ${name}`, upgrade);
    if (job) offerCancel(state, job, actions);
    actions.command(`Unlink → ${name}`, { type: 'unlink', corridor: corridor.id }, unlinkHint(state, corridor));
  }
  for (const corridor of state.corridors.filter((c) => c.to === id)) {
    const name = structureName(state, corridor.from) + cargoNote(state, corridor);
    describeCorridor(corridor, `← ${name}`);
    const job = upgradeOf(corridor);
    if (job) offerCancel(state, job, actions);
    actions.command(`Unlink ← ${name}`, { type: 'unlink', corridor: corridor.id }, unlinkHint(state, corridor));
  }
  const incoming = state.corridors.some((c) => c.to === id);
  for (const { resource, amount, etaMs } of clearances(state, structure)) {
    const left = `${number(amount)} ${resourceDef(resource).label} left`;
    const when = etaMs === null ? ''
      : `, about ${clock(etaMs)} ${incoming ? 'after you unlink what comes in (←)' : 'from now'}`;
    lines.push(`To remove it, empty it first: ${left}${when}.`);
  }
  const held = blockedMove(state, structure);
  const relocate: Intent = { type: 'mode', mode: { type: 'relocate', structure: id } };
  actions.add(`Move ${def.label}`, relocate, !held, held ?? 'Corridors come along');
  actions.command(`Remove ${def.label}`, { type: 'remove', structure: id }, 'Full refund');
  return lines;
}

/** Beside a hub there can be a corridor for goods and one for waste, so the one for waste says so. */
const cargoNote = (state: SimState, { from, to, channel }: Corridor): string =>
  channel === 'waste' && [from, to].some((id) => structureDef(structureById(state, id)!.kind).storageSlots)
    ? `, ${RESOURCES.find((r) => r.channel === channel)!.label}` : '';

/** A corridor from an older save may cross water, and could not be linked again (D34). */
function unlinkHint(state: SimState, { from, to }: Corridor): string {
  const [a, b] = [structureById(state, from)!, structureById(state, to)!];
  const block = groundInTheWay(state.map, a.hex, b.hex);
  return block?.ground === 'blocked' ? `Full refund. It crosses ${block.label}, so it cannot be linked again` : 'Full refund';
}

type PlaceMode = Extract<Mode, { type: 'place' }>;

const placeOrder = ({ kind, hex, facing, connect }: PlaceMode) => ({ type: 'place', kind, hex, facing, connect }) as const;

/** What a building would connect to, as the order itself works it out. */
const connectionsOf = (state: SimState, { kind, hex, facing }: PlaceMode, planning: boolean) =>
  autoConnect(state, asPlanned({ type: 'build', kind, hex, facing }, planning));

/** The first ghost: turned to get the most corridors by itself. */
function placeMode(state: SimState, kind: StructureKind, hex: Axial, planning: boolean): PlaceMode {
  const facing = canRotate(kind) ? bestRotation(state, asPlanned({ type: 'build', kind, hex }, planning)) : 0;
  return { type: 'place', kind, hex, facing, connect: true };
}

/** The game with the building that is being placed, and its corridors, as planned jobs. For drawing only. */
export function shownState(state: SimState, { mode }: Focus, planning = false): SimState {
  if (mode?.type !== 'place') return state;
  const { preview } = connectionsOf(state, mode, planning);
  if (!preview) return state;
  const isNew = (j: Job) => j.id >= state.nextId;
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
    return isPowered(state, mode.hex) ? [`Uses ${rate(uses)} Power per s, from a pylon that is still to be built.`]
      : ['⚠ No power reaches this hex, so it would stand still here.'];
  }
  const coming = openJobs(state).flatMap((j) =>
    (j.type === 'build' && reaches(report.grid.nodes, j.hex) ? [structureDef(j.kind).power ?? {}] : []));
  const sum = (key: 'uses' | 'makes') => coming.reduce((n, p) => n + (p[key] ?? 0), 0);
  const needed = report.canUse + sum('uses') + uses;
  const supply = report.supply + sum('makes');
  const share = needed > supply ? `: ${percent((supply * 1000) / needed)} speed for all when busy` : '';
  return [`Uses ${rate(uses)} Power per s. This grid then has ${rate(supply)} for up to ${rate(needed)}${share}.`];
}

/** The building that is being placed: what it connects to, what it costs, and how to change that. */
function describePlacing(state: SimState, mode: PlaceMode, actions: Actions, planning: boolean): string[] {
  const { kind, facing, connect } = mode;
  const { preview, reason, links, skipped } = connectionsOf(state, mode, planning);
  const command = placeOrder(mode);
  const result = applyCommand(state, asPlanned(command, planning));
  const added = (preview?.jobs ?? []).filter((j) => j.id >= state.nextId && (connect || j.type === 'build'));
  // Each part is priced after the ones before it, as the order does.
  const pays = sumAmounts(...added.map((job) =>
    quoteJob(preview!, job, openJobs(preview!).filter((j) => j.id < job.id && (planning || !j.staged))).pays));
  actions.add(planning ? 'Add to the plan' : 'Build', command, result.ok, result.ok ? `${price(pays)} in total` : result.reason);
  if (canRotate(kind)) {
    actions.add('Rotate', { type: 'mode', mode: { ...mode, facing: (facing + 1) % 6 } }, true, 'Turns by one side');
  }
  if (structureDef(kind).slots.length > 0) {
    actions.add(`Auto-connect: ${connect ? 'on' : 'off'}`, { type: 'mode', mode: { ...mode, connect: !connect } }, true,
      `Tap to switch ${connect ? 'off' : 'on'}`);
  }
  const at = (id: number) => structureName(preview!, id);
  return [
    ...(reason ? [`${reason}.`] : []),
    ...(connect ? links.map(({ order, neighbor, goods }) =>
      `${order.from === neighbor ? '←' : '→'} ${at(neighbor)}: ${goods.map((g) => resourceDef(g).label).join(', ')}`) : []),
    ...(connect ? skipped.map((s) => `Not connected: ${at(s.neighbor)}. ${s.reason}.`) : []),
    ...(connect && preview && links.length + skipped.length === 0 ? ['No building next to it to connect.'] : []),
    ...describePowerHere(state, mode),
    ...(canRotate(kind) ? describeFixed(fixedSides({ kind, facing, forced: [] })) : []),
    'Tap another hex to move it there.',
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
    const any = modeTargets(state, focus.mode, planning).length > 0;
    const { type } = focus.mode;
    if (type === 'place') return buttonsFirst(panel(`Place ${structureDef(focus.mode.kind).label}`, describePlacing(state, focus.mode, actions, planning)));
    if (type === 'sides') {
      const storage = structureById(state, focus.mode.structure)!;
      return buttonsFirst(panel(`Sides of ${structureDef(storage.kind).label}`, describeSideSettings(state, storage, actions)));
    }
    const title = {
      link: 'New corridor', relocate: 'Move building', stamp: 'Place blueprint', claim: 'Claim land',
    }[type];
    const pick = type === 'claim' ? 'Tap a hex with a number: its price in Exploration Units (EU).' : 'Tap a highlighted hex.';
    const from = focus.mode.type === 'link' ? siteById(state, focus.mode.from, openJobs(state)) : undefined;
    const firstFree = from && structureDef(from.kind).restarts
      ? ' It is free while no other one brings Scrap to storage.' : '';
    const hints = {
      link: `Costs ${price(CORRIDOR_TIERS[0]!.costPerHex)} per hex of length.${firstFree}`,
      relocate: 'It stops working until it stands again. Longer corridors cost the difference.',
      claim: `You have ${bankedEu(state)} EU. Amber takes at least half of it, red is more than that.`,
      stamp: 'Tap where the middle should go. Corridors are included, at the basic tier.',
    };
    return panel(title, [any ? pick : 'There is no place for it right now.', hints[type]]);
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

  const { hex } = focus;
  const known = hex && survey(state.map, hex);
  if (!hex || !known || known.kind === 'outside') return { view: null, intents: actions.intents };

  const jobs = openJobs(state).filter((j) => 'hex' in j && equals(j.hex, hex));
  /** Buttons to drop the jobs on this hex, and why each one is waiting. */
  const cancel = (): string[] => jobs.map((job) => {
    offerCancel(state, job, actions);
    return `${jobLabel(state, job)}: ${jobStatus(state, job)}`;
  });
  const offerBuildings = () => {
    if (known.kind === 'known' && terrainDef(known.terrain.id).noBuilding) return;
    const powered = isPowered(state, hex);
    for (const { id, label } of STRUCTURES) {
      const { power } = structureDef(id);
      const alone = power && !power.range && !powered ? ', no power in reach yet' : '';
      // Whatever takes corridors shows as a ghost first (D36).
      const build = { type: 'build', kind: id, hex } as const;
      const hasGoods = structureDef(id).slots.length > 0;
      const isOpen = hasGoods && applyCommand(state, asPlanned(build, planning)).ok;
      actions.order(label, build, alone, isOpen ? { type: 'mode', mode: placeMode(state, id, hex, planning) } : build);
    }
  };
  const scout = () => actions.order('Send bot here', { type: 'scout', hex });
  const at = `(${hex.q},${hex.r})`;

  if (known.kind === 'fog') {
    const lines = cancel();
    scout();
    return panel(`Unexplored ${at}`, ['Send the bot to see what is here.', ...lines]);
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
  const note = terrainDef(known.terrain.id).noBuilding ? ['Nothing can stand here. A Water Pump goes on land next to it.'] : [];
  if (isClaimed(state.map, hex)) {
    const building = buildingAt(state, hex);
    const lines = building ? describeStructure(state, building, actions, planning) : [];
    lines.push(...describeCore(hex));
    lines.push(...cancel());
    const planned = plannedAt(state, hex);
    if (planned) {
      offerLinks(state, planned.id, planned.kind, {}, actions, planning, 'From the planned building');
    }
    if (hasRoom(state, hex, planning ? openJobs(state) : orderedJobs(state))) offerBuildings();
    const blueprint = captureBlueprint(state, hex, BLUEPRINT_RADIUS);
    if (blueprint.structures.length > 0) {
      const size = `${count(blueprint.structures.length, 'building')}, ${count(blueprint.links.length, 'corridor')}`;
      actions.add('Copy this block', { type: 'mode', mode: { type: 'stamp', blueprint } }, true, size);
    }
    if (!building) scout();
    return panel(building ? structureDef(building.kind).label : where, building || jobs.length > 0 ? lines : ['Your land', ...note, ...lines, describeEcology(state, hex)],
      building && structureDef(building.kind).storageSlots ? hubCells(building) : []);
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
    return panel(where, [...lines, ...budget]);
  }
  actions.order('Claim', { type: 'claim', hex });
  const lines = cancel();
  scout();
  return panel(where, [...note, ...describeBudget(state, hex), ...lines]);
}
