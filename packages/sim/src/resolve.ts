import { cut } from './crossings.ts';
import { cancelJob, checkJobSides, openJobs, pruneJobs, siteById } from './jobs.ts';
import { bestFacing, wrongEnd } from './ports.ts';
import type { SimState } from './state.ts';

/**
 * Fits a game from before buildings had fixed sides (D33). Each building is turned to keep the most
 * corridors. What still does not fit is cut, or cancelled if it was only ordered, with a full
 * refund. Everything goes through the state one step at a time, so nothing is paid back twice.
 */
export function resolveSides(state: SimState): SimState {
  const jobs = openJobs(state);
  const links = [...state.corridors, ...jobs.filter((j) => j.type === 'link')];
  const facings = new Map([...state.structures, ...jobs.filter((j) => j.type === 'build')].map(({ id }) => {
    const site = siteById(state, id, jobs)!;
    return [id, bestFacing(site, links, (other) => siteById(state, other, jobs)?.hex)];
  }));
  const turn = <T extends { readonly id: number; readonly facing: number }>(x: T): T => ({ ...x, facing: facings.get(x.id)! });
  state = {
    ...state,
    structures: state.structures.map(turn),
    bots: state.bots.map((b) => (b.job?.type === 'build' ? { ...b, job: turn(b.job) } : b)),
    jobs: state.jobs.map((j) => (j.type === 'build' ? turn(j) : j)),
  };

  for (;;) {
    const { corridors } = state;
    const wrong = corridors.find(({ from, to }) =>
      wrongEnd(siteById(state, from, [])!, siteById(state, to, [])!, corridors));
    if (!wrong) break;
    // A corridor that is gone takes jobs about it along.
    state = pruneJobs(cut(state, wrong));
  }

  for (const { id } of jobs) {
    // Cancelling one may take others along, or change what they lean on.
    const open = openJobs(state);
    const job = open.find((j) => j.id === id);
    if (job?.type !== 'link' && job?.type !== 'relocate') continue;
    const others = open.filter((j) => j !== job && (job.staged || !j.staged));
    const earlier = job.type === 'link' ? others : others.slice(0, open.indexOf(job));
    if (checkJobSides(state, job, earlier) !== undefined) state = cancelJob(state, job);
  }
  return state;
}
