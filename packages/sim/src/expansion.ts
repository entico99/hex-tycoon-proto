import { distance, type Axial } from './hex.ts';
import type { Amounts, ResourceId } from './resources.ts';
import type { GameMap } from './state.ts';
import { structureDef, type StructureKind } from './structures.ts';
import type { TechId } from './techs.ts';
import { countSeen, depositAt, ORIGIN, START_SEEN, terrainAt } from './world.ts';

/**
 * What expansion costs (D15). Three layers, kept apart on purpose:
 *
 * 1. Distance from the start decides WHAT is needed: which materials, how fast they ramp up,
 *    and which technologies. It is the only layer that adds complexity.
 * 2. Explored land scales HOW MUCH, by a little and up to a cap. It never adds a requirement.
 * 3. The land itself, terrain and deposit, scales how much. A deposit can also be gated (D16).
 */
export interface Material {
  readonly resource: ResourceId;
  /** Not needed closer than this. Beyond it, x is the distance past this point. */
  readonly from: number;
  /** Hundredths of a unit: base + linear * x + quadratic * x * x. A base of 0 phases it in smoothly. */
  readonly base: number;
  readonly linear: number;
  readonly quadratic: number;
}

export interface TechGate {
  readonly tech: TechId;
  /** Needed at this distance and beyond. */
  readonly from: number;
  /** False while the technology cannot be unlocked in the game: the gate is reported, not applied. */
  readonly enforced: boolean;
}

export interface ExpansionConfig {
  readonly claim: readonly Material[];
  /** Structures priced by where they stand, instead of a fixed cost. */
  readonly structures: Readonly<Partial<Record<StructureKind, readonly Material[]>>>;
  readonly techGates: readonly TechGate[];
  readonly explored: {
    /** Seen hexes that do not count: the opening of every region. */
    readonly free: number;
    /** Added per further seen hex, in thousandths. */
    readonly perHex: number;
    /** The most it can add, in thousandths. */
    readonly max: number;
  };
}

/** Placeholders. The curves, late materials and late technologies belong to the balance pass. */
export const EXPANSION: ExpansionConfig = {
  claim: [{ resource: 'metal', from: 2, base: 1000, linear: 50, quadratic: 9 }],
  structures: {
    beacon: [{ resource: 'metal', from: 2, base: 2000, linear: 100, quadratic: 10 }],
  },
  techGates: [{ tech: 'electricity', from: 16, enforced: false }], // stub until Phase 3
  explored: { free: START_SEEN, perHex: 1, max: 250 },
};

/** The first distance that is not claimed from the start. */
const START_RING = 2;

/** Layer 1: hundredths of a unit of one material at a distance. */
export function distanceAmount({ from, base, linear, quadratic }: Material, steps: number): number {
  const x = steps - from;
  // The opening ring is never dearer than the base, even when `from` lies further out.
  if (x < 0) return from <= START_RING ? base : 0;
  return base + linear * x + quadratic * x * x;
}

/** Layer 2, in thousandths. Fog never comes back, so this can only go up. */
export function exploredFactor(map: GameMap, { explored } = EXPANSION): number {
  const extra = Math.max(0, countSeen(map) - explored.free);
  return 1000 + Math.min(explored.max, extra * explored.perHex);
}

/** Layer 3, in percent. */
export const landFactor = (map: GameMap, hex: Axial): number =>
  ((terrainAt(map, hex)?.claimPercent ?? 100) * (depositAt(map, hex)?.claimPercent ?? 100)) / 100;

/** Whole units, rounded once at the end. Rounding up would make a first look around cost a unit. */
export function expansionCost(
  map: GameMap,
  hex: Axial,
  materials: readonly Material[],
  config: ExpansionConfig = EXPANSION,
): Amounts {
  const steps = distance(ORIGIN, hex);
  const factor = exploredFactor(map, config) * landFactor(map, hex);
  const cost: Partial<Record<ResourceId, number>> = {};
  for (const material of materials) {
    const amount = Math.round((distanceAmount(material, steps) * factor) / 10_000_000);
    if (amount > 0) cost[material.resource] = (cost[material.resource] ?? 0) + amount;
  }
  return cost;
}

export const claimCost = (map: GameMap, hex: Axial, config = EXPANSION): Amounts =>
  expansionCost(map, hex, config.claim, config);

/** What a structure costs on this hex. */
export function structureCost(map: GameMap, kind: StructureKind, hex: Axial): Amounts {
  const materials = EXPANSION.structures[kind];
  return materials ? expansionCost(map, hex, materials) : structureDef(kind).cost;
}

/** Technologies that distance asks for. */
export const distanceTechs = (hex: Axial, { techGates } = EXPANSION): readonly TechGate[] =>
  techGates.filter((gate) => distance(ORIGIN, hex) >= gate.from);
