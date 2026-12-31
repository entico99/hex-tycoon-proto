import { expect, test } from 'vitest';
import { deserialize, ecologyAt, powerGrids, serialize, structureById, UNIT,
} from '../src/index.ts';
import type { SimState, StructureKind } from '../src/index.ts';
import { networked, ownAll, play, reasonFor, run, SEED, settle, via, opened, seamed, inFrom, outTo } from './helpers.ts';

/** Two scrap fields come with every region. */
const SITES = {
  extractor: { q: 1, r: 0 }, second: { q: 0, r: 1 }, smelter: { q: 0, r: 0 }, depot: { q: -1, r: 0 },
  focus: { q: 2, r: 0 }, pylon: { q: 0, r: 2 }, pump: { q: -2, r: 3 }, recycler: { q: -1, r: 2 },
  wetland: { q: -2, r: 4 }, bin: { q: -1, r: 3 },
} as const;
type Site = keyof typeof SITES;

/** A base with all five channels, built only through commands. */
function fiveChannels(): { state: SimState; id: (site: Site | 'yard') => number } {
  const start = networked(seamed(ownAll(opened(SEED)), SITES.focus));
  const rich = {
    ...start,
    structures: start.structures.map((s) => ({ ...s, stock: { ...s.stock, scrap: 200 * UNIT, metal: 60 * UNIT } })),
  };
  const kinds: Partial<Record<Site, StructureKind>> = { second: 'extractor', bin: 'yard' };
  // The Grinder takes in from the south-east, the Recycler from the north-west.
  const facings: Partial<Record<Site, number>> = { smelter: inFrom(5), recycler: 2, extractor: outTo(3), second: outTo(2) };
  const sites = Object.keys(SITES) as Site[];
  let state = settle(play(rich, ...sites.map((site) => (
    { type: 'build', kind: kinds[site] ?? (site as StructureKind), hex: SITES[site], facing: facings[site] ?? 0 } as const
  ))));
  const id = (site: Site | 'yard') =>
    site === 'yard' ? 1 : state.structures.find((s) => s.hex.q === SITES[site].q && s.hex.r === SITES[site].r)!.id;
  const links: [Site | 'yard', Site | 'yard'][] = [
    ['extractor', 'smelter'], ['second', 'smelter'], ['smelter', 'depot'],
    ['pump', 'recycler'], ['pump', 'wetland'], ['yard', 'depot'], ['recycler', 'bin'],
  ];
  state = settle(play(
    state, ...links.map(([from, to]) => ({ type: 'link', from: id(from), to: id(to) } as const)),
    via(id('smelter'), [{ q: -1, r: 1 }], SITES.recycler, 'waste'),
  ));
  return { state, id };
}

const LONG = 10_000;

test('all five channels run together, and the loop holds for 10,000 ticks', () => {
  const { state, id } = fiveChannels();
  expect(new Set(state.corridors.map((c) => c.channel))).toEqual(new Set(['solids', 'waste', 'fluids']));
  const grid = powerGrids(state.structures);
  expect(grid).toHaveLength(1);
  const s = run(state, LONG);
  const at = (site: Site) => structureById(s, id(site))!;
  // The recycler keeps the smelter clear of waste. Without one it would run at 20%.
  expect(at('recycler').speed).toBeGreaterThan(0);
  expect(at('smelter').venting).toBe(false);
  // The Focus makes 2.0. Users slow down, and none of them ever stops for want of power.
  expect(['running', 'spare-power']).toContain(at('focus').status);
  expect(ecologyAt(s, SITES.wetland)).toBeGreaterThan(ecologyAt(s, SITES.extractor));
  expect(ecologyAt(s, SITES.smelter)).toBeLessThan(50_000);
});

test('cutting the power brings the waste back, and nothing is lost for good', () => {
  const { state, id } = fiveChannels();
  // Its Components go to a yard that no depot empties, to pay for the next one.
  const spare = { ...structureById(state, 1)!, id: state.nextId, hex: { q: 0, r: 3 }, stores: 'metal' as const, stock: { scrap: 0, metal: 5 * UNIT } };
  const saved = { ...state, nextId: state.nextId + 1, structures: [...state.structures, spare] };
  const dark = run(play(saved, { type: 'remove', structure: id('pylon') }), 6000);
  const smelter = structureById(dark, id('smelter'))!;
  expect(structureById(dark, id('recycler'))).toMatchObject({ status: 'off-grid', speed: 0 });
  expect(smelter).toMatchObject({ status: 'waste-full', venting: true });
  expect(smelter.speed).toBeGreaterThan(0);
  const pylon = { type: 'build', kind: 'pylon', hex: SITES.pylon } as const;
  expect(structureById(run(settle(play(dark, pylon)), 3000), id('smelter'))!.venting).toBe(false);
});

test('the Phase 1 rules still hold in a base with five channels', () => {
  const { state, id } = fiveChannels();
  const s = run(state, LONG);
  // Depots leave the last 30 scrap alone, and only solid goods become EU.
  expect(structureById(s, 1)!.stock.scrap).toBe(30 * UNIT);
  expect(s.expansion.bankedEu).toBeGreaterThan(0);
  for (const from of ['pump', 'focus'] as const) {
    expect(reasonFor(s, { type: 'link', from: id(from), to: id('depot') })).toBe('Exploration Depot takes nothing from here');
  }
  const toDepot = s.corridors.filter((c) => c.to === id('depot'));
  expect(toDepot.map((c) => c.channel)).toEqual(['solids', 'solids']);
  // Land is paid from the bank alone, never with goods.
  const broke = { ...opened(SEED), structures: s.structures };
  expect(reasonFor(broke, { type: 'claim', hex: { q: 2, r: 0 } })).toMatch(/^Costs \d+ EU\. Missing: \d+ EU$/);
  const dirty = { ...s, structures: s.structures.map((x) => (x.id === id('smelter') ? { ...x, stock: { ...x.stock, slag: UNIT } } : x)) };
  expect(reasonFor(dirty, { type: 'remove', structure: id('smelter') })).toBe('Must be empty of Waste first');
});

test('replaying the same ticks after a load gives the same result, so catch-up can be added later', () => {
  const { state } = fiveChannels();
  const { state: loaded, seed } = deserialize(serialize(run(state, 3333), SEED));
  expect(run(loaded, 3333, seed)).toEqual(run(state, 6666));
});
