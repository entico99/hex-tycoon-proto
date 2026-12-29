import { claimFrontier, type FrontierHex, type SimState } from '@hex/sim';

/** What the player can afford drifts with the EU bank. Looking again once a second of game time is soon enough. */
export const FRONTIER_REFRESH_MS = 1000;

/** What the badges were worked out from. */
export interface Frontier {
  readonly hexes: readonly FrontierHex[];
  readonly from: Pick<SimState, 'map' | 'jobs' | 'elapsedMs'> & { readonly claims: number };
}

/**
 * The frontier for this state, or the old one while it still holds. Land and orders show at once,
 * and changes in the bank at most once a second. Keeps the old list if nothing in it changed.
 */
export function updateFrontier(old: Frontier | undefined, state: SimState): Frontier {
  const { map, jobs, elapsedMs, expansion: { claims } } = state;
  const from = { map, jobs, claims, elapsedMs };
  const age = old ? elapsedMs - old.from.elapsedMs : 0;
  if (
    old && old.from.map === map && old.from.jobs === jobs && old.from.claims === claims &&
    age >= 0 && age < FRONTIER_REFRESH_MS
  ) {
    return old;
  }
  const hexes = claimFrontier(state);
  const same = old !== undefined && JSON.stringify(old.hexes) === JSON.stringify(hexes);
  return { hexes: same ? old.hexes : hexes, from };
}

/** At most four characters, so that a price fits on its hex. */
export const compactEu = (eu: number): string =>
  eu < 1000 ? String(eu) : `${(Math.floor(eu / 100) / 10).toFixed(eu < 10_000 ? 1 : 0)}k`;

export type BadgeStyle = 'chevrons' | 'numbers';

/** The overview shows bands. Close up, or while claiming, the exact price shows. */
export const badgeStyle = (zoom: number, detailZoom: number, claiming: boolean): BadgeStyle =>
  claiming || zoom >= detailZoom ? 'numbers' : 'chevrons';
