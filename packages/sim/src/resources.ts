import type { ChannelId } from './channels.ts';

/**
 * Amounts are whole micro-units, so sums are exact on every machine.
 * A rate in milli-units per second times dt in milliseconds is a whole number of micro-units.
 */
export const UNIT = 1_000_000;

/**
 * What structures hold and corridors carry. Each resource travels on one channel. Power is not
 * here: it is never held or carried, only shared within a grid (D25).
 *
 * `stack` is how many whole units share one slot, in a backpack, a Storage Yard or a Supply Depot
 * (D32, D48). Bulky goods have small stacks. The numbers are placeholders.
 */
export const RESOURCES = [
  { id: 'scrap', label: 'Scrap', channel: 'solids', stack: 50 },
  { id: 'metal', label: 'Components', channel: 'solids', stack: 100 }, // the id is older than the name (D29)
  { id: 'water', label: 'Water', channel: 'fluids', stack: 50 },
  { id: 'slag', label: 'Waste', channel: 'waste', stack: 50 },
] as const satisfies readonly {
  readonly id: string;
  readonly label: string;
  readonly channel: ChannelId;
  readonly stack: number;
}[];

export type ResourceDef = (typeof RESOURCES)[number];
export type ResourceId = ResourceDef['id'];

/** Amount or rate per resource. A missing entry means zero. */
export type Amounts = Readonly<Partial<Record<ResourceId, number>>>;

const byId = new Map<string, ResourceDef>(RESOURCES.map((r) => [r.id, r]));

export const isResourceId = (id: unknown): id is ResourceId => typeof id === 'string' && byId.has(id);

export const resourceDef = (id: ResourceId): ResourceDef => byId.get(id)!;

/** Entries in RESOURCES order, so results never depend on how an object was built. */
export const entries = (amounts: Amounts): [ResourceId, number][] =>
  RESOURCES.flatMap(({ id }): [ResourceId, number][] => {
    const value = amounts[id];
    return value === undefined ? [] : [[id, value]];
  });

export function sumAmounts(...all: readonly Amounts[]): Amounts {
  const total: Partial<Record<ResourceId, number>> = {};
  for (const amounts of all) {
    for (const [id, value] of entries(amounts)) total[id] = (total[id] ?? 0) + value;
  }
  return total;
}

/** What is left of some amounts without others. Entries that come to nothing are left out. */
export function lessAmounts(amounts: Amounts, ...without: readonly Amounts[]): Amounts {
  const gone = sumAmounts(...without);
  return Object.fromEntries(entries(amounts).flatMap(([id, n]) => (n > (gone[id] ?? 0) ? [[id, n - (gone[id] ?? 0)]] : [])));
}

/** All goods together. */
export const totalOf = (amounts: Amounts): number => entries(amounts).reduce((sum, [, n]) => sum + n, 0);

export function scaleAmounts(amounts: Amounts, factor: number): Amounts {
  const scaled: Partial<Record<ResourceId, number>> = {};
  for (const [id, value] of entries(amounts)) scaled[id] = value * factor;
  return scaled;
}
