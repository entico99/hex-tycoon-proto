import { goalOf, handleLoad, hasNoRoom, packBeside, stageOf } from './backpack.ts';
import { JOB_TICK_MS, JOB_TRAVEL, MAX_WALK_TICKS, toolTicks } from './fleet.ts';
import { distance, equals, type Axial } from './hex.ts';
import { checkPath, finishJob, handYield, jobSite, lacksRoom, nextJob, putDown, requeueJob, startJob } from './jobs.ts';
import { claimedRoute, straightRoute, type Route } from './paths.ts';
import type { Rng } from './prng.ts';
import { entries, sumAmounts } from './resources.ts';
import { missingGoods, reliefFor } from './sourcing.ts';
import type { Bot, Job, SimState } from './state.ts';
import { revealAround, terrainAt } from './world.ts';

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

/** The way to the next goal of a job. When several steps are equally good, the seeded generator picks. */
const routeFor = ({ map }: SimState, { type }: Job, goal: Axial): Route =>
  (JOB_TRAVEL[type] === 'explore' ? straightRoute : claimedRoute)(map, goal);

/** Ticks to walk between two hexes. Which of several equal ways a bot takes is only decided on the way. */
function walkTicks(state: SimState, bot: Bot, from: Axial, to: Axial, route: Route): number {
  let ticks = 0;
  for (let at = from; !equals(at, to); ) {
    at = route(at)[0]!;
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
  const beside = packBeside(state, bot);
  for (; ; job = handleLoad(job, beside)) {
    const goal = goalOf(state, job, beside);
    ticks += walkTicks(state, bot, at, goal, routeFor(state, job, goal));
    at = goal;
    if (stageOf(job, beside) === 'working') return ticks + job.remainingTicks;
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
      // Only exploring lifts the fog. Bots that haul, build or claim see nothing new on the way (D39).
      const explores = bot.job !== null && JOB_TRAVEL[bot.job.type] === 'explore';
      const map = explores ? revealAround(state, bot.next) : state.map;
      state = update({ ...state, map }, { hex: bot.next, next: null, stepTicks: 0 });
      continue;
    }
    const { job } = bot;
    if (!job) {
      const next = nextJob(state);
      if (!next) return state;
      // Its goods stay with it until a job needs the room (D50).
      if (lacksRoom(state, next, bot)) {
        const relief = reliefFor(state, bot);
        if (!relief) return state;
        const { home, resource } = relief;
        if (equals(home.hex, bot.hex)) state = putDown(state, bot, home.id, resource);
        else {
          const steps = claimedRoute(state.map, home.hex)(bot.hex);
          state = update(state, { next: steps[rng.nextUint32() % steps.length]!, maxStepTicks: null });
        }
        continue;
      }
      const started = startJob(state, next);
      state = update(started.state, { job: started.job, maxStepTicks: paceFor(state, bot.hex, next) });
      continue;
    }
    const beside = packBeside(state, bot);
    // Goods that it still needs are gone, and there are no others for it. Or a refund filled the backpack.
    if (hasNoRoom(job, beside) || (stageOf(job, beside) === 'working' && entries(missingGoods(job)).length > 0)) {
      state = requeueJob(state, job);
      continue;
    }
    const goal = goalOf(state, job, beside);
    if (!equals(bot.hex, goal)) {
      // The last storage on this side of the water can go while a job is under way.
      if (checkPath(state, job, [])) {
        state = requeueJob(state, job);
        continue;
      }
      const steps = routeFor(state, job, goal)(bot.hex);
      state = update(state, { next: steps[rng.nextUint32() % steps.length]! });
      continue;
    }
    if (stageOf(job, beside) !== 'working') {
      state = update(state, { job: handleLoad(job, beside) });
      continue;
    }
    if (job.remainingTicks > ticks) {
      return update(state, { job: { ...job, remainingTicks: job.remainingTicks - ticks } });
    }
    ticks -= job.remainingTicks;
    // What it gathered, ground or loaded stays with it.
    const own = job.type === 'load' ? job.carried : handYield(state, job);
    state = finishJob(update(state, { job: null, cargo: sumAmounts(bot.cargo, own) }), job);
  }
  return state;
}

/** Bots act in order. More bots mean more jobs at once, and nothing else. */
export function runBots(state: SimState, dt: number, rng: Rng): SimState {
  for (let i = 0; i < state.bots.length; i++) state = runBot(state, i, dt, rng);
  return state;
}
