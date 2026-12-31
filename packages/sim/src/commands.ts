import { blockedByGoods, storesOneGood } from './accepts.ts';
import type { Blueprint } from './blueprint.ts';
import { autoConnect, reconnect } from './connect.ts';
import { credit, isBank } from './economy.ts';
import type { ChannelId } from './channels.ts';
import { add, distance, equals, type Axial } from './hex.ts';
import {
  blockedByReserve, blockedByWaste, cancelJob, cargoBetween, checkLine, checkSides, corridorName, cutByTurn, isCovered, joinUp, linesOf, mendSources, moveToFront, openJobs, orderedJobs, payForJob,
  priceReason, pruneJobs, quoteJob, siteById, sumQuotes, turnTo, UNPAID, walkTo, type Quote,
} from './jobs.ts';
import { bendReason, hasBothEnds, hexAfter, oppositeSide, pieceAt, sideToward } from './lines.ts';
import { addJob, checkAll, type JobOrder } from './orders.ts';
import { canRotate, isStorage } from './ports.ts';
import { sumAmounts, type ResourceId } from './resources.ts';
import { canResearch } from './research.ts';
import { pickupMode } from './sourcing.ts';
import type { SimState, Structure } from './state.ts';
import { structureDef, type PickupMode, type PortWay, type StructureKind } from './structures.ts';
import { techDef, type TechId } from './techs.ts';
import { structureById } from './world.ts';

/** Everything a player can do. Commands run between ticks. */
export type Command =
  | JobOrder
  /** Sends the robot to a hex, before anything else and never as part of a plan (D65). */
  | { readonly type: 'walk'; readonly hex: Axial }
  /** Orders a whole layout around a hex, or nothing if any part does not fit. */
  | {
      readonly type: 'stamp';
      readonly blueprint: Blueprint;
      readonly hex: Axial;
      readonly staged?: boolean;
    }
  /** Orders a building, and with `connect` corridors to the neighbours it fits, all or nothing (D36). */
  | {
      readonly type: 'place';
      readonly kind: StructureKind;
      readonly hex: Axial;
      readonly facing: number;
      readonly connect: boolean;
      readonly staged?: boolean;
    }
  /**
   * Orders a line of pieces, all or nothing (D42). It starts at a building, or goes on from a piece
   * that lies there. The last piece gives to `end`, or straight on without one.
   */
  | {
      readonly type: 'line';
      readonly from: number;
      readonly hexes: readonly Axial[];
      readonly end: Axial | null;
      readonly channel: ChannelId;
      readonly staged?: boolean;
    }
  /** Turns a piece, or changes its shape or cargo, at once and for free (D42). */
  | {
      readonly type: 'reshape';
      readonly piece: number;
      readonly in: number;
      readonly out: number;
      readonly channel: ChannelId;
    }
  /** Takes pieces away, at once (D42). */
  | { readonly type: 'lift'; readonly pieces: readonly number[] }
  /** Turns a building, at once and for free. Corridors that do not fit then are dropped, and neighbours that do are linked (D61). */
  | {
      readonly type: 'rotate';
      readonly structure: number;
      readonly facing: number;
      /** The player agreed that laid corridors come apart. Without it they stop the turn (Q2-B, D62). */
      readonly cut?: boolean;
    }
  /** Forces a side of storage to IN or OUT, or gives it back to Auto with null (D35). */
  | { readonly type: 'side'; readonly structure: number; readonly side: number; readonly way: PortWay | null }
  /** Picks what the Studios work on, or stops them with null. What was used up so far stays counted (D54). */
  | { readonly type: 'research'; readonly tech: TechId | null }
  /** Pays for and starts what is staged, as far as storage and the bank go. The rest stays staged. */
  | { readonly type: 'release' }
  /** Drops everything that is staged. */
  | { readonly type: 'discard' }
  | { readonly type: 'cancel' | 'prioritize'; readonly job: number }
  /** Stops a flow. It takes the pieces of the corridor away, if it has any. */
  | { readonly type: 'unlink'; readonly corridor: number }
  | { readonly type: 'remove'; readonly structure: number }
  /** Lets a depot take a good, or not. At once, without a bot. */
  | {
      readonly type: 'filter';
      readonly structure: number;
      readonly resource: ResourceId;
      readonly allow: boolean;
    }
  /** Sets the one good a yard stores, or null for the first that arrives. It must hold no other. */
  | { readonly type: 'assign'; readonly structure: number; readonly resource: ResourceId | null }
  /** Lets robots fetch goods for construction from a type of building, or not (D45). At once, without a bot. */
  | { readonly type: 'pickup'; readonly kind: StructureKind; readonly mode: PickupMode }
  /** The player has seen that a corridor was cut here. */
  | { readonly type: 'dismiss'; readonly structure: number };

/** On refusal the state is unchanged and `reason` can be shown to the player. */
export type CommandResult =
  | { readonly ok: true; readonly state: SimState }
  /** `short` is set if only the price stands in the way. */
  | { readonly ok: false; readonly reason: string; readonly short?: true };

const ok = (state: SimState): CommandResult => ({ ok: true, state });
const refuse = (reason: string): CommandResult => ({ ok: false, reason });

const change = (state: SimState, structure: Structure, by: Partial<Structure>): SimState => ({
  ...state, structures: state.structures.map((s) => (s === structure ? { ...s, ...by } : s)),
});

/** Orders jobs all together or not at all: one check of the whole price, then it is paid (D18). */
function orderAll(state: SimState, requests: readonly (() => JobOrder)[]): CommandResult {
  const bill: Quote[] = [];
  for (const request of requests) {
    const added = addJob(state, request());
    if (typeof added === 'string') return refuse(added);
    ({ state } = added);
    if (added.job.staged) continue;
    // Paid one by one, so that no two jobs count on the same goods.
    const quote = quoteJob(state, added.job);
    bill.push(quote);
    state = payForJob(state, added.job, quote);
  }
  if (bill.length === 0) return ok(state);
  const total = sumQuotes(bill);
  if (!isCovered(total)) return { ok: false, reason: priceReason(total), short: true };
  // What was planned in the same place gives way, and so does unloading goods that an order now uses (D50).
  return ok(state.jobs.some((j) => j.staged || j.type === 'unload') ? pruneJobs(state) : state);
}

const order = (state: SimState, request: JobOrder): CommandResult => orderAll(state, [() => request]);

type Handlers = {
  readonly [T in Command['type']]: (
    state: SimState,
    command: Extract<Command, { type: T }>,
  ) => CommandResult;
};

const HANDLERS: Handlers = {
  scout: order,
  signal: order,
  gather: order,
  grind: order,
  load: order,
  unload: order,
  claim: order,
  build: order,
  relocate: order,
  link: order,
  lay: order,
  upgrade: order,
  retool: order,

  walk(state, { hex }) {
    const reason = checkAll(state, { ...UNPAID, id: state.nextId, type: 'walk', staged: false, hex }, []);
    return reason ? refuse(reason) : ok(walkTo(state, hex));
  },

  stamp(state, { blueprint, hex, staged = false }) {
    if (blueprint.structures.length + blueprint.pieces.length === 0) return refuse('The blueprint is empty');
    const ids: number[] = [];
    return orderAll(state, [
      ...blueprint.structures.map((s, i) => (): JobOrder => {
        ids.push(state.nextId + i);
        return { type: 'build', kind: s.kind, hex: add(hex, s.hex), facing: s.facing ?? 0, staged };
      }),
      ...blueprint.pieces.map((p) => (): JobOrder => ({ type: 'lay', ...p, hex: add(hex, p.hex), staged })),
      ...blueprint.links.map((l) => (): JobOrder => ({
        type: 'link', ...l, from: ids[l.from]!, to: ids[l.to]!, staged,
      })),
    ]);
  },

  place(state, { kind, hex, facing, connect, staged = false }) {
    const build = { type: 'build', kind, hex, facing, staged } as const;
    const { links } = connect ? autoConnect(state, build) : { links: [] };
    return orderAll(state, [build, ...links.map(({ order }) => order)].map((o) => () => o));
  },

  line(state, { from, hexes, end, channel, staged = false }) {
    const others = staged ? openJobs(state) : orderedJobs(state);
    const piece = state.pieces.find((p) => p.id === from);
    const start = piece?.hex ?? siteById(state, from, others)?.hex;
    if (!start) return refuse('That start is gone');
    const way = [start, ...hexes, ...(end ? [end] : [])];
    if (way.length < 2) return refuse('Pick a hex for it');
    // Nothing to lay: a piece beside a building joins it by itself, if it is turned towards it.
    if (!piece && hexes.length === 0) return refuse('A corridor lies there. It joins this building once its IN side faces it');
    if (way.some((hex, i) => i > 0 && distance(hex, way[i - 1]!) !== 1)) return refuse('Each piece must touch the one before it');
    if (piece) {
      const out = sideToward(piece.hex, way[1]!);
      if (out === piece.in) return refuse('Goods come in on that side');
      if (piece.channel !== channel) return refuse('One corridor carries one kind of goods');
      if (out !== piece.out) {
        const bent = bendReason({ in: piece.in, out });
        if (bent) return refuse(bent);
        // Turning a piece that lies there takes effect at once, so a plan cannot do it.
        if (staged) return refuse('Turn that piece first');
        state = { ...state, pieces: state.pieces.map((p) => (p === piece ? { ...p, out } : p)) };
      }
    }
    const firstId = state.nextId;
    const result = orderAll(state, hexes.map((hex, i) => () => {
      const takes = sideToward(hex, way[i]!);
      const next = way[i + 2];
      return { type: 'lay', hex, in: takes, out: next ? sideToward(hex, next) : oppositeSide(takes), channel, staged };
    }));
    if (!result.ok) return result;
    const jobs = staged ? openJobs(result.state) : orderedJobs(result.state);
    const line = linesOf(result.state, jobs).find((l) => l.pieces.some((p) => p.id === (hexes.length > 0 ? firstId : from)))!;
    const last = line.pieces.at(-1)!;
    // One that goes on from an open end takes what both ends handle, like one that is laid already.
    const cargo = piece && hasBothEnds(line) ? cargoBetween(result.state, line, jobs) : line.channel;
    const reason = checkLine(result.state, { ...line, channel: cargo }, jobs, end !== null);
    if (reason) return refuse(reason);
    if (!end || line.to !== null || !equals(hexAfter(last), end)) return result;
    return refuse(pieceAt(state, end) ? 'That corridor takes nothing in on that side. Build a Junction on it to join them' : 'Nothing there takes these goods in on that side');
  },

  reshape(state, { piece: id, in: takes, out, channel }) {
    const piece = state.pieces.find((p) => p.id === id);
    if (!piece) return refuse('That piece is gone');
    const isSide = (side: number) => Number.isInteger(side) && side >= 0 && side <= 5;
    if (!isSide(takes) || !isSide(out)) return refuse('There is no such side');
    if (piece.in === takes && piece.out === out && piece.channel === channel) return refuse('It lies that way already');
    // One from before D64 may still change its cargo.
    const bent = piece.in === takes && piece.out === out ? undefined : bendReason({ in: takes, out });
    if (bent) return refuse(bent);
    return ok({ ...state, pieces: state.pieces.map((p) => (p === piece ? { ...p, in: takes, out, channel } : p)) });
  },

  lift(state, { pieces: ids }) {
    const pieces = state.pieces.filter((p) => !ids.includes(p.id));
    return pieces.length === state.pieces.length ? refuse('Those pieces are gone') : ok({ ...state, pieces });
  },

  rotate(state, { structure: id, facing, cut = false }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    if (!canRotate(structure.kind)) return refuse('Turning it makes no difference');
    if (!Number.isInteger(facing) || facing < 0 || facing > 5) return refuse('There is no such rotation');
    if (structure.facing === facing) return refuse('It stands that way already');
    const turned = turnTo(state, id, facing);
    const [line] = cutByTurn(state, turned, id);
    if (line && !cut) return refuse(`It would break ${corridorName(state, line)}. Unlink it first`);
    return orderAll(turned, reconnect(turned, id).links.map(({ order: link }) => () => link));
  },

  side(state, { structure: id, side, way }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    if (!isStorage(structure.kind) || structure.forced[side] === undefined) return refuse('It has no such side to set');
    if (structure.forced[side] === way) return refuse('It is set to that already');
    const forced = structure.forced.map((old, i) => (i === side ? way : old));
    const reason = checkSides(state, id, forced);
    return reason ? refuse(reason) : ok(change(state, structure, { forced }));
  },

  research(state, { tech }) {
    const { active, progress } = state.research;
    if (tech === null) return active ? ok({ ...state, research: { active: null, progress } }) : refuse('Nothing is being researched');
    const { label, components } = techDef(tech);
    if (state.techs.includes(tech)) return refuse(`${label} is known already`);
    if (components === undefined) return refuse(`${label} cannot be researched`);
    if (active === tech) return refuse('It is being researched');
    return canResearch(state) ? ok({ ...state, research: { active: tech, progress } }) : refuse('Build a Research Studio first');
  },

  release(state) {
    const planned = state.jobs.filter((j) => j.staged);
    if (planned.length === 0) return refuse('Nothing is planned');
    let [reason, short]: [string | undefined, boolean] = [undefined, false];
    let started = 0;
    for (const job of planned) {
      const others = orderedJobs(state);
      const blocker = checkAll(state, job, others);
      const quote = blocker === undefined ? quoteJob(state, job, others) : undefined;
      if (!quote || !isCovered(quote)) {
        // The first one says what the plan needs. Later ones may only wait for it.
        reason ??= quote ? priceReason(quote) : blocker;
        short ||= quote !== undefined;
        continue;
      }
      const jobs = [...state.jobs.filter((j) => !j.staged), job, ...state.jobs.filter((j) => j.staged && j.id !== job.id)];
      state = payForJob({ ...state, jobs }, job, quote);
      started++;
    }
    return started > 0 ? ok(state) : { ok: false, reason: reason!, ...(short ? { short: true as const } : {}) };
  },

  discard(state) {
    if (!state.jobs.some((j) => j.staged)) return refuse('Nothing is planned');
    return ok(pruneJobs({ ...state, jobs: state.jobs.filter((j) => !j.staged) }));
  },

  cancel(state, { job: id }) {
    const job = openJobs(state).find((j) => j.id === id);
    return job ? ok(cancelJob(state, job)) : refuse('That job is already done');
  },

  prioritize(state, { job: id }) {
    const job = state.jobs.find((j) => j.id === id);
    if (!job) return refuse('That job is not waiting');
    return ok({ ...state, jobs: moveToFront(state, job) });
  },

  unlink(state, { corridor: id }) {
    const corridor = state.corridors.find((c) => c.id === id);
    if (!corridor) return refuse('That corridor is gone');
    const corridors = state.corridors.filter((c) => c !== corridor);
    const pieces = state.pieces.filter((p) => !corridor.pieces.includes(p.id));
    const { from, to } = corridor;
    // As long as another corridor joins the two, they still belong together.
    const isApart = corridor.pieces.length === 0
      && !corridors.some((c) => [c.from, c.to].includes(from) && [c.from, c.to].includes(to));
    const unlinked = isApart ? [...state.unlinked, [Math.min(from, to), Math.max(from, to)] as const] : state.unlinked;
    return ok(pruneJobs({ ...state, corridors, pieces, unlinked }));
  },

  filter(state, { structure: id, resource, allow }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    const { convertsToEu, slots } = structureDef(structure.kind);
    if (!convertsToEu || !slots.some((s) => s.resource === resource)) {
      return refuse('It has no filter for that');
    }
    const others = structure.refuses.filter((r) => r !== resource);
    return ok(change(state, structure, { refuses: allow ? others : [...others, resource].sort() }));
  },

  assign(state, { structure: id, resource }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    const { slots } = structureDef(structure.kind);
    const fits = resource === null || slots.some((s) => s.accepts && s.resource === resource);
    if (!storesOneGood(structure) || !fits) return refuse('It cannot store that');
    if (structure.stores === resource) return refuse('It does that already');
    const goods = blockedByGoods(structure, resource) ?? blockedByReserve(state, structure, resource);
    return goods ? refuse(goods) : ok(change(state, structure, { stores: resource }));
  },

  pickup(state, { kind, mode }) {
    if (!structureDef(kind).pickup) return refuse('Nothing is ever fetched there');
    if (pickupMode(state, kind) === mode) return refuse('It does that already');
    return ok({ ...state, pickup: { ...state.pickup, [kind]: mode } });
  },

  dismiss(state, { structure: id }) {
    const structure = structureById(state, id);
    if (!structure?.cutOff) return refuse('Nothing was cut here');
    return ok(change(state, structure, { cutOff: false }));
  },

  remove(state, { structure: id }) {
    const structure = structureById(state, id);
    if (!structure) return refuse('That structure is gone');
    const waste = blockedByWaste(state, structure);
    if (waste) return refuse(waste);
    const structures = state.structures.filter((s) => s !== structure);
    // A hub can fill up with waste, so it cannot be the only place for Scrap.
    const isYard = (s: Structure) => isBank(s) && storesOneGood(s);
    if (isYard(structure) && !structures.some(isYard)) return refuse('Keep at least one Storage Yard');
    const corridors = state.corridors.filter((c) => c.from !== id && c.to !== id);
    const refund = sumAmounts(structure.paid, structure.stock);
    return ok(pruneJobs(credit({ ...state, structures, corridors, unlinked: state.unlinked.filter((pair) => !pair.includes(id)) }, refund)));
  },
};

/** Pure, like tick(). Also usable as a dry run, to ask whether a command would be allowed. */
export function applyCommand(state: SimState, command: Command): CommandResult {
  const handler = HANDLERS[command.type] as (s: SimState, c: Command) => CommandResult;
  const result = handler(state, command);
  return result.ok ? ok(mendSources(joinUp(result.state))) : result;
}
