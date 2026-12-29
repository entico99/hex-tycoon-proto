import { EU_VALUES } from './eu.ts';
import type { Structure } from './state.ts';
import { structureDef } from './structures.ts';

/**
 * Turns everything that depots took in this tick into EU, for good (D22). The EU go to one bank for
 * the whole base, so a depot never holds anything that could be lost with it.
 */
export function convertDeliveries(
  structures: readonly Structure[],
): { structures: readonly Structure[]; eu: number } {
  let eu = 0;
  const emptied = structures.map((s) => {
    if (!structureDef(s.kind).convertsToEu) return s;
    const stock = { ...s.stock };
    for (const { resource, eu: each } of EU_VALUES) {
      eu += (stock[resource] ?? 0) * each;
      stock[resource] = 0;
    }
    return { ...s, stock };
  });
  return { structures: eu > 0 ? emptied : structures, eu };
}
