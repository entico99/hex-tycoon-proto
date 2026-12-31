import {
  BLOCKERS, blockersOf, deliveredFlow, goodsTotals, isShort, powerReports, resourceDef, structureDef, tapFor,
  type Blocker, type SimState,
} from '@hex/sim';
import { BLOCKER_MARKS, shownSpeed, type Lens } from '@hex/render';
import type { LegendView } from '@hex/ui';

/** The buttons for the lenses. The first three tell how the base runs (D49), the others point out one channel. */
export const LENSES: readonly { readonly id: Exclude<Lens, null>; readonly label: string; readonly key?: string; readonly hint: string }[] = [
  { id: 'power', label: 'Power', key: 'Z', hint: 'What every grid makes, needs and reaches' },
  { id: 'throughput', label: 'Throughput', key: 'X', hint: 'How fast buildings and corridors work' },
  { id: 'blockers', label: 'Blockers', key: 'V', hint: 'What is held up, and why' },
  { id: 'solids', label: 'Solids', hint: 'Solid goods and where they get stuck' },
  { id: 'fluids', label: 'Water', hint: 'Water: pumps and what they feed' },
  { id: 'waste', label: 'Waste', hint: 'Waste: who makes it and who clears it' },
  { id: 'ecology', label: 'Ecology', hint: 'Ecology from 0 to 100: green land absorbs waste faster' },
];

const BLOCKER_NAMES: Readonly<Record<Blocker, string>> = {
  unpowered: 'No power reaches it',
  deficit: 'Slowed by a power shortage',
  input: 'Missing input',
  output: 'Output is full',
  waste: 'Waste is full',
};

/** The legend stays short. The worst grids come first. */
const GRIDS_SHOWN = 5;

const rate = (milli: number) => (milli / 1000).toFixed(1);
const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;

function describeGrids({ structures }: SimState): string[] {
  const grids = powerReports(structures).filter((r) => r.grid.members.length > 0 || r.supply > 0)
    .sort((a, b) => a.efficiency - b.efficiency || b.demand - a.demand);
  const cutOff = structures.filter((s) => s.status === 'off-grid').length;
  const sum = (of: 'supply' | 'demand') => rate(grids.reduce((n, r) => n + r[of], 0));
  return [
    // Before the first vent is tapped there is no grid at all (D58).
    ...(grids.length === 0 ? [`Nothing makes power yet. A ${tapFor('vent').label} on a heat vent does`] : []),
    ...(grids.length > 1 ? [`${grids.length} grids together: ${sum('supply')} made, ${sum('demand')} needed per s`] : []),
    ...grids.slice(0, GRIDS_SHOWN).map((r) => {
      const { nodes, members } = r.grid;
      const users = members.filter((s) => structureDef(s.kind).power?.uses).length;
      const name = `Grid at (${nodes[0]!.hex.q},${nodes[0]!.hex.r})`;
      return `${isShort(r) ? `${BLOCKER_MARKS.deficit} ` : ''}${name}: ${rate(r.supply)} made, ${rate(r.demand)} needed` +
        `${isShort(r) ? `, ${Math.floor(r.efficiency / 10)}% speed` : ''}, ${count(users, 'user')}`;
    }),
    ...(grids.length > GRIDS_SHOWN ? [`and ${count(grids.length - GRIDS_SHOWN, 'more grid')}`] : []),
    ...(cutOff > 0 ? [`${BLOCKER_MARKS.unpowered} Out of reach: ${count(cutOff, 'building')}`] : []),
  ];
}

function describeThroughput(state: SimState): string[] {
  const speeds = state.structures.map(shownSpeed).filter((s) => s !== null);
  const busy = state.corridors.filter((c) => c.status === 'limited').length;
  const stuck = state.corridors.filter((c) => c.status === 'blocked').length;
  return [
    ...goodsTotals(state).map(({ resource, made, used }) => `${resourceDef(resource).label}: ${rate(made)} made, ${rate(used)} used per s`),
    `Brought to Exploration Depots: ${rate(deliveredFlow(state))} per s`,
    ...(speeds.length > 0 ? [`Buildings: ${Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length)}% of full speed on average`] : []),
    ...(state.corridors.length > 0 ? [`Corridors: ${busy} of ${state.corridors.length} at their limit, ${stuck} blocked`] : []),
  ];
}

function describeBlockers({ structures }: SimState): string[] {
  const held = structures.map(blockersOf);
  const cut = structures.filter((s) => s.cutOff).length;
  return [
    // All of them, so that it also explains the marks.
    ...BLOCKERS.map((b) => `${BLOCKER_MARKS[b]} ${BLOCKER_NAMES[b]}: ${held.filter((list) => list.includes(b)).length}`),
    ...(cut > 0 ? [`× A corridor was cut: ${cut}`] : []),
  ];
}

/** Totals and what the marks mean, for the lens that is on. */
export function describeLens(state: SimState, id: Lens): LegendView | null {
  const lens = LENSES.find((l) => l.id === id);
  if (!lens) return null;
  const lines = id === 'power' ? describeGrids(state) : id === 'throughput' ? describeThroughput(state)
    : id === 'blockers' ? describeBlockers(state) : [];
  return { title: lens.hint, lines };
}
