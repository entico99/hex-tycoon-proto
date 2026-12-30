import { entries, sumAmounts, type Amounts, type ResourceId } from './resources.ts';
import type { SimState, Structure } from './state.ts';
import { roomFor } from './stacks.ts';
import { STRUCTURES, structureDef } from './structures.ts';

export const isBank = (s: Structure): boolean => structureDef(s.kind).bank === true;

/** Whether any kind of storage keeps a good. */
const isStorable = (good: ResourceId): boolean =>
  STRUCTURES.some(({ id }) => structureDef(id).bank && structureDef(id).slots.some((s) => s.resource === good));

/** Micro-units held in all storage and in backpacks, free to spend. Machines hold a little more (D45). */
export const funds = (state: SimState): Amounts =>
  sumAmounts(...state.structures.filter(isBank).map((s) => s.stock), ...state.bots.map((b) => b.cargo));

/** Whether a move is ordered. A hub has to stay empty for it, so nothing is put there. */
export const isMoving = ({ bots, jobs }: SimState, id: number): boolean =>
  [...bots.map((b) => b.job), ...jobs].some((j) => j?.type === 'relocate' && !j.staged && j.structure === id);

/**
 * Puts each good in the oldest yard that stores it, else in a yard that is still free or a hub with
 * room for all of it, else in the oldest yard. It may go over capacity or mix goods there, so a refund is never lost.
 * Without any storage it stays in the backpack. Goods that no storage ever takes, like Water, are gone.
 */
export function credit(state: SimState, amounts: Amounts): SimState {
  for (const [id, amount] of entries(amounts)) {
    const banks = state.structures.filter((s) => isBank(s) && s.stock[id] !== undefined);
    const isHub = (s: Structure) => structureDef(s.kind).storageSlots !== undefined;
    const isFree = (s: Structure) =>
      isHub(s) ? !isMoving(state, s.id) && roomFor(s.kind, s.stock, id) >= amount : s.stores === null;
    const bank =
      banks.find((s) => s.stores === id) ?? banks.find(isFree) ?? banks.find((s) => !isHub(s)) ?? banks[0];
    if (amount === 0) continue;
    if (!bank && !isStorable(id)) continue;
    if (!bank) {
      state = { ...state, bots: state.bots.map((b, i) => (i === 0 ? { ...b, cargo: sumAmounts(b.cargo, { [id]: amount }) } : b)) };
      continue;
    }
    const stock = { ...bank.stock, [id]: bank.stock[id]! + amount };
    const stores = structureDef(bank.kind).singleItem ? (bank.stores ?? id) : null;
    state = {
      ...state,
      structures: state.structures.map((s) => (s === bank ? { ...bank, stock, stores } : s)),
    };
  }
  return state;
}
