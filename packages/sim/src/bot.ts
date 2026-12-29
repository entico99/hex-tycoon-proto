import { distance, equals, neighbors, type Axial } from './hex.ts';
import type { Rng } from './prng.ts';
import type { SimState, Task, TaskType } from './state.ts';
import { structureDef } from './structures.ts';
import { BOT_SIGHT, claimHex, inMap, newStructure, reveal, terrainAt } from './world.ts';

/** What happens when the bot finishes a task. */
const FINISH: Readonly<Record<TaskType, (state: SimState, task: Task) => SimState>> = {
  // Arriving is also a fresh scan, so a hex can be read again after a new technology.
  move: (state, task) => ({
    ...state, map: reveal(state.map, task.hex, BOT_SIGHT, state.techs),
  }),
  claim: (state, task) => ({ ...state, map: claimHex(state.map, task.hex, state.techs) }),
  build: (state, task) => ({
    ...state,
    nextId: state.nextId + 1,
    map: reveal(state.map, task.hex, structureDef(task.kind!).claimRange ?? 0, state.techs),
    structures: [...state.structures, newStructure(state.nextId, task.kind!, task.hex, {}, task.paid)],
  }),
};

/** A neighbour that is closer to the target. When several are, the seeded generator picks. */
function nextStep(state: SimState, from: Axial, to: Axial, rng: Rng): Axial {
  const left = distance(from, to);
  const closer = neighbors(from).filter((n) => distance(n, to) < left && inMap(state.map, n));
  return closer[rng.nextUint32() % closer.length]!;
}

/** Walks to the first task and works on it. Time left over goes to the next step or task. */
export function runBot(state: SimState, dt: number, rng: Rng): SimState {
  let left = dt;
  while (left > 0) {
    const { bot } = state;
    const task = bot.tasks[0];

    // A step that has begun is always finished, even if its task was cancelled.
    if (bot.next) {
      const stepMs = bot.stepMs + left;
      const need = terrainAt(state.map, bot.next)!.stepMs;
      if (stepMs < need) return { ...state, bot: { ...bot, stepMs } };
      left = stepMs - need;
      state = {
        ...state,
        map: reveal(state.map, bot.next, BOT_SIGHT, state.techs),
        bot: { ...bot, hex: bot.next, next: null, stepMs: 0 },
      };
      continue;
    }
    if (!task) return state;
    if (!equals(bot.hex, task.hex)) {
      state = { ...state, bot: { ...bot, next: nextStep(state, bot.hex, task.hex, rng) } };
      continue;
    }
    if (task.workMs > left) {
      const tasks = [{ ...task, workMs: task.workMs - left }, ...bot.tasks.slice(1)];
      return { ...state, bot: { ...bot, tasks } };
    }
    left -= task.workMs;
    state = FINISH[task.type]({ ...state, bot: { ...bot, tasks: bot.tasks.slice(1) } }, task);
  }
  return state;
}
