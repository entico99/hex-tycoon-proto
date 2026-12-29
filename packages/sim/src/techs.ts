interface TechDef {
  readonly id: string;
  readonly label: string;
  /** Discovered as soon as the player has claimed this many hexes. A placeholder for balancing. */
  readonly claims?: number;
}

/**
 * Technologies that gate buildings, land, tools and sensors. Only the Power Network can be found so
 * far (D30). The rest are stubs until Phase 3. SimState.techs lists the unlocked ones.
 */
export const TECHS = [
  { id: 'power-network', label: 'Power Network', claims: 5 },
  { id: 'electricity', label: 'Electricity' },
  { id: 'improved-sensors', label: 'Improved Sensors' },
  { id: 'long-range-sensors', label: 'Long-range Sensors' },
] as const satisfies readonly TechDef[];

export type TechId = (typeof TECHS)[number]['id'];

export const techDef = (id: TechId): TechDef => TECHS.find((t) => t.id === id)!;

export const isTechId = (id: unknown): id is TechId => TECHS.some((t) => t.id === id);

/** The unlocked technologies, with those that this many claims bring. */
export const discover = (techs: readonly TechId[], claims: number): readonly TechId[] => {
  const found = TECHS.filter((t) => 'claims' in t && t.claims <= claims && !techs.includes(t.id));
  return found.length > 0 ? [...techs, ...found.map((t) => t.id)] : techs;
};
