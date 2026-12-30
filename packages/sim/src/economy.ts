import { entries, sumAmounts, type Amounts, type ResourceId } from './resources.ts';
import type { Job, SimState, Structure } from './state.ts';
import { roomFor } from './stacks.ts';
import { structureDef } from './structures.ts';

export const isBank = (s: Structure): boolean => structureDef(s.kind).bank === true;

/** Micro-units held in all storage, free to spend. */
export const funds = (state: SimState): Amounts =>
  sumAmounts(...state.structures.filter(isBank).map((s) => s.stock));

/** Takes a cost from storage, oldest yard first. Undefined if there is not enough. */
export function pay(state: SimState, cost: Amounts): SimState | undefined {
  const owed: Partial<Record<ResourceId, number>> = { ...cost };
  const structures = state.structures.map((s) => {
    if (!isBank(s)) return s;
    const stock = { ...s.stock };
    for (const [id, amount] of entries(owed)) {
      const taken = Math.min(amount, stock[id] ?? 0);
      if (taken === 0) continue;
      stock[id] = stock[id]! - taken;
      owed[id] = amount - taken;
    }
    return { ...s, stock };
  });
  return entries(owed).some(([, amount]) => amount > 0) ? undefined : { ...state, structures };
}

/** Whether a move is ordered. A hub has to stay empty for it, so nothing is put there. */
const isMoving = ({ bots, jobs }: SimState, id: number): boolean =>
  [...bots.map((b) => b.job), ...jobs].some((j) => j?.type === 'relocate' && !j.staged && j.structure === id);

/**
 * Puts each good in the oldest yard that stores it, else in a yard that is still free or a hub with
 * room for all of it, else in the oldest yard. It may go over capacity or mix goods there, so a refund is never lost.
 */
export function credit(state: SimState, amounts: Amounts): SimState {
  for (const [id, amount] of entries(amounts)) {
    const banks = state.structures.filter((s) => isBank(s) && s.stock[id] !== undefined);
    const isHub = (s: Structure) => structureDef(s.kind).storageSlots !== undefined;
    const isFree = (s: Structure) =>
      isHub(s) ? !isMoving(state, s.id) && roomFor(s.kind, s.stock, id) >= amount : s.stores === null;
    const bank =
      banks.find((s) => s.stores === id) ?? banks.find(isFree) ?? banks.find((s) => !isHub(s)) ?? banks[0];
    if (!bank || amount === 0) continue;
    const stock = { ...bank.stock, [id]: bank.stock[id]! + amount };
    const stores = structureDef(bank.kind).singleItem ? (bank.stores ?? id) : null;
    state = {
      ...state,
      structures: state.structures.map((s) => (s === bank ? { ...bank, stock, stores } : s)),
    };
  }
  return state;
}

/** Gives back what jobs were paid, goods to storage and EU to the bank. */
export function refund(state: SimState, jobs: readonly Job[]): SimState {
  const { expansion } = state;
  const eu = jobs.reduce((sum, j) => sum + j.paidEu, 0);
  const goods = credit(state, sumAmounts(...jobs.map((j) => j.paid)));
  return eu > 0 ? { ...goods, expansion: { ...expansion, bankedEu: expansion.bankedEu + eu } } : goods;
}
