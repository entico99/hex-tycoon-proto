import { JOB_TICK_MS, toolTicks } from './fleet.ts';
import { distance, equals, neighbors, type Axial } from './hex.ts';
import { finishJob, jobSite, startNextJob } from './jobs.ts';
import type { Rng } from './prng.ts';
import type { Bot, SimState } from './state.ts';
import { BOT_SIGHT, inMap, reveal, terrainAt } from './world.ts';

/** Ticks to step onto a hex with today's tools. */
export const stepTicks = (state: SimState, hex: Axial): number =>
  toolTicks(terrainAt(state.map, hex)!.stepTicks, 100, state.tooling);

/** A neighbour that is closer to the target. When several are, the seeded generator picks. */
function nextStep(state: SimState, from: Axial, to: Axial, rng: Rng): Axial {
  const left = distance(from, to);
  const closer = neighbors(from).filter((n) => distance(n, to) < left && inMap(state.map, n));
  return closer[rng.nextUint32() % closer.length]!;
}

/** Runs one bot: walk to its job, work on it, take the next one. Left-over ticks carry on. */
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
      const need = stepTicks(state, bot.next);
      const done = bot.stepTicks + ticks;
      if (done < need) return update(state, { stepTicks: done });
      ticks = Math.min(ticks, done - need);
      const map = reveal(state.map, bot.next, BOT_SIGHT, state.techs);
      state = update({ ...state, map }, { hex: bot.next, next: null, stepTicks: 0 });
      continue;
    }
    const { job } = bot;
    if (!job) {
      const started = startNextJob(state);
      if (!started) return state;
      state = update(started.state, { job: started.job });
      continue;
    }
    const site = jobSite(state, job, []);
    if (!equals(bot.hex, site)) {
      state = update(state, { next: nextStep(state, bot.hex, site, rng) });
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
