import { expect, test } from 'vitest';
import {
  crosses, deserialize, funds, resolveCrossings, serialize, UNIT,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { base, link, play, reasonFor, SEED, settle } from './helpers.ts';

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

const UNLINK = 'Unlink Salvage Extractor (1,0) → Grinder (-1,0) first';

test('a building on a corridor is refused until the corridor is unlinked', () => {
  const before = line();
  for (const kind of ['yard', 'depot', 'processor', 'smelter'] as const) {
    expect(reasonFor(before, build(kind, HOME))).toBe(UNLINK);
  }
  const s = settle(play(before, { type: 'unlink', corridor: 4 }, build('depot', HOME)));
  expect(s.structures.at(-1)).toMatchObject({ kind: 'depot', hex: HOME });
  expect(s.structures.some((x) => x.cutOff)).toBe(false);
  // Unlinking gives back all that was paid. The building costs what it always does.
  expect(funds(s)).toEqual({ scrap: 82 * UNIT, metal: 2 * UNIT + 1 });
});

test('a building cannot be moved onto a corridor either', () => {
  for (const goods of [{ metal: 5 }, { scrap: 5 }]) {
    const s = link(base(['yard', YARD, goods], ['extractor', EAST], ['smelter', WEST]), 2, 3);
    expect(reasonFor(s, { type: 'relocate', structure: 1, hex: HOME })).toBe(UNLINK);
  }
});

test('a corridor from an older save that runs through a building is cut, refunded and marked', () => {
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

test('every corridor through a building is cut, and the others stay', () => {
  const s = base(['yard', YARD, { scrap: 100 }], ['extractor', EAST], ['smelter', WEST], ['smelter', FAR], ['yard', HOME]);
  const three = link(link(link(s, 2, 3), 2, 4, 1), 2, 1);
  const paid = { ...three, corridors: three.corridors.map((c) => ({ ...c, paid: { scrap: 6 * UNIT } })) };
  const { state, cut } = resolveCrossings(paid);
  expect(cut).toBe(2);
  expect(ends(state)).toEqual([[2, 1]]);
  expect(funds(state).scrap).toBe(112 * UNIT);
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

test('a corridor that is only ordered keeps its way free too', () => {
  const s = base(['yard', YARD, { scrap: 100 }], ['extractor', EAST], ['smelter', WEST]);
  const ordered = play(s, { type: 'link', from: 2, to: 3 });
  for (const kind of ['yard', 'depot'] as const) {
    expect(reasonFor(ordered, build(kind, HOME))).toBe('Cancel the link Salvage Extractor (1,0) → Grinder (-1,0) first');
  }
});

test('a building that an older save was putting on a corridor cuts it, with a refund', () => {
  const before = line();
  const job = { id: 5, type: 'build', kind: 'yard', hex: HOME, staged: false, paid: { scrap: 20 * UNIT }, paidEu: 0, carried: 0, delivered: 20 * UNIT, remainingTicks: 5 } as const;
  const s = { ...before, nextId: 6, bots: [{ ...before.bots[0]!, hex: HOME, job }] };
  const { state } = deserialize(serialize(s, SEED));
  const done = settle(state);
  expect(ends(done)).toEqual([]);
  expect(done.structures.map((x) => x.cutOff)).toEqual([false, true, true, false]);
  expect(funds(done)).toEqual({ scrap: 102 * UNIT, metal: 2 * UNIT + 1 });
});
