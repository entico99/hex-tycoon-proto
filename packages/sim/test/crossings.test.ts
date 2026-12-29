import { expect, test } from 'vitest';
import {
  crosses, deserialize, distance, funds, joinsAt, resolveCrossings, serialize, structureById, sumAmounts, UNIT,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { base, link, ownAll, play, reasonFor, run, SEED, settle, units } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const EAST = { q: 1, r: 0 };
const WEST = { q: -1, r: 0 };
const FAR = { q: -2, r: 0 };

const build = (kind: StructureKind, hex: Axial): Command => ({ type: 'build', kind, hex });
const ends = (s: SimState) => s.corridors.map((c) => [c.from, c.to]);
/** Yard 1 pays. Extractor 2 feeds smelter 3 across HOME, on a paid belt. */
const line = (tier = 1) => {
  const s = link(base(['yard', YARD, { scrap: 100 }], ['extractor', EAST], ['smelter', WEST]), 2, 3, tier);
  const paid = { scrap: 2 * UNIT, metal: 2 * UNIT + 1 };
  return { ...s, corridors: s.corridors.map((c) => ({ ...c, paid })) };
};

test('a corridor crosses the hexes under its line, not those it only touches', () => {
  expect(crosses(EAST, WEST, HOME)).toBe(true);
  expect(crosses(EAST, WEST, EAST)).toBe(false);
  expect(crosses(EAST, WEST, FAR)).toBe(false);
  // Between two neighbours of neighbours the line follows an edge.
  const across = { q: 1, r: 1 };
  expect([EAST, { q: 0, r: 1 }].map((h) => crosses(HOME, across, h))).toEqual([false, false]);
  expect([{ q: 1, r: 0 }, { q: 1, r: 1 }, { q: 0, r: 1 }, { q: 2, r: 0 }].map((h) => crosses(HOME, { q: 2, r: 1 }, h)))
    .toEqual([true, true, false, false]);
  for (const to of [{ q: 3, r: -1 }, { q: -2, r: 5 }, { q: 4, r: 4 }]) {
    for (let q = -6; q <= 6; q++) {
      for (let r = -6; r <= 6; r++) expect(crosses(HOME, to, { q, r })).toBe(crosses(to, HOME, { q, r }));
    }
  }
});

test('a yard built on a corridor joins it: same direction, same tier, nothing paid twice', () => {
  const before = line();
  expect(joinsAt(before, HOME)).toBe(1);
  const s = settle(play(before, build('yard', HOME)));
  const yard = s.structures.at(-1)!;
  expect(ends(s)).toEqual([[2, yard.id], [yard.id, 3]]);
  expect(s.corridors.map((c) => c.tier)).toEqual([1, 1]);
  expect(s.corridors[0]!.id).toBe(before.corridors[0]!.id);
  expect(sumAmounts(...s.corridors.map((c) => c.paid))).toEqual(before.corridors[0]!.paid);
  expect(Math.floor(funds(s).scrap! / UNIT)).toBe(80); // the new yard already got a little
  expect(s.structures.some((x) => x.cutOff)).toBe(false);

  const later = run(s, 100);
  expect(structureById(later, yard.id)!.stores).toBe('scrap');
  expect(units(later, 3, 'metal')).toBeGreaterThan(0);
});

const UNLINK = 'Unlink Salvage Extractor (1,0) → Basic Smelter (-1,0) first';

test('a building that cannot pass the goods on is refused until the corridor is unlinked', () => {
  const before = line();
  for (const kind of ['depot', 'processor', 'smelter'] as const) {
    expect(reasonFor(before, build(kind, HOME))).toBe(UNLINK);
  }
  const s = settle(play(before, { type: 'unlink', corridor: 4 }, build('depot', HOME)));
  expect(s.structures.at(-1)).toMatchObject({ kind: 'depot', hex: HOME });
  expect(s.structures.some((x) => x.cutOff)).toBe(false);
});

test('a yard that stores another good cannot be moved onto the corridor', () => {
  const s = link(base(['yard', YARD, { metal: 5 }], ['extractor', EAST], ['smelter', WEST]), 2, 3);
  expect(reasonFor(s, { type: 'relocate', structure: 1, hex: HOME })).toBe(UNLINK);
});

test('a yard that settles on another good while a building goes up loses no corridor', () => {
  const start = link(base(['yard', YARD, { scrap: 100 }], ['extractor', EAST], ['yard', WEST]), 2, 3);
  const s = settle(play(start, build('smelter', HOME)));
  // The new smelter makes metal, but WEST took scrap in the meantime.
  expect(ends(s)).toEqual([[2, 5], [5, 3]]);
  expect(run(s, 50).corridors[1]).toMatchObject({ status: 'filtered', flow: 0 });
});

test('a corridor from an older save that cannot be joined is cut, refunded and marked', () => {
  const before = play(line(), { type: 'upgrade', corridor: 4, staged: true });
  const depot = base(['depot', HOME]).structures[0]!;
  const { state: s, cut } = resolveCrossings({ ...before, nextId: 10, structures: [...before.structures, { ...depot, id: 9 }] });
  expect(cut).toBe(1);
  expect(s.corridors).toEqual([]);
  expect(funds(s)).toEqual({ scrap: 102 * UNIT, metal: 2 * UNIT + 1 });
  expect(s.structures.map((x) => x.cutOff)).toEqual([false, true, true, false]);

  // Linking an end again, or dismissing it, takes the mark away.
  const linked = settle(play({ ...s, jobs: [] }, { type: 'link', from: 2, to: 9 }));
  expect(linked.structures.map((x) => x.cutOff)).toEqual([false, false, true, false]);
  const seen = play(linked, { type: 'dismiss', structure: 3 });
  expect(seen.structures.some((x) => x.cutOff)).toBe(false);
  expect(reasonFor(seen, { type: 'dismiss', structure: 3 })).toBe('Nothing was cut here');
});

test('several corridors over one hex are all handled, and a doubled one is merged and refunded', () => {
  const s = ownAll(base(
    ['yard', YARD, { scrap: 100 }], ['extractor', EAST], ['smelter', WEST], ['smelter', FAR],
  ));
  // FAR lies behind WEST, so that corridor could not be ordered. A loaded save may still have it.
  const two = link(link(s, 2, 3), 2, 4, 1);
  const paid = { ...two, corridors: two.corridors.map((c) => ({ ...c, paid: { scrap: 6 * UNIT } })) };
  const done = settle(play(paid, build('yard', HOME)));
  const yard = done.structures.at(-1)!.id;
  // WEST makes metal, which FAR does not take, so the rest of the long corridor is cut there.
  expect(ends(done)).toEqual([[2, yard], [yard, 3]]);
  expect(done.corridors.map((c) => c.tier)).toEqual([1, 0]);
  const held = sumAmounts(funds(done), ...done.corridors.map((c) => c.paid), done.structures.at(-1)!.paid);
  expect(Math.floor(held.scrap! / UNIT)).toBe(112);
});

test('a new corridor, or a move, cannot run over a building that is there or planned', () => {
  const s = base(['yard', YARD, { scrap: 100 }], ['extractor', EAST], ['smelter', WEST]);
  const order = { type: 'link', from: 2, to: 3 } as const;
  expect(reasonFor(play(s, build('depot', HOME)), order)).toBe('Exploration Depot is in the way');
  expect(reasonFor(settle(play(s, build('depot', HOME))), order)).toBe('Exploration Depot is in the way');

  const linked = link(base(['yard', HOME, { scrap: 100 }], ['extractor', EAST], ['smelter', { q: 0, r: 1 }]), 2, 3);
  expect(reasonFor(linked, { type: 'relocate', structure: 3, hex: WEST }))
    .toBe('Storage Yard would be in the way of a corridor');
});

test('a corridor that is only ordered is joined too, whichever is done first', () => {
  const s = base(['yard', YARD, { scrap: 100 }], ['extractor', EAST], ['smelter', WEST]);
  const ordered = play(s, { type: 'link', from: 2, to: 3 });
  expect(joinsAt(ordered, HOME)).toBe(1);
  expect(reasonFor(ordered, build('depot', HOME))).toBe('Cancel the link Salvage Extractor (1,0) → Basic Smelter (-1,0) first');
  const both = play(ordered, build('yard', HOME));
  for (const plan of [both, play(both, { type: 'prioritize', job: both.jobs[1]!.id })]) {
    const done = settle(plan);
    expect(ends(done)).toEqual([[2, 5], [5, 3]]);
    expect(sumAmounts(...done.corridors.map((c) => c.paid)).scrap).toBe(distance(EAST, WEST) * UNIT);
  }
});

test('joined corridors survive a save, and the game goes on the same', () => {
  const s = settle(play(line(), build('yard', HOME)));
  const { state } = deserialize(serialize(s, SEED));
  expect(state).toEqual(s);
  expect(run(state, 300)).toEqual(run(s, 300));
});
