import { expect } from 'vitest';
import {
  applyCommand, createInitialState, FIXED_STEP_MS, newStructure, tick, UNIT,
} from '../src/index.ts';
import type { Amounts, Axial, Command, SimState, StructureKind } from '../src/index.ts';

export const SEED = 7;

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

/** A state with exactly these structures, ids 1 and up, holding the given whole units. */
export function base(...list: [StructureKind, Axial, Amounts?][]): SimState {
  return {
    ...createInitialState(SEED),
    nextId: list.length + 1,
    structures: list.map(([kind, hex, units], i) => newStructure(i + 1, kind, hex, units)),
  };
}

export const units = (state: SimState, id: number, resource: 'scrap' | 'metal' | 'slag'): number =>
  (state.structures.find((s) => s.id === id)?.stock[resource] ?? 0) / UNIT;

/** Links without paying, so that logistics tests can start from any stock. */
export function link(state: SimState, from: number, to: number, tier = 0): SimState {
  return {
    ...state,
    nextId: state.nextId + 1,
    corridors: [
      ...state.corridors,
      { id: state.nextId, from, to, channel: 'solids', tier, paid: {}, flow: 0, status: 'idle' },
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
