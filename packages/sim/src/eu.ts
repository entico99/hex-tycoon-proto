import type { ResourceId } from './resources.ts';

/** What a good is worth in Exploration Units (EU). Goods without an entry cannot be converted. */
export interface EuValue {
  readonly resource: ResourceId;
  /** EU of one whole unit. */
  readonly eu: number;
  /**
   * Whole units that expansion always leaves in a Storage Yard. Scrap needs this: without any, not
   * even a corridor could be built, and the game could get stuck for good.
   */
  readonly keep?: number;
  /** A new depot refuses it until the player allows it, so that it is never lost by accident. */
  readonly startsBlocked?: boolean;
  /** A claim that takes at least this share of the stock, in percent, is marked as heavy. */
  readonly heavyPercent?: number;
}

/**
 * Placeholders for the balance pass. A later product only needs a line here, and every depot takes
 * it. Waste never gets one: turning it into EU would be a way around D10, D11 and D14.
 */
export const EU_VALUES: readonly EuValue[] = [
  { resource: 'scrap', eu: 1, keep: 30 }, // enough for any first building
  { resource: 'metal', eu: 5, startsBlocked: true, heavyPercent: 50 },
];

/** Whole units a Storage Yard keeps back from depots and claims. */
export const reserveOf = (resource: ResourceId): number =>
  EU_VALUES.find((v) => v.resource === resource)?.keep ?? 0;
