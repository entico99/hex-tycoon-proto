import type { Amounts } from './resources.ts';
import type { TechId } from './techs.ts';

/** Bots count work in ticks of this many milliseconds, whatever step the sim runs at. */
export const JOB_TICK_MS = 100;

/**
 * What a kind of job costs in time, as a percentage of its base ticks (D18). Rearranging what is
 * already there is cheap, pushing into new land is not.
 */
export const JOB_PERCENT = {
  link: 50,
  lay: 50,
  upgrade: 50,
  relocate: 50,
  build: 100,
  scout: 100,
  retool: 100,
  gather: 100,
  grind: 100,
  load: 100,
  unload: 100,
  walk: 100,
  claim: 150,
  signal: 200,
} as const;

/**
 * How a bot travels for a job (D39). `explore`: straight there over any ground, looking around on
 * the way. `claim`: over claimed land, then onto the new hex. `haul`: over claimed land only,
 * never water, and the job waits while no such way joins it to storage. `walk`: the same ground, but
 * it needs no storage (D65).
 */
export const JOB_TRAVEL = {
  scout: 'explore',
  signal: 'explore',
  claim: 'claim',
  build: 'haul',
  relocate: 'haul',
  link: 'haul',
  lay: 'haul',
  upgrade: 'haul',
  retool: 'haul',
  gather: 'haul',
  grind: 'haul',
  load: 'haul',
  unload: 'haul',
  walk: 'walk',
} as const satisfies Record<keyof typeof JOB_PERCENT, 'explore' | 'claim' | 'haul' | 'walk'>;

/** Base ticks of jobs that do not depend on a structure. */
export const JOB_BASE_TICKS = {
  scout: 5,
  claim: 20,
  signal: 40,
  retool: 30,
  /** 20 Scrap in 20 seconds: half of what an Extractor gives, and it keeps the bot busy. */
  gather: 200,
  /** Half as fast as a Grinder, from twice the Scrap (D48). */
  grind: 100,
  /** Taking goods or putting them down takes hardly any time, the walk does (D50, D55). */
  load: 1,
  unload: 1,
  /** The player only wants it to be there (D65). */
  walk: 1,
  /** Per piece of a corridor, for laying and upgrading. Bays side by side count as one. */
  corridorPerHex: 4,
} as const;

/**
 * The most ticks the walk to a job may take. The bot hurries if the way is long, so a scout at the
 * far end of a large base never locks it up. Other jobs take as long as the ground makes them.
 */
export const MAX_WALK_TICKS: Readonly<Partial<Record<keyof typeof JOB_PERCENT, number>>> = {
  scout: 60,
  signal: 60,
};

/** Better tools do not speed these up, so a machine always does more than a bot by hand (D48). */
export const BY_HAND: readonly (keyof typeof JOB_PERCENT)[] = ['gather', 'grind'];

/** Whole units: what a bot grinds by hand in one job, and what it gets (D48). The rest is lost. Placeholder numbers. */
export const HAND_GRIND = { takes: { scrap: 20 }, makes: { metal: 5 } } as const satisfies Record<string, Amounts>;

/** Slots in the backpack of a bot, each for one stack of one good (D48). A job that needs more takes several trips. */
export const BACKPACK_SLOTS = 4;

export interface ToolTier {
  readonly id: string;
  readonly label: string;
  /** Of the ticks for work and for walking. Every step still takes at least one tick. */
  readonly percent: number;
  /** Whole units, to reach this tier from the one before. */
  readonly cost: Amounts;
  readonly tech?: TechId;
}

/** In upgrade order. SimState.tooling is the index. All bots share it. Placeholder numbers. */
export const TOOL_TIERS: readonly ToolTier[] = [
  { id: 'salvaged', label: 'Salvaged tools', percent: 100, cost: {} },
  { id: 'reforged', label: 'Reforged tools', percent: 50, cost: { metal: 40 } },
  { id: 'powered', label: 'Powered tools', percent: 10, cost: { metal: 120 }, tech: 'electricity' },
];

/** Ticks something takes with these tools. Never less than one. */
export const toolTicks = (base: number, percent: number, tooling: number): number =>
  Math.max(1, Math.ceil((base * percent * TOOL_TIERS[tooling]!.percent) / 10_000));

/**
 * Rules for more bots. Stub: a game has one bot, and nothing in the game adds another yet.
 *
 * A bot only adds one more job at a time. Production, corridors and tools never read the number
 * of bots. An extra slot is permanent and does the same however it was obtained, so a save holds
 * only the bots, never where a slot came from.
 */
export const FLEET = {
  startingBots: 1,
  maxBots: 2,
  extraSlots: [
    { source: 'charter', bots: 1, permanent: true },
    { source: 'purchase', bots: 1, permanent: true },
  ],
} as const;
