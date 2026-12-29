import type { Amounts } from './resources.ts';

export interface TerrainDef {
  readonly id: string;
  readonly label: string;
  /** One character per hex in the save. Never reuse or change one that has shipped. */
  readonly code: string;
  /** Percent of the region. The shares add up to 100. */
  readonly share: number;
  /** Time the bot needs to step onto this hex. */
  readonly stepMs: number;
  /** Whole units. */
  readonly claimCost: Amounts;
}

/** Listed from the lowest to the highest value of the terrain noise. Numbers are placeholders. */
export const TERRAINS = [
  { id: 'rock', label: 'Basalt Rock', code: 'r', share: 20, stepMs: 900, claimCost: { metal: 8 } },
  { id: 'ash', label: 'Ash Flat', code: 'a', share: 55, stepMs: 400, claimCost: { metal: 10 } },
  { id: 'scrap', label: 'Scrap Field', code: 's', share: 25, stepMs: 600, claimCost: { metal: 15 } },
] as const satisfies readonly TerrainDef[];

export type TerrainId = (typeof TERRAINS)[number]['id'];

const byCode = new Map<string, TerrainDef & { readonly id: TerrainId }>(
  TERRAINS.map((t) => [t.code, t]),
);

export const terrainByCode = (code: string) => byCode.get(code);
