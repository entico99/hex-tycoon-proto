import type { Amounts } from './resources.ts';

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
  /** Nothing can stand on it, and no deposit lies under it. */
  readonly noBuilding?: true;
  /** No piece of a corridor can lie on it (D34, D42). */
  readonly noCorridor?: true;
  /** Bots never build here or carry goods across, claimed or not (D39). */
  readonly noHauling?: true;
  /** Whole units that a bot gathers here by hand in one job, at most a backpack (D45). It never runs out. */
  readonly byHand?: Amounts;
  /** Only where it touches land can it be claimed (D34). All of it shows once land beside it is explored (D70). */
  readonly shoreOnly?: true;
}

/** In place of a terrain: this place in a chunk lies beyond the edge of the region. Chunks are parallelograms, regions need not be. */
export const VOID = ' ';

/** Water lies in lakes (`LAKES`, D70). The others are listed from the lowest to the highest value of the terrain noise. Numbers are placeholders. */
export const TERRAINS = [
  // Walked and priced like rock.
  {
    id: 'water', label: 'Water', code: 'w', share: 8, stepTicks: 9, claimPercent: 80,
    noBuilding: true, noCorridor: true, noHauling: true, shoreOnly: true,
  },
  { id: 'rock', label: 'Basalt Rock', code: 'r', share: 12, stepTicks: 9, claimPercent: 80 },
  { id: 'ash', label: 'Ash Flat', code: 'a', share: 55, stepTicks: 4, claimPercent: 100 },
  { id: 'scrap', label: 'Scrap Field', code: 's', share: 25, stepTicks: 6, claimPercent: 150, byHand: { scrap: 20 } },
] as const satisfies readonly TerrainDef[];

export type TerrainId = (typeof TERRAINS)[number]['id'];

const byId = new Map<TerrainId, TerrainDef>(TERRAINS.map((t) => [t.id, t]));

export const terrainDef = (id: TerrainId): TerrainDef => byId.get(id)!;

const byCode = new Map<string, TerrainDef & { readonly id: TerrainId }>(
  TERRAINS.map((t) => [t.code, t]),
);

export const terrainByCode = (code: string) => byCode.get(code);
