import { expect } from 'vitest';
import {
  applyCommand, chunkOf, claimHex, createInitialState, depositDef, DEPOSITS, localIndex, distance, FIXED_STEP_MS, neighbors, newStructure, NO_DEPOSIT, ORIGIN, reveal, sideToward, startOn,
  tick, UNIT,
} from '../src/index.ts';
import { SMALL_REGIONS } from './fixtures/small-regions.ts';
import type { Amounts, Axial, ChannelId, Command, DepositId, GameMap, ResourceId, SimState, StructureKind, TechId } from '../src/index.ts';

export const SEED = 7;

/**
 * A recorded region of 24 by 24 hexes with 15 claimed, as all were before D68. Tests of everything but the
 * making of regions play here, so that a change of how regions are made does not move the ground under them.
 */
export function small(seed: number): SimState {
  const chunks = SMALL_REGIONS[seed]!.map(([terrain, deposits, seen, claimed], i) => ({
    cq: (i % 3) - 1, cr: Math.floor(i / 3) - 1, terrain: terrain!, deposits: deposits!, seen: seen!, claimed: claimed!,
  }));
  return startOn({ chunkSize: 8, chunks }, []);
}

/** Many regions as they are made now, smaller ones to be quick and a few of the full size, each with its name. */
export function* regions(count: number): Generator<readonly [name: string, start: SimState, seed: number]> {
  for (let seed = 0; seed < count; seed++) yield [`region ${seed} with side 20`, createInitialState(seed, { chunkSize: 8, side: 20 }), seed];
  for (let seed = 0; seed < 8; seed++) yield [`region ${seed}`, createInitialState(seed), seed];
}

const codeOf = (id: DepositId): string => depositDef(id).code;
const SOURCE_CODES = DEPOSITS.filter((d) => 'source' in d).map((d) => d.code).join('');

/** The same region without any source of power, for tests that are not about them (D58). */
export const plain = (state: SimState): SimState => ({
  ...state,
  map: { ...state.map, chunks: state.map.chunks.map((c) => ({ ...c, deposits: c.deposits.replace(new RegExp(`[${SOURCE_CODES}]`, 'g'), NO_DEPOSIT) })) },
});

/** Puts a source under a hex. */
export function withSource(state: SimState, hex: Axial, id: DepositId): SimState {
  const { cq, cr } = chunkOf(hex, state.map.chunkSize);
  const i = localIndex(hex, state.map.chunkSize);
  const put = (text: string) => text.slice(0, i) + codeOf(id) + text.slice(i + 1);
  return { ...state, map: { ...state.map, chunks: state.map.chunks.map((c) => (c.cq === cq && c.cr === cr ? { ...c, deposits: put(c.deposits) } : c)) } };
}

/** Seams under these hexes, and what it takes to build a Crystal Focus there. */
export const seamed = (state: SimState, ...hexes: Axial[]): SimState =>
  hexes.reduce((s, hex) => withSource(s, hex, 'seam'), researched(state, 'crystal-harness'));

/** A new region after its first steps: a yard with 60 Scrap stands. Until D45 every game began like this. */
export function opened(seed: number): SimState {
  const start = banked(plain(small(seed)), 0);
  return { ...start, nextId: 2, structures: [newStructure(1, 'yard', { q: 0, r: -1 }, { scrap: 60 })] };
}

export function run(state: SimState, ticks: number, seed: number = SEED): SimState {
  for (let i = 0; i < ticks; i++) state = tick(state, FIXED_STEP_MS, seed);
  return state;
}

/** Runs commands that must succeed. */
export function play(state: SimState, ...commands: Command[]): SimState {
  for (const command of commands) {
    const result = applyCommand(state, command);
    if (!result.ok) expect.unreachable(`${command.type} was refused: ${result.reason}`);
    state = result.state;
  }
  return state;
}

export function reasonFor(state: SimState, command: Command): string {
  const result = applyCommand(state, command);
  if (result.ok) expect.unreachable(`${command.type} should have been refused`);
  return result.reason;
}

/**
 * Exactly these structures, ids 1 and up, holding the given whole units. Seen up to 3 hexes out,
 * and with enough EU in the bank to claim a few hexes.
 */
export function base(...list: [StructureKind, Axial, Amounts?][]): SimState {
  const start = plain(small(SEED));
  return {
    ...start,
    expansion: { claims: 0, bankedEu: 1000 * UNIT },
    map: reveal(start.map, ORIGIN, 3, []),
    nextId: list.length + 1,
    structures: list.map(([kind, hex, units], i) => ({
      ...newStructure(i + 1, kind, hex, units),
      facing: kind === 'smelter' ? inFrom(0) : kind === 'extractor' ? towardFirst(hex, list.map((x) => x[1])) : 0,
    })),
  };
}

/** How a Grinder stands that takes in on this side and the two after it, and gives out on the others (D62). */
export const inFrom = (side: number): number => (side + 5) % 6;
/** How a Salvage Extractor stands that gives out on this side (D62). */
export const outTo = (side: number): number => (side + 1) % 6;
/** How a Waste Processor or a Recycler stands that takes in on this side, a Recycler also across from it (D67). */
export const takesAt = (side: number): number => (side + 4) % 6;

/** An Extractor in `base` gives out toward the first building in the list that stands beside it. */
function towardFirst(hex: Axial, others: readonly Axial[]): number {
  const next = others.find((o) => distance(o, hex) === 1);
  return next ? outTo(sideToward(hex, next)) : 0;
}

/** Turns an Extractor toward a hex without asking. */
export const aimed = (state: SimState, id: number, to: Axial): SimState => ({
  ...state, structures: state.structures.map((s) => (s.id === id ? { ...s, facing: outTo(sideToward(s.hex, to)) } : s)),
});

/**
 * Power for everything around the start, for tests that are not about power. Its Crystal Focus stands
 * between the hexes, so it takes the place of nothing. For a save it needs a real hex.
 */
export const lit = (state: SimState, hex?: Axial): SimState => ({
  ...state,
  nextId: hex ? 901 : state.nextId,
  structures: [...state.structures, newStructure(900, 'focus', hex ?? { q: 0.2, r: 0.2 })],
});

export const litBase = (...list: Parameters<typeof base>): SimState => lit(base(...list));

export const banked = (state: SimState, eu: number): SimState => ({
  ...state, expansion: { ...state.expansion, bankedEu: eu * UNIT },
});

/** The same region with every hex claimed, so that bots may go anywhere. */
export const ownAll = (state: SimState): SimState => ({
  ...state,
  map: { ...state.map, chunks: state.map.chunks.map((c) => ({ ...c, claimed: '1'.repeat(64) })) },
});

/** The same game after the Power Network was discovered. */
export const networked = (state: SimState): SimState => ({ ...state, techs: ['power-network', ...state.techs] });

/** The same game after these technologies were researched, with nothing paid. */
export const researched = (state: SimState, ...techs: TechId[]): SimState => ({ ...state, techs: [...state.techs, ...techs] });

/** Turns a building without asking. */
export const facing = (s: SimState, id: number, to: number): SimState => ({ ...s, structures: s.structures.map((x) => (x.id === id ? { ...x, facing: to } : x)) });

/** Turns a Grinder without asking, so that it takes in on this side and the two after it. */
export const turned = (state: SimState, id: number, side: number): SimState => ({
  ...state, structures: state.structures.map((s) => (s.id === id ? { ...s, facing: inFrom(side) } : s)),
});

export const units = (state: SimState, id: number, resource: ResourceId): number =>
  (state.structures.find((s) => s.id === id)?.stock[resource] ?? 0) / UNIT;

/** Orders a line of pieces from a building to the building or piece at `end`, or an open one. */
export const via = (from: number, hexes: readonly Axial[], end: Axial | null, channel: ChannelId = 'solids'): Command =>
  ({ type: 'line', from, hexes, end, channel });

/** Links without any check, so that logistics tests can start from any state. */
export function link(state: SimState, from: number, to: number, tier = 0): SimState {
  const [a, b] = [from, to].map((id) => state.structures.find((s) => s.id === id)!);
  const isAimed = a!.kind === 'extractor' && distance(a!.hex, b!.hex) === 1;
  return {
    ...(isAimed ? aimed(state, from, b!.hex) : state),
    nextId: state.nextId + 1,
    corridors: [
      ...state.corridors,
      { id: state.nextId, from, to, channel: 'solids', pieces: [], tier, flow: 0, moved: {}, status: 'idle' },
    ],
  };
}

/** Runs until every job that can start is done. */
export function settle(state: SimState, seed: number = SEED): SimState {
  for (let i = 0; i < 5000; i++) {
    const next = tick(state, FIXED_STEP_MS, seed);
    if (state.bots.every((b) => !b.job && !b.next) && next.bots.every((b) => !b.job && !b.next)) {
      return next;
    }
    state = next;
  }
  return expect.unreachable('the bots never came to rest');
}

/** The opening on an island: rings of terrain around the start by distance, and ash beyond. */
export function island(rings: Readonly<Record<number, string>>): SimState {
  const s = base(['yard', { q: 0, r: -1 }, { scrap: 200, metal: 20 }]);
  let map: GameMap = {
    ...s.map,
    chunks: s.map.chunks.map((c) => ({
      ...c, deposits: NO_DEPOSIT.repeat(64), seen: '0'.repeat(64), claimed: '0'.repeat(64),
      terrain: Array.from({ length: 64 }, (_, i) =>
        rings[distance(ORIGIN, { q: c.cq * 8 + (i % 8), r: c.cr * 8 + Math.floor(i / 8) })] ?? 'a').join(''),
    })),
  };
  for (const hex of [ORIGIN, ...neighbors(ORIGIN)]) map = claimHex(map, hex, []);
  return banked({ ...s, map: reveal(map, ORIGIN, 2, []) }, 5000);
}
