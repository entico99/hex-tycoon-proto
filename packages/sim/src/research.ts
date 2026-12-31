import { UNIT } from './resources.ts';
import type { SimState, Structure } from './state.ts';
import { STRUCTURES, structureDef } from './structures.ts';
import { techDef, type TechId } from './techs.ts';

const isStudio = ({ kind }: Structure): boolean => structureDef(kind).opensResearch === true;

/** Components that one Studio uses per second at full speed, in milli-units. */
const STUDIO_RATE = STRUCTURES.map((s) => structureDef(s.id)).find((s) => s.opensResearch)!.recipe!.consumes.metal!;

/** Research takes a Research Studio that stands. What is known stays known without one (D53). */
export const canResearch = (state: SimState): boolean => state.structures.some(isStudio);

/** Micro-units of Components that a technology has used up so far, and needs in all. */
export const researchProgress = ({ research }: SimState, tech: TechId) =>
  ({ used: research.progress[tech] ?? 0, total: (techDef(tech).components ?? 0) * UNIT });

/** How long a Studio may work this tick, in milliseconds: not at all without a technology, and not longer than it needs. */
export function studioTime(state: SimState, dt: number): number {
  const { active } = state.research;
  if (!active) return 0;
  const { used, total } = researchProgress(state, active);
  return Math.min(dt, Math.ceil((total - used) / STUDIO_RATE));
}

/**
 * Counts what the Studios used up in this tick, and unlocks the technology once it has all it needs.
 * With several Studios the last tick can use more than that, so the rest goes back into them.
 */
export function advanceResearch(state: SimState, produced: readonly Structure[]): SimState {
  const { active, progress } = state.research;
  if (!active) return { ...state, structures: produced };
  const { used, total } = researchProgress(state, active);
  let left = total - used;
  const structures = produced.map((s, i) => {
    if (!isStudio(s)) return s;
    const taken = state.structures[i]!.stock.metal! - s.stock.metal!;
    const counted = Math.min(taken, left);
    left -= counted;
    return counted === taken ? s : { ...s, stock: { ...s.stock, metal: s.stock.metal! + taken - counted } };
  });
  if (left === total - used) return { ...state, structures };
  const { [active]: _, ...others } = progress;
  return left > 0
    ? { ...state, structures, research: { active, progress: { ...others, [active]: total - left } } }
    : { ...state, structures, techs: [...state.techs, active], research: { active: null, progress: others } };
}
