interface TechDef {
  readonly id: string;
  readonly label: string;
  /** Discovered as soon as the player has claimed this many hexes. A placeholder for balancing. */
  readonly claims?: number;
  /** Research: the player buys it once from the bank, for this many Exploration Units (D51). A placeholder too. */
  readonly eu?: number;
  /** What research changes, for the player. */
  readonly effect?: string;
}

/**
 * Technologies that gate buildings, corridors, land, tools and sensors, or improve buildings. The Power Network
 * is found by claiming (D30), and those with a price in EU are researched (D51, D53). The rest are stubs
 * until Phase 3. SimState.techs lists the unlocked ones.
 */
export const TECHS = [
  { id: 'power-network', label: 'Power Network', claims: 5 },
  { id: 'logistic-channel', label: 'Logistic Channel', eu: 400, effect: 'Corridors can be upgraded to Belt, then to Trunk' },
  { id: 'waste-relief', label: 'Waste Relief', eu: 600, effect: 'Basic Waste Processors clear four times as much Waste, and every building loses its Waste 50% faster by itself' },
  { id: 'basalt-extractor', label: 'Basalt Extractor', eu: 800, effect: 'Unlocks a building that gets Scrap out of Basalt Rock' },
  { id: 'electricity', label: 'Electricity' },
  { id: 'improved-sensors', label: 'Improved Sensors' },
  { id: 'long-range-sensors', label: 'Long-range Sensors' },
] as const satisfies readonly TechDef[];

export type TechId = (typeof TECHS)[number]['id'];

export const techDef = (id: TechId): TechDef => TECHS.find((t) => t.id === id)!;

/** What can be researched, in the order it is offered. */
export const RESEARCH: readonly TechId[] = TECHS.filter((t) => 'eu' in t).map((t) => t.id);

export const isTechId = (id: unknown): id is TechId => TECHS.some((t) => t.id === id);

/** The unlocked technologies, with those that this many claims bring. */
export const discover = (techs: readonly TechId[], claims: number): readonly TechId[] => {
  const found = TECHS.filter((t) => 'claims' in t && t.claims <= claims && !techs.includes(t.id));
  return found.length > 0 ? [...techs, ...found.map((t) => t.id)] : techs;
};
