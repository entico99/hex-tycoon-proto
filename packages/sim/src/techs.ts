interface TechDef {
  readonly id: string;
  readonly label: string;
  /** Discovered as soon as this many taps on sources of power stand (D58). */
  readonly taps?: number;
  /** Research: this many Components, used up in a Research Studio (D54). A placeholder too. */
  readonly components?: number;
  /** What research changes, for the player. */
  readonly effect?: string;
}

/**
 * Technologies that gate buildings, corridors, land, tools and sensors, or improve buildings. The Power Network
 * is found with the first tap (D58), and those with a price in Components are researched (D53, D54). The rest are stubs
 * until Phase 3. SimState.techs lists the unlocked ones.
 */
export const TECHS = [
  { id: 'power-network', label: 'Power Network', taps: 1 },
  { id: 'logistic-channel', label: 'Logistic Channel', components: 40, effect: 'Unlocks the Junction, which joins 2 corridors into 1 or splits 1 into 2. Corridors can be upgraded to Belt, then to Trunk' },
  { id: 'waste-relief', label: 'Waste Relief', components: 60, effect: 'Basic Waste Processors clear twice as much Waste, and every building loses its Waste 50% faster by itself' },
  { id: 'basalt-extractor', label: 'Basalt Digging', components: 80, effect: 'Salvage Extractors can stand on Basalt Rock, too, and get Scrap out of it' },
  { id: 'crystal-harness', label: 'Crystal Harness', components: 100, effect: 'Unlocks the Crystal Focus, which draws power from a Crystal Seam' },
  { id: 'electricity', label: 'Electricity' },
  { id: 'improved-sensors', label: 'Improved Sensors' },
  { id: 'long-range-sensors', label: 'Long-range Sensors' },
] as const satisfies readonly TechDef[];

export type TechId = (typeof TECHS)[number]['id'];

export const techDef = (id: TechId): TechDef => TECHS.find((t) => t.id === id)!;

/** What can be researched, in the order it is offered. */
export const RESEARCH: readonly TechId[] = TECHS.filter((t) => 'components' in t).map((t) => t.id);

export const isTechId = (id: unknown): id is TechId => TECHS.some((t) => t.id === id);

/** The unlocked technologies, with those that this many taps bring. */
export const discover = (techs: readonly TechId[], taps: number): readonly TechId[] => {
  const found = TECHS.filter((t) => 'taps' in t && t.taps <= taps && !techs.includes(t.id));
  return found.length > 0 ? [...techs, ...found.map((t) => t.id)] : techs;
};
