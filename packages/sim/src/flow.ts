import { takes } from './accepts.ts';
import { CORRIDOR_TIERS, sharedResources } from './corridors.ts';
import { reserveOf } from './eu.ts';
import { UNIT, type ResourceId } from './resources.ts';
import { roomFor } from './stacks.ts';
import type { Corridor, CorridorStatus, Structure } from './state.ts';
import { structureDef } from './structures.ts';

/**
 * Shares `total` equally. What one limit cannot take overflows to the others (D6).
 * Whole numbers only; a remainder goes one by one from the front.
 */
export function evenSplit(total: number, limits: readonly number[]): number[] {
  const shares = limits.map(() => 0);
  let left = total;
  let open = limits.map((_, i) => i).filter((i) => limits[i]! > 0);
  while (left > 0 && open.length > 0) {
    const share = Math.floor(left / open.length);
    let extra = left - share * open.length;
    for (const i of open) {
      const want = share + (extra > 0 ? 1 : 0);
      if (extra > 0) extra--;
      const given = Math.min(want, limits[i]! - shares[i]!);
      shares[i] = shares[i]! + given;
      left -= given;
    }
    open = open.filter((i) => shares[i]! < limits[i]!);
  }
  return shares;
}

/** One resource that one corridor could move this tick. */
interface Lane {
  readonly corridor: number;
  readonly source: string;
  readonly target: string;
  readonly to: number;
  readonly resource: ResourceId;
  /** Micro-units it has to leave at the source: a yard never feeds its reserve to a depot. */
  readonly reserve: number;
  readonly refused: boolean;
}

const groupBy = (lanes: readonly Lane[], key: 'source' | 'target') => {
  const groups = new Map<string, Lane[]>();
  for (const lane of lanes) {
    const group = groups.get(lane[key]);
    if (group) group.push(lane);
    else groups.set(lane[key], [lane]);
  }
  return groups;
};

/**
 * A yard with no good of its own settles on the first one that a corridor can bring: from the
 * oldest corridor, and in RESOURCES order if that one has several (D23).
 */
function settleStores(
  structures: readonly Structure[],
  corridors: readonly Corridor[],
  packed: ReadonlySet<number>,
): readonly Structure[] {
  const isOpen = (s: Structure) =>
    s.stores === null && structureDef(s.kind).singleItem === true && !packed.has(s.id);
  if (!structures.some(isOpen)) return structures;
  const byId = new Map(structures.map((s) => [s.id, s]));
  return structures.map((s) => {
    if (!isOpen(s)) return s;
    for (const c of corridors) {
      if (c.to !== s.id) continue;
      const source = byId.get(c.from)!;
      const first = sharedResources(source.kind, s.kind, c.channel).find((r) => source.stock[r]! > 0);
      if (first) return { ...s, stores: first };
    }
    return s;
  });
}

/** The Junctions that lead to a depot, also through other Junctions. Storage keeps its reserve from them too (D63). */
function euRelays(structures: readonly Structure[], corridors: readonly Corridor[]): ReadonlySet<number> {
  const relays = new Set(structures.filter((s) => structureDef(s.kind).relay).map((s) => s.id));
  const found = new Set<number>();
  if (relays.size === 0) return found;
  const next = structures.filter((s) => structureDef(s.kind).convertsToEu).map((s) => s.id);
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    for (const { from, to } of corridors) {
      if (to !== id || !relays.has(from) || found.has(from)) continue;
      found.add(from);
      next.push(from);
    }
  }
  return found;
}

/**
 * Moves cargo along every corridor at once. All corridors see the stock from before the move,
 * so nothing crosses two corridors in one tick and the order of corridors gives no advantage. The
 * one exception: if several goods want the last free slot of a hub, the oldest corridor gets it.
 * Splits are even at the source, merges are even at the target.
 */
export function runCorridors(
  structures: readonly Structure[],
  corridors: readonly Corridor[],
  dt: number,
  /** Structures about to be moved. They take no deliveries. */
  packed: ReadonlySet<number> = new Set(),
): { structures: readonly Structure[]; corridors: readonly Corridor[] } {
  if (corridors.length === 0) return { structures, corridors };
  structures = settleStores(structures, corridors, packed);

  const byId = new Map(structures.map((s) => [s.id, s]));
  const key = (id: number, resource: ResourceId) => `${id}:${resource}`;
  const available = new Map<string, number>();
  /** What was there before the move and what arrived since. What leaves makes no room this tick. */
  const filled = new Map(
    structures.map((s): [number, Partial<Record<ResourceId, number>>] => [s.id, { ...s.stock }]),
  );
  const roomAt = ({ to, resource }: Lane) =>
    packed.has(to) ? 0 : roomFor(byId.get(to)!.kind, filled.get(to)!, resource);
  for (const s of structures) {
    for (const slot of structureDef(s.kind).slots) {
      available.set(key(s.id, slot.resource), s.stock[slot.resource]!);
    }
  }
  const capacity = corridors.map((c) => CORRIDOR_TIERS[c.tier]!.capacity * dt);
  const spare = [...capacity];
  const paysOut = euRelays(structures, corridors);
  const lanes: Lane[] = corridors.flatMap((c, corridor) =>
    sharedResources(byId.get(c.from)!.kind, byId.get(c.to)!.kind, c.channel).map((resource) => {
      const [from, to] = [byId.get(c.from)!, byId.get(c.to)!];
      const guarded = structureDef(from.kind).bank && (structureDef(to.kind).convertsToEu || paysOut.has(to.id));
      return {
        corridor, source: key(c.from, resource), target: key(c.to, resource), to: c.to, resource,
        reserve: guarded ? reserveOf(resource) * UNIT : 0,
        refused: !takes(to, resource),
      };
    }),
  );
  const offered = (l: Lane) => Math.max(0, available.get(l.source)! - l.reserve);
  /** What each corridor moves, by resource. */
  const cargo = corridors.map((): Partial<Record<ResourceId, number>> => ({}));
  const change = new Map<string, number>();
  const bump = (k: string, by: number) => change.set(k, (change.get(k) ?? 0) + by);

  // Each round offers what is left. A refusal means a corridor or a target is now full,
  // so the lanes run out and the loop ends.
  for (;;) {
    const open = lanes.filter(
      (l) => !l.refused && spare[l.corridor]! > 0 && offered(l) > 0 && roomAt(l) > 0,
    );
    if (open.length === 0) break;

    // Resources that share a corridor share its spare capacity.
    const perCorridor = new Map<number, Lane[]>();
    for (const lane of open) {
      perCorridor.set(lane.corridor, [...(perCorridor.get(lane.corridor) ?? []), lane]);
    }
    const allowance = new Map<Lane, number>();
    for (const [corridor, group] of perCorridor) {
      const shares = evenSplit(spare[corridor]!, group.map(offered));
      group.forEach((lane, i) => allowance.set(lane, shares[i]!));
    }
    const offers = new Map<Lane, number>();
    for (const [source, group] of groupBy(open, 'source')) {
      const limits = group.map((l) => Math.min(allowance.get(l)!, roomAt(l)));
      const shares = evenSplit(available.get(source)!, limits);
      group.forEach((lane, i) => offers.set(lane, shares[i]!));
      // Several depots together may not take the reserve either.
      const guarded = group.filter((l) => l.reserve > 0);
      if (guarded.length === 0) continue;
      const allowed = evenSplit(offered(guarded[0]!), guarded.map((l) => offers.get(l)!));
      guarded.forEach((lane, i) => offers.set(lane, allowed[i]!));
    }
    let moved = 0;
    for (const [target, group] of groupBy(open, 'target')) {
      // Asked again here, because another good may have taken a slot of a hub in this round.
      const grants = evenSplit(roomAt(group[0]!), group.map((l) => offers.get(l)!));
      group.forEach((lane, i) => {
        const amount = grants[i]!;
        moved += amount;
        spare[lane.corridor]! -= amount;
        const own = cargo[lane.corridor]!;
        if (amount > 0) own[lane.resource] = (own[lane.resource] ?? 0) + amount;
        available.set(lane.source, available.get(lane.source)! - amount);
        const stock = filled.get(lane.to)!;
        stock[lane.resource] = stock[lane.resource]! + amount;
        bump(lane.source, -amount);
        bump(target, amount);
      });
    }
    if (moved === 0) break;
  }

  const movedStructures = structures.map((s) => {
    const stock = { ...s.stock };
    for (const { resource } of structureDef(s.kind).slots) {
      stock[resource] = stock[resource]! + (change.get(key(s.id, resource)) ?? 0);
    }
    return { ...s, stock };
  });
  const movedCorridors = corridors.map((c, i): Corridor => {
    const own = lanes.filter((l) => l.corridor === i);
    const waiting = own.filter((l) => offered(l) > 0);
    const moved = capacity[i]! - spare[i]!;
    let status: CorridorStatus = moved > 0 ? 'flowing' : 'idle';
    if (waiting.length > 0) {
      if (spare[i] === 0) status = 'limited';
      else if (!waiting.every((l) => l.refused)) status = 'blocked';
      else if (moved === 0) status = 'filtered';
    }
    // Never 0 while something moves, however little: whatever shows that goods move goes by this (D62).
    return { ...c, flow: moved > 0 ? Math.max(1, Math.floor(moved / dt)) : 0, moved: cargo[i]!, status };
  });
  return { structures: movedStructures, corridors: movedCorridors };
}
