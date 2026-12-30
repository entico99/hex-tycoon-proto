import { absorptionAt, ecologyAt } from './ecology.ts';
import { entries, resourceDef, type ResourceId } from './resources.ts';
import type { SimState, Structure } from './state.ts';
import { workDef } from './structures.ts';

/** Something that must be gone before a structure can be removed (D14). */
export interface Clearance {
  readonly resource: ResourceId;
  /** Micro-units held now. */
  readonly amount: number;
  /**
   * Estimated time until it is gone if nothing more is delivered. It counts what the structure
   * will still make from its input, and assumes corridors keep taking away what they do now. Null if nothing takes it away, as in a
   * hub, where waste does not shrink.
   */
  readonly etaMs: number | null;
}

/** What blocks the removal of a structure. Empty when it can go. */
export function clearances(state: SimState, structure: Structure): Clearance[] {
  const { slots, recipe, power } = workDef(structure.kind, state.techs);
  return slots.flatMap(({ resource, absorption = 0, blocksRemoval }): Clearance[] => {
    const amount = structure.stock[resource]!;
    if (!blocksRemoval || amount === 0) return [];

    const made = recipe?.produces[resource] ?? 0;
    const inputs = recipe ? entries(recipe.consumes) : [];
    const workLeft = inputs.length
      ? Math.min(...inputs.map(([id, rate]) => Math.floor(structure.stock[id]! / rate)))
      : 0;
    const takenAway = state.corridors
      .filter((c) => c.from === structure.id && c.channel === resourceDef(resource).channel)
      .reduce((sum, c) => sum + c.flow, 0);
    // With power or another input to wait for, only its present speed is sure.
    const speed = power?.uses || inputs.length > 1 ? structure.speed : 1000;
    const used = Math.floor(((recipe?.consumes[resource] ?? 0) * speed) / 1000);
    const rate = absorptionAt(absorption, ecologyAt(state, structure.hex)) + used + takenAway;
    return [{ resource, amount, etaMs: rate > 0 ? Math.ceil((amount + made * workLeft) / rate) : null }];
  });
}
