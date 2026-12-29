import { goalOf, handleLoad, stageOf } from './backpack.ts';
import { JOB_TICK_MS, MAX_WALK_TICKS, toolTicks } from './fleet.ts';
import { distance, equals, neighbors, type Axial } from './hex.ts';
import { finishJob, jobSite, startNextJob } from './jobs.ts';
import type { Rng } from './prng.ts';
import type { Bot, Job, SimState } from './state.ts';
import { inMap, revealAround, terrainAt } from './world.ts';

/** Ticks to step onto a hex with today's tools. */
export const stepTicks = (state: SimState, hex: Axial): number =>
  toolTicks(terrainAt(state.map, hex)!.stepTicks, 100, state.tooling);

/** Ticks for the step a bot is on. */
export const botStepTicks = (state: SimState, { next, maxStepTicks }: Bot): number =>
  next ? Math.min(stepTicks(state, next), maxStepTicks ?? Infinity) : 0;

/** The pace that keeps a trip within its limit, whatever the ground is like. */
function paceFor(state: SimState, from: Axial, job: Job): number | null {
  const most = MAX_WALK_TICKS[job.type];
  const steps = distance(from, jobSite(state, job, []));
  return most === undefined || steps === 0 ? null : Math.max(1, Math.floor(most / steps));
}

/** A neighbour that is closer to the target. When several are, the seeded generator picks. */
function nextStep(state: SimState, from: Axial, to: Axial, rng: Rng): Axial {
  const left = distance(from, to);
  const closer = neighbors(from).filter((n) => distance(n, to) < left && inMap(state.map, n));
  return closer[rng.nextUint32() % closer.length]!;
}

/** Ticks to walk between two hexes. Which of several equal ways a bot takes is only decided on the way. */
function walkTicks(state: SimState, bot: Bot, from: Axial, to: Axial): number {
  let ticks = 0;
  for (let at = from; !equals(at, to); ) {
    const left = distance(at, to);
    at = neighbors(at).find((n) => distance(n, to) < left && inMap(state.map, n))!;
    ticks += botStepTicks(state, { ...bot, next: at });
  }
  return ticks;
}

/** About how many ticks a bot still needs for its job, every trip included. */
export function ticksLeft(state: SimState, bot: Bot): number {
  if (!bot.job) return 0;
  let ticks = bot.next ? botStepTicks(state, bot) - bot.stepTicks : 0;
  let at = bot.next ?? bot.hex;
  let { job } = bot;
  for (; ; job = handleLoad(job)) {
    const goal = goalOf(state, job);
    ticks += walkTicks(state, bot, at, goal);
    at = goal;
    if (stageOf(job) === 'working') return ticks + job.remainingTicks;
  }
}

/** Runs one bot: fetch materials, walk to its job, work on it, take the next one. Left-over ticks carry on. */
function runBot(state: SimState, index: number, dt: number, rng: Rng): SimState {
  const update = (from: SimState, change: Partial<Bot>): SimState => ({
    ...from, bots: from.bots.map((b, i) => (i === index ? { ...b, ...change } : b)),
  });
  const time = state.bots[index]!.spareMs + dt;
  let ticks = Math.floor(time / JOB_TICK_MS);
  state = update(state, { spareMs: time % JOB_TICK_MS });

  while (ticks > 0) {
    const bot = state.bots[index]!;
    // A step that has begun is always finished, even if its job was cancelled.
    if (bot.next) {
      const need = botStepTicks(state, bot);
      const done = bot.stepTicks + ticks;
      if (done < need) return update(state, { stepTicks: done });
      ticks = Math.min(ticks, done - need);
      const map = revealAround(state, bot.next);
      state = update({ ...state, map }, { hex: bot.next, next: null, stepTicks: 0 });
      continue;
    }
    const { job } = bot;
    if (!job) {
      const started = startNextJob(state);
      if (!started) return state;
      const { job: next } = started;
      state = update(started.state, { job: next, maxStepTicks: paceFor(state, bot.hex, next) });
      continue;
    }
    const goal = goalOf(state, job);
    if (!equals(bot.hex, goal)) {
      state = update(state, { next: nextStep(state, bot.hex, goal, rng) });
      continue;
    }
    if (stageOf(job) !== 'working') {
      state = update(state, { job: handleLoad(job) });
      continue;
    }
    if (job.remainingTicks > ticks) {
      return update(state, { job: { ...job, remainingTicks: job.remainingTicks - ticks } });
    }
    ticks -= job.remainingTicks;
    state = finishJob(update(state, { job: null }), job);
  }
  return state;
}

/** Bots act in order. More bots mean more jobs at once, and nothing else. */
export function runBots(state: SimState, dt: number, rng: Rng): SimState {
  for (let i = 0; i < state.bots.length; i++) state = runBot(state, i, dt, rng);
  return state;
}
