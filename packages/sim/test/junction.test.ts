import { expect, test } from 'vitest';
import {
  applyCommand, autoConnect, deserialize, junctionCargo, linesOf, lineProblem, linksOf, openJobs, orderedJobs, pieceAt, portViews, tick, reserveOf, serialize, UNIT,
} from '../src/index.ts';
import type { Axial, ChannelId, Command, SimState } from '../src/index.ts';
import { banked, base, inFrom, ownAll, play, reasonFor, researched, run, settle, turned, units } from './helpers.ts';

// Junctions, where corridors join and split (D63)

const h = (q: number, r: number): Axial => ({ q, r });
const row = (from: Axial, count: number): Axial[] => Array.from({ length: count }, (_, i) => h(from.q + i, from.r));
const lay = (from: number, hexes: readonly Axial[], end: Axial | null, channel: ChannelId = 'solids'): Command =>
  ({ type: 'line', from, hexes, end, channel, staged: false });
const junction = (hex: Axial): Command => ({ type: 'build', kind: 'junction', hex });
const ends = (s: SimState) => s.corridors.map((c) => [c.from, c.to]);
const field = (...list: Parameters<typeof base>): SimState => {
  const s = ownAll(base(...list));
  const chunks = s.map.chunks.map((c) => ({ ...c, terrain: 'a'.repeat(64), deposits: '.'.repeat(64), seen: '1'.repeat(64) }));
  return { ...s, map: { ...s.map, chunks } };
};
const known = (...list: Parameters<typeof base>) => researched(field(...list), 'logistic-channel');
const all = (s: SimState, good: 'scrap' | 'metal' | 'slag') => s.structures.reduce((sum, x) => sum + (x.stock[good] ?? 0), 0);

test('1. a Junction has to be researched', () => {
  expect(reasonFor(field(['yard', h(0, 0), { metal: 50 }]), junction(h(1, 0)))).toBe('Research Logistic Channel first');
});

test('2. one on a laid piece splits the corridor in two, and it goes on running', () => {
  const start = settle(play(known(['yard', h(-4, 0), { scrap: 100 }], ['yard', h(2, 0)], ['yard', h(0, -3), { metal: 9 }]), lay(1, row(h(-3, 0), 5), h(2, 0))));
  expect(ends(start)).toEqual([[1, 2]]);
  const ordered = play(start, junction(h(-1, 0)));
  const id = ordered.jobs[0]!.id;
  // Until it stands, the corridor runs. What is ordered next counts on the two halves already.
  expect(ends(ordered)).toEqual([[1, 2]]);
  expect(linksOf(ordered, orderedJobs(ordered)).map((l) => [l.from, l.to])).toEqual([[1, id], [id, 2]]);
  const s = settle(ordered);
  expect(ends(s)).toEqual([[1, id], [id, 2]]);
  expect(s.corridors.map((c) => c.pieces.length)).toEqual([2, 2]);
  expect(pieceAt(s, h(-1, 0))).toBeUndefined();
  expect(linesOf(s).map((l) => lineProblem(s, l))).toEqual([undefined, undefined]);
  const later = run(s, 100);
  expect(units(later, 2, 'scrap')).toBeGreaterThan(units(s, 2, 'scrap') + 12);
  expect(all(later, 'scrap')).toBe(all(s, 'scrap'));
});

test('3. on a corridor of one piece it touches both buildings, and stays joined to them', () => {
  const s = settle(play(known(['yard', h(-1, 0), { scrap: 100 }], ['yard', h(1, 0)], ['yard', h(0, -3), { metal: 9 }]), lay(1, [h(0, 0)], h(1, 0))));
  const cut = settle(play(s, { type: 'place', kind: 'junction', hex: h(0, 0), facing: 0, connect: true }));
  const id = cut.structures.at(-1)!.id;
  expect(ends(cut)).toEqual([[1, id], [id, 2]]);
  expect(cut.pieces).toEqual([]);
  expect(cut.corridors.every((c) => c.pieces.length === 0)).toBe(true);
  expect(units(run(cut, 100), 2, 'scrap')).toBeGreaterThan(units(cut, 2, 'scrap') + 12);
});

/** Yards west of a Junction at the middle give to it, and those east of it take from it. */
const cross = (...list: Parameters<typeof base>) => {
  const s = known(['junction', h(0, 0)], ...list);
  return settle(play(s, ...list.map(([, hex], i): Command => {
    const id = i + 2;
    const step = h(Math.sign(hex.q), Math.sign(hex.r));
    return hex.q < 0 || (hex.q === 0 && hex.r < 0) ? lay(id, [step], h(0, 0)) : lay(1, [step], hex);
  })));
};

test('4. it shares out evenly, and what one corridor cannot take goes to the others', () => {
  const s = cross(['yard', h(-2, 0), { scrap: 150 }], ['yard', h(2, 0)], ['yard', h(0, 2)]);
  const even = run(s, 400);
  const gain = (id: number) => even.structures[id - 1]!.stock.scrap! - s.structures[id - 1]!.stock.scrap!;
  expect(Math.abs(gain(3) - gain(4))).toBeLessThanOrEqual(200);
  expect(gain(3)).toBeGreaterThan(28 * UNIT);

  const full = run({ ...s, structures: s.structures.map((x) => (x.id === 3 ? { ...x, stores: 'metal' as const } : x)) }, 100);
  expect(full.corridors.find((c) => c.to === 4)!.flow).toBe(1500);
});

test('5. it joins corridors, up to what the one that leads on carries, and loses nothing', () => {
  const s = cross(['yard', h(-2, 0), { scrap: 150 }], ['yard', h(0, -2), { scrap: 150 }], ['yard', h(2, 0)]);
  const [soon, later] = [run(s, 300), run(s, 500)];
  expect(later.corridors.map((c) => c.flow)).toEqual([750, 750, 1500]);
  expect(all(later, 'scrap')).toBe(all(s, 'scrap'));
  const given = [1, 2].map((i) => soon.structures[i]!.stock.scrap! - later.structures[i]!.stock.scrap!);
  expect(given[0]).toBe(given[1]);
});

test('6. Trunks run through it at their full rate', () => {
  const s = cross(['yard', h(-2, 0), { scrap: 200 }], ['yard', h(2, 0)]);
  const fast = { ...s, pieces: s.pieces.map((p) => ({ ...p, tier: 2 })), corridors: s.corridors.map((c) => ({ ...c, tier: 2 })) };
  expect(run(fast, 20).corridors.map((c) => c.flow)).toEqual([10_000, 10_000]);
});

test('7. it carries one kind of cargo, set by its first corridor, and a line laid for another takes that', () => {
  const start = turned(known(['junction', h(0, 0)], ['processor', h(2, 0)], ['smelter', h(-3, 0)], ['yard', h(0, -2), { scrap: 20 }]), 3, inFrom(3));
  expect(junctionCargo(start, 1)).toBeUndefined();
  const s = settle(play(start, lay(1, [h(1, 0)], h(2, 0), 'waste')));
  expect(junctionCargo(s, 1)).toBe('waste');
  expect(reasonFor(s, lay(4, [h(0, -1)], h(0, 0)))).toBe('Junction (0,0) carries Waste. A Junction carries one kind of cargo');
  // Laid open for goods, up to the Junction: it becomes waste there.
  const open = settle(play(s, lay(3, row(h(-2, 0), 2), null)));
  expect(open.corridors.map((c) => [c.from, c.to, c.channel])).toEqual([[1, 2, 'waste'], [3, 1, 'waste']]);
});

test('8. an Extractor still gives to one corridor only, but a Junction can split that one', () => {
  const start = known(['extractor', h(-2, 0)], ['yard', h(2, 0), { metal: 9 }], ['depot', h(0, 2)], ['junction', h(0, 0)]);
  const s = settle(play(turned(start, 1, inFrom(0) === 0 ? 0 : [0, 1, 2, 3, 4, 5].find((f) => applyCommand(turned(start, 1, f), lay(1, [h(-1, 0)], h(0, 0))).ok)!),
    lay(1, [h(-1, 0)], h(0, 0)), lay(4, [h(0, 1)], h(0, 2))));
  expect(ends(s)).toEqual([[1, 4], [4, 3]]);
  expect(reasonFor(s, lay(1, [h(-2, 1), h(-1, 1)], h(0, 1)))).toMatch(/gives to one building only/);
});

test('9. storage keeps its reserve from a depot behind Junctions', () => {
  const start = banked(known(['yard', h(-2, 0), { metal: 40 }], ['junction', h(0, 0)], ['junction', h(2, 0)], ['depot', h(4, 0)]), 0);
  const s = settle(play(start, lay(1, [h(-1, 0)], h(0, 0)), lay(2, [h(1, 0)], h(2, 0)), lay(3, [h(3, 0)], h(4, 0))));
  expect(units(run(s, 2000), 1, 'metal')).toBe(Math.min(40, reserveOf('metal')));
});

test('10. beside storage it waits for the player, beside a processor and an extractor it joins by itself', () => {
  const s = known(['yard', h(-1, 0), { metal: 9 }], ['processor', h(1, 0)]);
  const { links, skipped } = autoConnect(s, { type: 'build', kind: 'junction', hex: h(0, 0) });
  expect(links.map((l) => l.neighbor)).toEqual([2]);
  expect(skipped).toEqual([{ neighbor: 1, reason: 'Goods could go either way. Link it yourself' }]);
});

test('11. nothing else goes on a corridor, it cannot be moved onto one, and one on a hex is enough', () => {
  const s = settle(play(known(['yard', h(-4, 0), { scrap: 99 }], ['yard', h(0, 0)], ['yard', h(0, -3), { metal: 9 }], ['junction', h(3, 0)]), lay(1, row(h(-3, 0), 3), h(0, 0))));
  expect(reasonFor(s, { type: 'build', kind: 'yard', hex: h(-2, 0) })).toMatch(/^A corridor lies here/);
  expect(reasonFor(s, { type: 'relocate', structure: 4, hex: h(-2, 0) })).toMatch(/^A corridor lies here/);
  expect(reasonFor(play(s, junction(h(-2, 0))), junction(h(-2, 0)))).toBe('This hex is taken');
});

test('12. cancelled or lost under way, the corridor stays whole', () => {
  const s = settle(play(known(['yard', h(-4, 0), { scrap: 99 }], ['yard', h(0, 0)], ['yard', h(0, -3), { metal: 9 }]), lay(1, row(h(-3, 0), 3), h(0, 0))));
  const ordered = play(s, junction(h(-2, 0)));
  expect(play(ordered, { type: 'cancel', job: openJobs(ordered)[0]!.id }).corridors).toEqual(s.corridors);
  // The corridor went while the bot was on its way: the Junction still gets built.
  const gone = settle(play(ordered, { type: 'unlink', corridor: s.corridors[0]!.id }));
  expect(gone.structures.at(-1)!.kind).toBe('junction');
  expect(gone.corridors).toEqual([]);
});

test('13. it can be saved, and with Waste in it, it cannot be removed', () => {
  const s = cross(['yard', h(-2, 0), { scrap: 50 }], ['yard', h(2, 0)]);
  expect(deserialize(serialize(s, 7)).state).toEqual(s);
  const dirty = known(['junction', h(0, 0), { slag: 3 }], ['yard', h(2, 0)]);
  expect(reasonFor(dirty, { type: 'remove', structure: 1 })).toMatch(/^Must be empty of Waste/);
  expect(play(s, { type: 'remove', structure: 1 }).corridors).toEqual([]);
});

test('14. a line that runs into the side of a corridor says what joins them', () => {
  const s = settle(play(known(['yard', h(-3, 0), { scrap: 50 }], ['yard', h(3, 0)], ['yard', h(0, -3), { scrap: 9 }]), lay(1, row(h(-2, 0), 5), h(3, 0))));
  expect(reasonFor(s, lay(3, [h(0, -2), h(0, -1)], h(0, 0)))).toBe('That corridor takes nothing in on that side. Build a Junction on it to join them');
});

test('15. however little moves, the corridor in and the one out both say so, each on its own port at both ends', () => {
  const s = cross(['yard', h(-2, 0)], ['yard', h(2, 0)]);
  const [into, out] = s.corridors;
  const drop = { ...s, structures: s.structures.map((x) => (x.id === 2 ? { ...x, stock: { ...x.stock, scrap: 5 } } : x)) };
  const first = tick(drop, 100, 7);
  expect(first.corridors.map((c) => c.flow)).toEqual([1, 0]);
  expect(tick(first, 100, 7).corridors.map((c) => c.flow)).toEqual([0, 1]);
  const portsAt = (id: number) => portViews(s, id).flatMap((p) => (p && p.links.length > 0 ? [[p.way, ...p.links]] : []));
  expect(portsAt(1)).toHaveLength(2);
  expect(portsAt(1)).toEqual(expect.arrayContaining([['in', into!.id], ['out', out!.id]]));
  expect([portsAt(2), portsAt(3)]).toEqual([[['out', into!.id]], [['in', out!.id]]]);
});
