export interface TerrainDef {
  readonly id: string;
  readonly label: string;
  /** One character per hex in the save. Never reuse or change one that has shipped. */
  readonly code: string;
  /** Percent of the region. The shares add up to 100. */
  readonly share: number;
  /** Job ticks a bot needs to step onto this hex, before tools. */
  readonly stepTicks: number;
  /** Price of a claim here, as a percentage of the base price (D15). */
  readonly claimPercent: number;
}

/** Listed from the lowest to the highest value of the terrain noise. Numbers are placeholders. */
export const TERRAINS = [
  { id: 'rock', label: 'Basalt Rock', code: 'r', share: 20, stepTicks: 9, claimPercent: 80 },
  { id: 'ash', label: 'Ash Flat', code: 'a', share: 55, stepTicks: 4, claimPercent: 100 },
  { id: 'scrap', label: 'Scrap Field', code: 's', share: 25, stepTicks: 6, claimPercent: 150 },
] as const satisfies readonly TerrainDef[];

export type TerrainId = (typeof TERRAINS)[number]['id'];

const byCode = new Map<string, TerrainDef & { readonly id: TerrainId }>(
  TERRAINS.map((t) => [t.code, t]),
);

export const terrainByCode = (code: string) => byCode.get(code);
