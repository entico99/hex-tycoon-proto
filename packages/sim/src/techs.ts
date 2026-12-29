/**
 * Technologies that gate land, tools and sensors. Stub until Phase 3: nothing in the game can unlock one yet.
 * SimState.techs lists the unlocked ones.
 */
export const TECHS = [
  { id: 'electricity', label: 'Electricity' },
  { id: 'improved-sensors', label: 'Improved Sensors' },
  { id: 'long-range-sensors', label: 'Long-range Sensors' },
] as const satisfies readonly { readonly id: string; readonly label: string }[];

export type TechId = (typeof TECHS)[number]['id'];

export const techLabel = (id: TechId): string => TECHS.find((t) => t.id === id)!.label;

export const isTechId = (id: unknown): id is TechId => TECHS.some((t) => t.id === id);
