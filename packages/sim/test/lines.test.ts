import { expect, test } from 'vitest';
import {
  add, applyCommand, captureBlueprint, checkLine, CORRIDOR_TIERS, deserialize, DIRECTIONS, distance, hexesOf, linesOf, lineProblem,
  nextShape, openJobs, PIECE_SHAPES, pieceAt, serialize, shapeOf, survey, tick, turnBend, UNIT, portsOf,
} from '../src/index.ts';
import type { Axial, ChannelId, Command, SimState, StructureKind } from '../src/index.ts';
import { banked, base, facing, ownAll, play, reasonFor, run, SEED, settle, turned, units, researched, aimed, inFrom, takesAt } from './helpers.ts';

// Corridor pieces on the hex grid (D42)

const h = (q: number, r: number): Axial => ({ q, r });
/** `count` hexes in a row to the south-east. */
const row = (from: Axial, count: number): Axial[] => Array.from({ length: count }, (_, i) => h(from.q + i, from.r));
const lay = (from: number, hexes: readonly Axial[], end: Axial | null, channel: ChannelId = 'solids', staged = false): Command =>
  ({ type: 'line', from, hexes, end, channel, staged });
const ends = (s: SimState) => s.corridors.map((c) => [c.from, c.to]);
const total = (s: SimState) => s.structures.reduce((sum, x) => sum + (x.stock.scrap ?? 0), 0);
const piece = (s: SimState, hex: Axial) => pieceAt(s, hex)!;
/** All land dry, seen and claimed, so that only what a test puts there matters. */
const field = (...list: Parameters<typeof base>): SimState => {
  const s = ownAll(base(...list));
  const chunks = s.map.chunks.map((c) => ({ ...c, terrain: 'a'.repeat(64), deposits: '.'.repeat(64), seen: '1'.repeat(64) }));
  return { ...s, map: { ...s.map, chunks } };
};
const problems = (s: SimState) => linesOf(s).map((l) => lineProblem(s, l));

test('1. every shape has one IN and one OUT side in all six rotations, and the steps reach all of them', () => {
  const seen = new Set<string>();
  let bend = { in: 3, out: 0 };
  for (const shape of PIECE_SHAPES) {
    expect(shapeOf(bend)).toBe(shape);
    for (let i = 0; i < 6; i++) {
      expect(bend.in).not.toBe(bend.out);
      expect(shapeOf(bend)).toBe(shape);
      seen.add(`${bend.in}>${bend.out}`);
      bend = turnBend(bend);
    }
    bend = nextShape(bend);
  }
  expect(seen.size).toBe(18);
  expect(bend).toEqual({ in: 3, out: 0 });
});

test('no order turns a corridor by more than 60 degrees on one hex (D64)', () => {
  const start = field(['yard', h(-2, 0), { scrap: 100 }], ['yard', h(0, -2)]);
  const sharp = 'A corridor turns by 60° at most on one hex. Take two hexes for a sharper turn';
  // (-2,1) and (-1,0) both touch the yard and each other.
  expect(reasonFor(start, lay(1, [h(-2, 1), h(-1, 0), h(0, -1)], h(0, -2)))).toBe(sharp);
  expect(reasonFor(start, { type: 'lay', hex: h(0, 0), in: 3, out: 2, channel: 'solids' })).toBe(sharp);
  const one = settle(play(start, lay(1, [h(-1, 0)], null)));
  const { id } = piece(one, h(-1, 0));
  expect(reasonFor(one, { type: 'reshape', piece: id, in: 3, out: 4, channel: 'solids' })).toBe(sharp);
  expect(reasonFor(one, lay(id, [h(-1, -1)], null))).toBe(sharp);
  // Two hexes make the same turn.
  expect(applyCommand(one, lay(id, [h(0, -1)], h(0, -2))).ok).toBe(true);
  // One from an older game goes on working, and can change its shape.
  const old = { ...one, pieces: one.pieces.map((p) => ({ ...p, out: 2 })) };
  expect(shapeOf(old.pieces[0]!)).toBeUndefined();
  expect(nextShape(old.pieces[0]!)).toEqual({ in: 3, out: 0 });
  expect(applyCommand(old, { type: 'reshape', piece: id, in: 3, out: 2, channel: 'waste' }).ok).toBe(true);
});

test('2. goods arrive at the same rate over 1, 3 and 8 pieces', () => {
  const arrived = [1, 3, 8].map((n) => {
    const start = field(['yard', h(-4, 0), { scrap: 200 }], ['smelter', h(n - 3, 0)]);
    const s = settle(play(turned(start, 2, 2), lay(1, row(h(-3, 0), n), h(n - 3, 0))));
    expect(s.pieces).toHaveLength(n);
    expect(s.corridors).toMatchObject([{ from: 1, to: 2, tier: 0, pieces: s.pieces.map((p) => p.id) }]);
    const from = units(s, 1, 'scrap');
    return from - units(run(s, 50), 1, 'scrap');
  });
  expect(arrived[0]).toBeGreaterThan(5);
  expect(arrived).toEqual([arrived[0], arrived[0], arrived[0]]);
});

test('3. a line with a gap, or a piece turned wrong, carries nothing and names the open end', () => {
  const start = field(['yard', h(-4, 0), { scrap: 100 }], ['yard', h(0, 0)]);
  const whole = settle(play(start, lay(1, row(h(-3, 0), 3), h(0, 0))));
  expect(problems(whole)).toEqual([undefined]);
  const wrong = play(whole, { type: 'reshape', piece: piece(whole, h(-2, 0)).id, in: 3, out: 1, channel: 'solids' });
  const gap = play(whole, { type: 'lift', pieces: [piece(whole, h(-2, 0)).id] });
  for (const s of [wrong, gap]) {
    expect(s.corridors).toEqual([]);
    expect(units(run(s, 50), 2, 'scrap')).toBe(units(whole, 2, 'scrap'));
  }
  expect(problems(wrong)).toEqual([
    'Open at (-2,0): nothing fits its OUT side, North-east', 'Open at (-1,0): nothing fits its IN side, North-west',
  ]);
  expect(problems(gap)).toEqual([
    'Open at (-3,0): nothing fits its OUT side, South-east', 'Open at (-1,0): nothing fits its IN side, North-west',
  ]);
});

test('4. a second line into a piece in use is refused, or stays open, and never merges', () => {
  const start = field(['yard', h(-4, 0), { scrap: 100 }], ['yard', h(0, 0)], ['yard', h(-1, -2), { scrap: 100 }]);
  const s = settle(play(start, lay(1, row(h(-3, 0), 3), h(0, 0))));
  const side = h(-1, -1);
  expect(reasonFor(s, lay(3, [side], h(-1, 0)))).toBe('That corridor takes nothing in on that side. Build a Junction on it to join them');
  const open = settle(play(s, { type: 'lay', hex: side, in: 2, out: 5, channel: 'solids' }));
  expect(ends(open)).toEqual([[1, 2]]);
  expect(units(run(open, 50), 3, 'scrap')).toBe(100);
});

test('5. a piece on water, in fog, on unclaimed land or on a building is refused, with the reason', () => {
  const s = banked(base(['yard', h(0, -1)]), 0);
  const at = (hex: Axial): Command => ({ type: 'lay', hex, in: 3, out: 0, channel: 'solids' });
  expect(reasonFor(s, at(h(-2, 1)))).toBe('Corridors cannot cross Water');
  const fog = hexesOf(s.map).find((x) => survey(s.map, x).kind === 'fog')!;
  expect(reasonFor(s, at(fog))).toBe('Not explored yet');
  expect(reasonFor(s, at(h(2, 0)))).toBe('Claim this hex first');
  expect(reasonFor(s, at(h(0, -1)))).toBe('This hex is taken');
  expect(reasonFor(s, at(h(99, 0)))).toBe('Outside the region');
  expect(reasonFor(s, { type: 'lay', hex: h(0, 0), in: 2, out: 2, channel: 'solids' })).toBe('IN and OUT need two different sides');
});

test('6. nothing is built on a piece, or moved there, until it is removed', () => {
  const s = settle(play(field(['yard', h(-4, 0), { scrap: 100 }], ['yard', h(0, 0)]), lay(1, row(h(-3, 0), 3), h(0, 0))));
  const build = { type: 'build', kind: 'yard', hex: h(-2, 0) } as const;
  const taken = 'A corridor lies here. Remove that piece first';
  expect(reasonFor(s, build)).toBe(taken);
  expect(reasonFor(s, { type: 'relocate', structure: 2, hex: h(-2, 0) })).toBe(taken);
  expect(reasonFor(s, { type: 'lay', hex: h(-2, 0), in: 2, out: 5, channel: 'solids' })).toBe(taken);
  const free = play(s, { type: 'lift', pieces: [piece(s, h(-2, 0)).id] });
  expect(applyCommand(free, build).ok).toBe(true);
  // An ordered piece holds its hex too.
  const ordered = play(field(['yard', h(-4, 0), { scrap: 100 }]), { type: 'lay', hex: h(-2, 0), in: 3, out: 0, channel: 'solids' });
  expect(reasonFor(ordered, build)).toBe('This hex is taken');
});

test('7. pieces are free, and the robot builds them over claimed land', () => {
  const start = banked(field(['yard', h(-4, 0)], ['yard', h(0, 0)]), 0);
  const ordered = play(start, lay(1, row(h(-3, 0), 3), h(0, 0)));
  expect(ordered.jobs).toMatchObject([{ type: 'lay', paid: {} }, { type: 'lay', paid: {} }, { type: 'lay', paid: {} }]);
  expect(ordered.pieces).toEqual([]);
  const s = settle(ordered);
  expect(s.pieces).toHaveLength(3);
  expect(total(s)).toBe(0);
  const chunks = start.map.chunks.map((c) => ({ ...c, claimed: '0'.repeat(64) }));
  const unclaimed = { ...start, map: { ...start.map, chunks } };
  expect(reasonFor(unclaimed, lay(1, row(h(-3, 0), 3), h(0, 0)))).toBe('Claim this hex first');
});

test('8. removing a middle piece stops the flow at once and loses nothing, and putting it back restarts it', () => {
  const s = run(settle(play(field(['yard', h(-4, 0), { scrap: 200 }], ['yard', h(0, 0)]), lay(1, row(h(-3, 0), 3), h(0, 0)))), 20);
  const cut = play(s, { type: 'lift', pieces: [piece(s, h(-2, 0)).id] });
  expect(cut.corridors).toEqual([]);
  expect(total(cut)).toBe(200 * UNIT);
  expect(run(cut, 50).structures.map((x) => x.stock)).toEqual(cut.structures.map((x) => x.stock));
  const again = settle(play(cut, { type: 'lay', hex: h(-2, 0), in: 3, out: 0, channel: 'solids' }));
  expect(ends(again)).toEqual([[1, 2]]);
  expect(units(run(again, 50), 2, 'scrap')).toBeGreaterThan(units(cut, 2, 'scrap'));
  expect(total(run(again, 50))).toBe(200 * UNIT);
});

test('9. one upgrade lifts the whole line, and a Haul piece added later sets the speed', () => {
  let s = settle(play(researched(field(['yard', h(-4, 0), { scrap: 200 }], ['yard', h(0, 0)]), 'logistic-channel'), lay(1, row(h(-3, 0), 3), h(0, 0))));
  s = settle(play(s, { type: 'upgrade', corridor: s.corridors[0]!.id }));
  expect(s.pieces.map((p) => p.tier)).toEqual([1, 1, 1]);
  expect(run(s, 1).corridors[0]).toMatchObject({ tier: 1, flow: CORRIDOR_TIERS[1]!.capacity });
  s = play(s, { type: 'lift', pieces: [piece(s, h(-2, 0)).id] });
  s = settle(play(s, { type: 'lay', hex: h(-2, 0), in: 3, out: 0, channel: 'solids' }));
  expect(run(s, 1).corridors[0]).toMatchObject({ tier: 0, flow: CORRIDOR_TIERS[0]!.capacity });
  s = settle(play(s, { type: 'upgrade', corridor: s.corridors[0]!.id }));
  expect(s.pieces.map((p) => p.tier)).toEqual([1, 1, 1]);
});

test('an upgrade goes when its line opens', () => {
  const s = settle(play(researched(field(['yard', h(-4, 0)], ['yard', h(0, 0)]), 'logistic-channel'), lay(1, row(h(-3, 0), 3), h(0, 0))));
  const ordered = play(s, { type: 'upgrade', corridor: s.corridors[0]!.id });
  for (const now of [ordered, run(ordered, 3)]) {
    expect(openJobs(now)).toHaveLength(1);
    expect(openJobs(play(now, { type: 'lift', pieces: [s.pieces[0]!.id] }))).toEqual([]);
  }
});

test('10. an Extractor that gives to a building already gets no second line', () => {
  const s = aimed(play(field(['yard', h(0, -1)], ['extractor', h(0, 0)], ['yard', h(3, 0)]), { type: 'link', from: 2, to: 1 }), 2, h(1, 0));
  expect(reasonFor(s, lay(2, [h(1, 0), h(2, 0)], h(3, 0)))).toMatch(/gives to one building only/);
  expect(reasonFor(s, lay(2, [h(1, 0)], null))).toMatch(/gives to one building only/);
  // Laid piece by piece it stays open.
  const open = settle(play(s, ...row(h(1, 0), 2).map((hex): Command => ({ type: 'lay', hex, in: 3, out: 0, channel: 'solids' }))));
  expect(ends(open)).toEqual([[2, 1]]);
  expect(problems(open)[0]).toMatch(/gives to one building only/);
  // It joins by itself once the first one is gone.
  expect(ends(play(open, { type: 'unlink', corridor: open.corridors[0]!.id }))).toEqual([[2, 3]]);
});

test('11. a yard for another good, a forced side and a wrong Grinder side are refused by name', () => {
  const s = field(['yard', h(-3, 0), { scrap: 100 }], ['yard', h(0, 0), { metal: 5 }], ['smelter', h(-3, 3)]);
  expect(reasonFor(s, lay(1, row(h(-2, 0), 2), h(0, 0)))).toBe('This Storage Yard stores only Components');
  const forced = play({ ...s, structures: s.structures.map((x) => (x.id === 2 ? { ...x, stock: { scrap: 0, metal: 0 }, stores: null } : x)) },
    { type: 'side', structure: 2, side: 3, way: 'out' });
  expect(reasonFor(forced, lay(1, row(h(-2, 0), 2), h(0, 0)))).toBe('The North-west side of Storage Yard (0,0) is forced OUT');
  // Unturned, a Grinder takes in at the south-east, the north-east and the north.
  expect(reasonFor(s, lay(1, [h(-4, 1), h(-4, 2), h(-4, 3)], h(-3, 3)))).toBe('The North-west side of Grinder (-3,3) is OUT. Rotate it first');
  expect(reasonFor(s, lay(3, [h(-2, 3)], null))).toBe('The South-east side of Grinder (-3,3) is IN. Rotate it first');
  expect(reasonFor(s, lay(1, [h(-2, 0)], null, 'waste'))).toBe('Storage Yard gives nothing of that kind');
});

test('a line comes apart when the building at its end is turned away, joins again when it is turned back, and stops a forced side', () => {
  const s = settle(play(turned(field(['yard', h(-3, 0), { scrap: 100 }], ['smelter', h(0, 0)]), 2, 2), lay(1, row(h(-2, 0), 2), h(0, 0))));
  // The player has laid it, so it goes only if the player agrees (Q2-B, D62).
  const turn = { type: 'rotate', structure: 2, facing: inFrom(5) } as const;
  expect(reasonFor(s, turn)).toBe('It would break Storage Yard (-3,0) → Grinder (0,0). Unlink it first');
  const away = play(s, { ...turn, cut: true });
  expect(away.corridors).toEqual([]);
  // The pieces stay where they lie.
  expect(away.pieces).toEqual(s.pieces);
  expect(ends(play(away, { type: 'rotate', structure: 2, facing: inFrom(2) }))).toEqual([[1, 2]]);
  expect(reasonFor(s, { type: 'side', structure: 1, side: 0, way: 'in' })).toMatch(/would not fit its sides/);
  // Both ends use the very side that a piece lies at.
  const id = s.corridors[0]!.id;
  expect([portsOf(s, 1).byCorridor.get(id), portsOf(s, 2).byCorridor.get(id)]).toEqual([0, 3]);
});

test('12. Components and Waste on two lines from one Grinder never mix', () => {
  const start = field(['smelter', h(0, 0), { metal: 20, slag: 20 }], ['yard', h(-3, 0)], ['processor', h(-3, 3)]);
  const s = run(settle(play(facing(start, 3, takesAt(1)),
    lay(1, [h(-1, 0), h(-2, 0)], h(-3, 0)), lay(1, [h(-1, 1), h(-2, 2)], h(-3, 3), 'waste'),
  )), 100);
  expect(s.corridors.map((c) => [c.from, c.to, c.channel])).toEqual([[1, 2, 'solids'], [1, 3, 'waste']]);
  expect(units(s, 2, 'metal')).toBeGreaterThan(5);
  expect(units(s, 3, 'slag')).toBeGreaterThan(5);
  // A piece for Waste does not go on from one for Components.
  const mixed = play(s, { type: 'reshape', piece: piece(s, h(-2, 0)).id, in: 0, out: 3, channel: 'waste' });
  expect(ends(mixed)).toEqual([[1, 3]]);
});

test('13. a line back to its start and a ring carry nothing, and nothing hangs', () => {
  const yard = field(['yard', h(0, 0), { scrap: 100 }]);
  expect(reasonFor(yard, lay(1, [h(1, 0), h(2, -1), h(2, -2), h(1, -2), h(0, -1)], h(0, 0)))).toBe('Pick another structure');
  const hub = h(4, 0);
  const ring = DIRECTIONS.map((d) => add(hub, d));
  const s = settle(play(yard, ...ring.map((hex, i): Command => ({
    type: 'lay', hex, channel: 'solids',
    in: DIRECTIONS.findIndex((d) => distance(add(hex, d), ring[(i + 5) % 6]!) === 0),
    out: DIRECTIONS.findIndex((d) => distance(add(hex, d), ring[(i + 1) % 6]!) === 0),
  }))));
  expect(linesOf(s)).toMatchObject([{ isRing: true, from: null, to: null }]);
  expect(problems(s)).toEqual(['It runs in a circle, so it joins no buildings']);
  expect(run(s, 50).corridors).toEqual([]);
});

test('14. a building at the end of a line cannot move, and one that is removed leaves the line open', () => {
  const s = run(settle(play(field(['yard', h(-4, 0), { scrap: 200 }], ['yard', h(0, 0)]), lay(1, row(h(-3, 0), 3), h(0, 0)))), 20);
  expect(reasonFor(s, { type: 'relocate', structure: 2, hex: h(0, 2) })).toBe('It would break Storage Yard (-4,0) → Storage Yard (0,0). Unlink it first');
  const moved = play(s, { type: 'remove', structure: 2 });
  expect(moved.pieces).toEqual(s.pieces);
  expect(moved.corridors).toEqual([]);
  expect(problems(moved)).toEqual(['Open at (-1,0): nothing fits its OUT side, South-east']);
  expect(total(moved)).toBe(200 * UNIT);
  // It joins again when a building stands there.
  expect(ends(settle(play(moved, { type: 'build', kind: 'yard', hex: h(0, 0) })))).toEqual([[1, moved.nextId]]);
});

test('a move may keep bays that still meet, and may not pull them apart', () => {
  const start = play(field(['yard', h(0, 0), { scrap: 50 }], ['yard', h(1, 0)], ['yard', h(0, 1)]),
    { type: 'link', from: 1, to: 2 }, { type: 'link', from: 1, to: 3 });
  // (1,-1) still touches the first yard. (2,0) does not.
  expect(ends(settle(play(start, { type: 'relocate', structure: 2, hex: h(1, -1) })))).toEqual([[1, 2], [1, 3]]);
  expect(reasonFor(start, { type: 'relocate', structure: 2, hex: h(2, 0) })).toBe('It would break Storage Yard (0,0) → Storage Yard (1,0). Unlink it first');
});

test('15. a plan, its start, a cancel and a copied block treat pieces like buildings', () => {
  const start = field(['yard', h(-1, 0), { scrap: 100 }], ['yard', h(1, 0)]);
  const plan = play(start, lay(1, [h(0, 0)], h(1, 0), 'solids', true));
  expect(run(plan, 50).pieces).toEqual([]);
  expect(play(plan, { type: 'discard' }).jobs).toEqual([]);
  const s = settle(play(plan, { type: 'release' }));
  expect(ends(s)).toEqual([[1, 2]]);

  const ordered = play(start, lay(1, [h(0, 0)], h(1, 0)));
  expect(openJobs(play(ordered, { type: 'cancel', job: ordered.jobs[0]!.id }))).toEqual([]);

  const block = captureBlueprint(s, h(0, 0), 1);
  expect(block.pieces).toEqual([{ hex: h(0, 0), in: 3, out: 0, channel: 'solids' }]);
  const rich = { ...s, structures: s.structures.map((x) => (x.id === 1 ? { ...x, stock: { ...x.stock, scrap: 100 * UNIT } } : x)) };
  const copy = settle(play(rich, { type: 'stamp', blueprint: block, hex: h(0, 3) }));
  expect(copy.pieces).toHaveLength(2);
  expect(copy.corridors).toHaveLength(2);
});

test('a line can go on from an open piece, which turns for it', () => {
  let s = settle(play(field(['yard', h(-3, 0), { scrap: 50 }], ['yard', h(-1, -2)]), lay(1, [h(-2, 0)], null)));
  expect(piece(s, h(-2, 0))).toMatchObject({ in: 3, out: 0 });
  const id = piece(s, h(-2, 0)).id;
  expect(reasonFor(s, lay(id, [h(-1, -1)], h(-1, -2), 'waste'))).toBe('One corridor carries one kind of goods');
  s = settle(play(s, lay(id, [h(-1, -1)], h(-1, -2))));
  expect(piece(s, h(-2, 0))).toMatchObject({ in: 3, out: 1 });
  expect(ends(s)).toEqual([[1, 2]]);
  expect(reasonFor(s, lay(id, [h(3, 3)], null))).toBe('Each piece must touch the one before it');
});

test('a line joins a building that is put at its end, and unlinking takes its pieces away', () => {
  let s = settle(play(field(['yard', h(-3, 0), { scrap: 200 }]), lay(1, row(h(-2, 0), 2), null)));
  expect(s.corridors).toEqual([]);
  s = settle(play(s, { type: 'build', kind: 'depot', hex: h(0, 0) }));
  expect(s.corridors).toMatchObject([{ from: 1 }]);
  s = play(s, { type: 'unlink', corridor: s.corridors[0]!.id });
  expect([s.corridors, s.pieces]).toEqual([[], []]);
});

test('a game with pieces survives saving, joined and open ones, and plays on the same', () => {
  let s = settle(play(researched(field(['yard', h(-4, 0), { scrap: 200 }], ['yard', h(0, 0)]), 'logistic-channel'), lay(1, row(h(-3, 0), 3), h(0, 0)), lay(2, [h(0, 1)], null)));
  s = run(play(s, lay(2, [h(1, 0), h(2, 0)], null), { type: 'upgrade', corridor: s.corridors[0]!.id }), 2);
  const loaded = deserialize(serialize(s, SEED)).state;
  expect(loaded).toEqual(s);
  expect(run(loaded, 200)).toEqual(run(s, 200));
});

test('18. a map full of pieces gives the same result twice and stays fast', () => {
  const list: [StructureKind, Axial, Record<string, number>?][] = [];
  const rows = Array.from({ length: 24 }, (_, i) => i - 8);
  for (const r of rows) list.push(['yard', h(-8, r), { scrap: 200 }], ['yard', h(15, r)]);
  let s = field(...list);
  s = {
    ...s, nextId: 5000,
    pieces: rows.flatMap((r, j) => row(h(-7, r), 22).map((hex, i) => (
      { id: 1000 + j * 22 + i, hex, in: 3, out: 0, channel: 'solids' as const, tier: 0 }))),
  };
  s = play(s, { type: 'assign', structure: 2, resource: 'scrap' });
  expect(s.corridors).toHaveLength(24);
  expect(run(s, 300)).toEqual(run(s, 300));
  const start = performance.now();
  for (let i = 0; i < 300; i++) s = tick(s, 100, SEED);
  expect((performance.now() - start) / 300).toBeLessThan(10);
  const build = { type: 'build', kind: 'yard', hex: h(-7, 15) } as const;
  const asked = performance.now();
  for (let i = 0; i < 100; i++) applyCommand(s, build);
  expect((performance.now() - asked) / 100).toBeLessThan(10);
  expect(checkLine(s, linesOf(s)[0]!, [])).toBeUndefined();
});

test('a line laid for goods carries waste once a processor stands at its end, however it got there (D62)', () => {
  // Laid as goods from a Grinder, and left open.
  const open = settle(play(aimed(field(['smelter', h(0, 0), { slag: 20 }], ['yard', h(-4, 0), { scrap: 200, metal: 200 }]), 1, h(1, 0)), lay(1, row(h(1, 0), 2), null)));
  expect(open.pieces.map((p) => p.channel)).toEqual(['solids', 'solids']);
  // The processor comes later.
  const built = settle(play(open, { type: 'build', kind: 'processor', hex: h(3, 0), facing: takesAt(3) }));
  const processor = built.structures.find((s) => s.kind === 'processor')!.id;
  expect(built.corridors).toMatchObject([{ from: 1, to: processor, channel: 'waste', pieces: { length: 2 } }]);
  expect(built.pieces.every((p) => p.channel === 'waste')).toBe(true);
  expect(run(built, 50).corridors[0]!.flow).toBeGreaterThan(0);

  // Or the line goes on to one that stands there.
  const stands = settle(play(open, { type: 'build', kind: 'processor', hex: h(4, 0), facing: takesAt(3) }));
  const joined = settle(play(stands, lay(piece(stands, h(2, 0)).id, [h(3, 0)], h(4, 0))));
  expect(joined.corridors).toMatchObject([{ from: 1, channel: 'waste', pieces: { length: 3 } }]);
});

test('a line keeps its cargo where the other end takes both, and where it fits already (D62)', () => {
  const start = aimed(field(['smelter', h(0, 0)], ['hub', h(2, 0)]), 1, h(1, 0));
  expect(settle(play(start, lay(1, [h(1, 0)], h(2, 0)))).corridors).toMatchObject([{ channel: 'solids' }]);
  expect(settle(play(start, lay(1, [h(1, 0)], h(2, 0), 'waste'))).corridors).toMatchObject([{ channel: 'waste' }]);
});
