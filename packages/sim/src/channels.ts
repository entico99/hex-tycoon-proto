/** The five channels, as data. Systems iterate over this list instead of branching on ids. */
export const CHANNELS = [
  { id: 'solids', label: 'Solids' },
  { id: 'fluids', label: 'Liquids/Gases' },
  { id: 'power', label: 'Power' },
  { id: 'waste', label: 'Waste' },
  { id: 'ecology', label: 'Ecology' },
] as const satisfies readonly { readonly id: string; readonly label: string }[];

export type ChannelDef = (typeof CHANNELS)[number];
export type ChannelId = ChannelDef['id'];

/** One value per channel. Units and meaning are TBD in docs/SPEC_V1.md. */
export type PerChannel<T> = Readonly<Record<ChannelId, T>>;
