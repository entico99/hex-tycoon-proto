import {
  applyCommand, buildingAt, CLAIM_MS, claimCost, clearances, CORRIDOR_TIERS,
  corridorCost, entries, equals, funds, hasRoomFor, isClaimed, resourceDef, RESOURCES,
  STRUCTURES, structureById, structureCost, structureDef, structuresAt, survey, UNIT,
  UNREADABLE_SIGNAL,
  type Amounts, type Axial, type Command, type Corridor, type CorridorStatus, type SimState,
  type Structure, type StructureStatus, type Task,
} from '@hex/sim';
import type { PanelAction, PanelView, StockItem } from '@hex/ui';

/** What the player is looking at. `linkFrom` is set while choosing where a corridor goes. */
export interface Focus {
  readonly hex: Axial | null;
  readonly linkFrom: number | null;
}

export const NO_FOCUS: Focus = { hex: null, linkFrom: null };

/** What a panel button does: a sim command, or a change of focus. */
export type Intent = Command | { readonly type: 'start-link'; readonly from: number };

export interface Panel {
  readonly view: PanelView | null;
  readonly intents: ReadonlyMap<string, Intent>;
}

const STRUCTURE_STATUS: Readonly<Record<StructureStatus, string>> = {
  idle: 'Idle',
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

const clock = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

const price = (units: Amounts): string =>
  entries(units).map(([id, n]) => `${n} ${resourceDef(id).label}`).join(', ') || 'Free';

export const stockItems = (state: SimState): StockItem[] => {
  const held = funds(state);
  return RESOURCES.flatMap(({ id, label }) =>
    held[id] === undefined ? [] : [{ label, value: String(Math.floor(held[id] / UNIT)) }],
  );
};

/** Structures that a corridor from `from` could reach right now. */
export const linkTargets = (state: SimState, from: number): Axial[] =>
  state.structures
    .filter((s) => applyCommand(state, { type: 'link', from, to: s.id }).ok)
    .map((s) => s.hex);

/** Collects buttons. Whether one is enabled always comes from the sim, through a dry run. */
class Actions {
  readonly list: PanelAction[] = [];
  readonly intents = new Map<string, Intent>();

  constructor(private readonly state: SimState) {}

  command(label: string, command: Command, detail?: string) {
    const result = applyCommand(this.state, command);
    const shown = result.ok ? detail : result.reason;
    this.add(label, command, result.ok, shown);
  }

  add(label: string, intent: Intent, enabled = true, detail?: string) {
    const id = JSON.stringify(intent);
    this.intents.set(id, intent);
    this.list.push({ id, label, enabled, ...(detail === undefined ? {} : { detail }) });
  }
}

const taskLabel = (task: Task): string =>
  task.type === 'build' ? `Build ${structureDef(task.kind!).label}`
  : task.type === 'claim' ? 'Claim this hex'
  : 'Move here';

const structureName = (state: SimState, id: number): string => {
  const { kind, hex } = structureById(state, id)!;
  return `${structureDef(kind).label} (${hex.q},${hex.r})`;
};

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
    actions.add('Link to…', { type: 'start-link', from: id }, true, 'New corridor from here');
  }
  const describeCorridor = (corridor: Corridor, other: string) => {
    const tier = CORRIDOR_TIERS[corridor.tier]!;
    lines.push(
      `${other}: ${tier.label} ${rate(corridor.flow)} / ${rate(tier.capacity)} per s, ` +
        CORRIDOR_STATUS[corridor.status],
    );
  };
  for (const corridor of state.corridors.filter((c) => c.from === id)) {
    const to = structureById(state, corridor.to)!;
    const name = structureName(state, corridor.to);
    describeCorridor(corridor, `→ ${name}`);
    const next = CORRIDOR_TIERS[corridor.tier + 1];
    if (next) {
      actions.command(
        `${next.label} → ${name}`,
        { type: 'upgrade', corridor: corridor.id },
        `Upgrade: ${price(corridorCost(structure.hex, to.hex, corridor.tier + 1))}`,
      );
    }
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
  actions.command(`Remove ${def.label}`, { type: 'remove', structure: id }, 'Full refund');
  return lines;
}

/** Turns the state and the player's focus into panel text and buttons. */
export function describePanel(state: SimState, focus: Focus): Panel {
  const actions = new Actions(state);
  const panel = (title: string, lines: string[]): Panel => ({
    view: { title, lines, actions: actions.list },
    intents: actions.intents,
  });

  if (focus.linkFrom !== null) {
    const any = linkTargets(state, focus.linkFrom).length > 0;
    return panel('New corridor', [
      any ? 'Tap a highlighted structure to link it.' : 'Nothing can be linked from here right now.',
      `Costs ${price(CORRIDOR_TIERS[0]!.costPerHex)} per hex of length.`,
    ]);
  }

  const { hex } = focus;
  const known = hex && survey(state.map, hex);
  if (!hex || !known || known.kind === 'outside') return { view: null, intents: actions.intents };

  const tasks = state.bot.tasks.filter((t) => equals(t.hex, hex));
  const cancel = () => {
    for (const task of tasks) {
      actions.command(`Cancel: ${taskLabel(task)}`, { type: 'cancel', task: task.id }, 'Full refund');
    }
  };
  const move = () => actions.command('Send bot here', { type: 'move', hex });
  const at = `(${hex.q},${hex.r})`;

  if (known.kind === 'fog') {
    cancel();
    move();
    return panel(`Unexplored ${at}`, ['Send the bot to see what is here.']);
  }
  // Says nothing else on purpose: neither the deposit, nor what would read it (D16).
  if (known.kind === 'unreadable') {
    cancel();
    move();
    return panel(`${UNREADABLE_SIGNAL} ${at}`, []);
  }
  const ground = [known.terrain, known.deposit].flatMap((d) => (d ? [d.label] : [])).join(', ');
  const where = `${ground} ${at}`;
  if (isClaimed(state.map, hex)) {
    const building = buildingAt(state, hex);
    const lines = structuresAt(state, hex).flatMap((s) => describeStructure(state, s, actions));
    cancel();
    for (const { id, label } of STRUCTURES) {
      if (!hasRoomFor(state, hex, id)) continue;
      actions.command(label, { type: 'build', kind: id, hex }, `Build: ${price(structureCost(state.map, id, hex))}`);
    }
    if (!building) move();
    return panel(building ? structureDef(building.kind).label : where, lines.length ? lines : ['Your land']);
  }
  if (tasks.some((t) => t.type === 'claim')) {
    cancel();
    return panel(where, ["In the bot's queue: Claim this hex"]);
  }
  actions.command(
    'Claim', { type: 'claim', hex }, `${price(claimCost(state.map, hex))}, ${CLAIM_MS / 1000} s of work`,
  );
  cancel();
  move();
  return panel(where, ['Unclaimed land. The further from your start, the more it takes to claim.']);
}
