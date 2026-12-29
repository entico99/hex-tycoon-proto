import type { TechId } from './techs.ts';

export interface ReconTier {
  readonly id: string;
  readonly label: string;
  /** Bots scout up to this many hexes from claimed land. */
  readonly range: number;
  /** Research that unlocks it. The first tier needs none. */
  readonly tech?: TechId;
}

/** In order. Reach always counts from claimed land, never from a structure (D20). */
export const RECON_TIERS: readonly ReconTier[] = [
  { id: 'basic', label: 'Basic sensors', range: 2 },
  { id: 'improved', label: 'Improved sensors', range: 3, tech: 'improved-sensors' },
  { id: 'long-range', label: 'Long-range sensors', range: 4, tech: 'long-range-sensors' },
];

/**
 * From this tier on, a gated deposit shows as an unreadable signal. Below it the hex stays in the
 * fog, and scouting it again later finds the signal. Zero always shows signals (D16).
 */
export const SIGNAL_TIER = 0;

/** Index in RECON_TIERS of the best tier these technologies unlock. */
export const reconTier = (techs: readonly TechId[]): number =>
  RECON_TIERS.reduce((best, { tech }, i) => (!tech || techs.includes(tech) ? i : best), 0);

export const scoutRange = ({ techs }: { readonly techs: readonly TechId[] }): number =>
  RECON_TIERS[reconTier(techs)]!.range;
