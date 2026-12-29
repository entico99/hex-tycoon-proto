import {
  applyCommand, blockedByWaste, buildingAt, captureBlueprint, clearances, CORRIDOR_TIERS, entries,
  equals, funds, hasRoomFor, hexesOf, isClaimed, JOB_TICK_MS, jobCost, jobTicks, openJobs,
  resourceDef, RESOURCES, sharesHex, shortfall, siteById, STRUCTURES, structureById, structureDef,
  structuresAt, survey, TOOL_TIERS, UNIT, UNREADABLE_SIGNAL,
  type Amounts, type Axial, type Blueprint, type Command, type Corridor, type CorridorStatus,
  type Job, type JobOrder, type SimState, type Structure, type StructureStatus,
} from '@hex/sim';
import type { PanelAction, PanelView, StockItem } from '@hex/ui';

/** What the next tap on the map does, if not select a hex. */
export type Mode =
  | { readonly type: 'link'; readonly from: number }
  | { readonly type: 'relocate'; readonly structure: number }
  | { readonly type: 'stamp'; readonly blueprint: Blueprint };

/** What the player is looking at. */
export interface Focus {
  readonly hex: Axial | null;
  readonly mode: Mode | null;
  /** The job list is open instead of a hex. */
  readonly jobs: boolean;
}

export const NO_FOCUS: Focus = { hex: null, mode: null, jobs: false };

/** What a panel button does: a sim command, or a new mode for the next tap. */
export type Intent = Command | { readonly type: 'mode'; readonly mode: Mode };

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
};

const CORRIDOR_STATUS: Readonly<Record<CorridorStatus, string>> = {
  idle: 'nothing to move',
  flowing: 'flowing',
  limited: 'bottleneck, upgrade it',
  blocked: 'blocked, the far end is full',
};

const number = (micro: number) => (micro / UNIT).toFixed(1);
const rate = (milli: number) => (milli / 1000).toFixed(1);

const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;

const clock = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

const price = (units: Amounts, more = ''): string =>
  entries(units).map(([id, n]) => `${n}${more} ${resourceDef(id).label}`).join(', ') || 'Free';

export const stockItems = (state: SimState): StockItem[] => {
  const held = funds(state);
  return RESOURCES.flatMap(({ id, label }) =>
    held[id] === undefined ? [] : [{ label, value: String(Math.floor(held[id] / UNIT)) }],
  );
};

/** The command a tap on a hex gives in a mode, or undefined if there is nothing to act on. */
export function tapCommand(state: SimState, mode: Mode, hex: Axial): JobOrder | StampOrder | undefined {
  if (mode.type === 'stamp') return { type: 'stamp', blueprint: mode.blueprint, hex };
  if (mode.type === 'relocate') return { type: 'relocate', structure: mode.structure, hex };
  const to = buildingAt(state, hex)?.id ?? plannedAt(state, hex)?.id;
  return to === undefined ? undefined : { type: 'link', from: mode.from, to };
}

type StampOrder = Extract<Command, { type: 'stamp' }>;

const plannedAt = (state: SimState, hex: Axial) =>
  openJobs(state).find((j) => j.type === 'build' && equals(j.hex, hex) && !sharesHex(j.kind));

/** Hexes where a tap would work in this mode. */
export function modeTargets(state: SimState, mode: Mode): Axial[] {
  const jobs = openJobs(state);
  const hexesFor = (type: Job['type']) =>
    jobs.flatMap((j) => (j.type === type && 'hex' in j ? [j.hex] : []));
  const candidates =
    mode.type === 'link'
      ? [...state.structures.map((s) => s.hex), ...hexesFor('build')]
      : [...hexesOf(state.map).filter((h) => isClaimed(state.map, h)), ...hexesFor('claim')];
  return candidates.filter((hex) => {
    const command = tapCommand(state, mode, hex);
    return command !== undefined && applyCommand(state, command).ok;
  });
}

const seconds = (ticks: number): string => `${((ticks * JOB_TICK_MS) / 1000).toFixed(1)} s`;

/** Collects buttons. Whether one is enabled always comes from the sim, through a dry run. */
class Actions {
  readonly list: PanelAction[] = [];
  readonly intents = new Map<string, Intent>();

  constructor(private readonly state: SimState) {}

  command(label: string, command: Command, detail?: string) {
    const result = applyCommand(this.state, command);
    this.add(label, command, result.ok, result.ok ? detail : result.reason);
  }

  /** A job, with its price, its time, and what it would have to wait for. */
  order(label: string, command: JobOrder) {
    const result = applyCommand(this.state, command);
    if (!result.ok) return this.add(label, command, false, result.reason);
    const job = result.state.jobs.at(-1)!;
    const cost = jobCost(result.state, job);
    const missing = shortfall(this.state, cost);
    const wait = entries(missing).length > 0 ? `, waits for ${price(missing, ' more')}` : '';
    this.add(label, command, true, `${price(cost)}, ${seconds(jobTicks(result.state, job))}${wait}`);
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
  scout: 'Scout', signal: 'Study the signal', claim: 'Claim', build: 'Build', relocate: 'Move',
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

/** Buttons shown for the job list. A longer plan is summed up, so the panel stays quick. */
const JOBS_SHOWN = 12;

function describeJobs(state: SimState, actions: Actions): string[] {
  const lines = [`Tools: ${TOOL_TIERS[state.tooling]!.label}`];
  for (const { job } of state.bots) {
    lines.push(
      job
        ? `Now: ${jobLabel(state, job)}, ${seconds(job.remainingTicks)} of work left`
        : 'The bot has nothing it can start.',
    );
    if (job) actions.command(`Cancel: ${jobLabel(state, job)}`, { type: 'cancel', job: job.id }, 'Full refund');
  }
  const staged = state.jobs.filter((j) => j.staged).length;
  lines.push(`Waiting: ${state.jobs.length - staged}. Planned: ${staged}.`);
  if (staged > 0) {
    actions.command('Start the plan', { type: 'release' }, count(staged, 'job'));
    actions.command('Discard the plan', { type: 'discard' });
  }
  const next = TOOL_TIERS[state.tooling + 1];
  if (next) actions.order(next.label, { type: 'retool' });
  for (const job of state.jobs.slice(0, JOBS_SHOWN)) {
    const label = jobLabel(state, job);
    actions.command(`Cancel: ${label}`, { type: 'cancel', job: job.id }, job.staged ? 'Planned' : 'Waiting');
    if (job !== state.jobs[0]) {
      actions.command(`First: ${label}`, { type: 'prioritize', job: job.id }, 'Move to the front');
    }
  }
  const hidden = state.jobs.length - JOBS_SHOWN;
  if (hidden > 0) lines.push(`${hidden} more jobs are not listed.`);
  return lines;
}

function describeStructure(state: SimState, structure: Structure, actions: Actions): string[] {
  const { id, kind, stock, status, speed, venting } = structure;
  const def = structureDef(kind);
  const lines: string[] = [];
  if (def.recipe) lines.push(`${STRUCTURE_STATUS[status]} (${Math.round(speed / 10)}% speed)`);
  if (venting) lines.push('⚠ Venting: waste is backing up. It clears slowly by itself.');
  if (def.claimRange) lines.push(`${def.label}: lets you claim land up to ${def.claimRange} hexes away.`);
  for (const { resource, capacity } of def.slots) {
    lines.push(`${resourceDef(resource).label}: ${number(stock[resource]!)} / ${capacity}`);
  }

  if (def.slots.some((s) => s.offers)) {
    actions.add('Link to…', { type: 'mode', mode: { type: 'link', from: id } }, true, 'New corridor');
  }
  const describeCorridor = (corridor: Corridor, other: string) => {
    const tier = CORRIDOR_TIERS[corridor.tier]!;
    lines.push(
      `${other}: ${tier.label} ${rate(corridor.flow)} / ${rate(tier.capacity)} per s, ` +
        CORRIDOR_STATUS[corridor.status],
    );
  };
  for (const corridor of state.corridors.filter((c) => c.from === id)) {
    const name = structureName(state, corridor.to);
    describeCorridor(corridor, `→ ${name}`);
    const next = CORRIDOR_TIERS[corridor.tier + 1];
    if (next) actions.order(`${next.label} → ${name}`, { type: 'upgrade', corridor: corridor.id });
    actions.command(`Unlink → ${name}`, { type: 'unlink', corridor: corridor.id }, 'Full refund');
  }
  for (const corridor of state.corridors.filter((c) => c.to === id)) {
    const name = structureName(state, corridor.from);
    describeCorridor(corridor, `← ${name}`);
    actions.command(`Unlink ← ${name}`, { type: 'unlink', corridor: corridor.id }, 'Full refund');
  }
  const incoming = state.corridors.some((c) => c.to === id);
  for (const { resource, amount, etaMs } of clearances(state, structure)) {
    const left = `${number(amount)} ${resourceDef(resource).label} left`;
    const when = incoming ? 'after you unlink what comes in (←)' : 'from now';
    lines.push(`To remove it, empty it first: ${left}, about ${clock(etaMs)} ${when}.`);
  }
  const waste = blockedByWaste(state, structure);
  const relocate: Intent = { type: 'mode', mode: { type: 'relocate', structure: id } };
  actions.add(`Move ${def.label}`, relocate, !waste, waste ?? 'Corridors come along');
  actions.command(`Remove ${def.label}`, { type: 'remove', structure: id }, 'Full refund');
  return lines;
}

/** A block is a hex and its neighbours. */
const BLUEPRINT_RADIUS = 1;

/** Turns the state and the player's focus into panel text and buttons. */
export function describePanel(state: SimState, focus: Focus): Panel {
  const actions = new Actions(state);
  const panel = (title: string, lines: string[]): Panel => ({
    view: { title, lines, actions: actions.list },
    intents: actions.intents,
  });

  if (focus.mode) {
    const any = modeTargets(state, focus.mode).length > 0;
    const { type } = focus.mode;
    const title = { link: 'New corridor', relocate: 'Move building', stamp: 'Place blueprint' }[type];
    const hints = {
      link: `Costs ${price(CORRIDOR_TIERS[0]!.costPerHex)} per hex of length.`,
      relocate: 'It stops working until it stands again. Longer corridors cost the difference.',
      stamp: 'Tap where the middle should go. Corridors are included, at the basic tier.',
    };
    return panel(title, [any ? 'Tap a highlighted hex.' : 'There is no place for it right now.', hints[type]]);
  }
  if (focus.jobs) return panel('Jobs', describeJobs(state, actions));

  const { hex } = focus;
  const known = hex && survey(state.map, hex);
  if (!hex || !known || known.kind === 'outside') return { view: null, intents: actions.intents };

  const jobs = openJobs(state).filter((j) => 'hex' in j && equals(j.hex, hex));
  const cancel = () => {
    for (const job of jobs) {
      actions.command(`Cancel: ${jobLabel(state, job)}`, { type: 'cancel', job: job.id }, 'Full refund');
    }
  };
  const scout = () => actions.order('Send bot here', { type: 'scout', hex });
  const at = `(${hex.q},${hex.r})`;

  if (known.kind === 'fog') {
    cancel();
    scout();
    return panel(`Unexplored ${at}`, ['Send the bot to see what is here.']);
  }
  // Says nothing else on purpose: neither the deposit, nor what would read it (D16).
  if (known.kind === 'unreadable') {
    cancel();
    actions.order('Study the signal', { type: 'signal', hex });
    scout();
    return panel(`${UNREADABLE_SIGNAL} ${at}`, []);
  }
  const ground = [known.terrain, known.deposit].flatMap((d) => (d ? [d.label] : [])).join(', ');
  const where = `${ground} ${at}`;
  if (isClaimed(state.map, hex)) {
    const building = buildingAt(state, hex);
    const lines = structuresAt(state, hex).flatMap((s) => describeStructure(state, s, actions));
    cancel();
    const planned = plannedAt(state, hex);
    if (planned) {
      const mode = { type: 'link', from: planned.id } as const;
      actions.add('Link to…', { type: 'mode', mode }, true, 'From the planned building');
    }
    for (const { id, label } of STRUCTURES) {
      if (hasRoomFor(state, hex, id)) actions.order(label, { type: 'build', kind: id, hex });
    }
    const blueprint = captureBlueprint(state, hex, BLUEPRINT_RADIUS);
    if (blueprint.structures.length > 0) {
      const size = `${count(blueprint.structures.length, 'building')}, ${count(blueprint.links.length, 'corridor')}`;
      actions.add('Copy this block', { type: 'mode', mode: { type: 'stamp', blueprint } }, true, size);
    }
    if (!building) scout();
    return panel(building ? structureDef(building.kind).label : where, lines.length ? lines : ['Your land']);
  }
  // Land that is about to be claimed can already be planned on.
  if (jobs.some((j) => j.type === 'claim')) {
    cancel();
    for (const { id, label } of STRUCTURES) {
      if (hasRoomFor(state, hex, id)) actions.order(label, { type: 'build', kind: id, hex });
    }
    return panel(where, ['Will be claimed']);
  }
  actions.order('Claim', { type: 'claim', hex });
  cancel();
  scout();
  return panel(where, ['Unclaimed land. The further from your start, the more it takes to claim.']);
}
