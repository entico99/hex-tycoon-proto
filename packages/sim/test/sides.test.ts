import { expect, test } from 'vitest';
import {
  applyCommand, autoConnect, captureBlueprint, deserialize, serialize, bestRotation, buildingAt, DIRECTIONS, fixedSides, funds, portsOf, portViews, reconnect, sharedSide, sideToward, structureById, UNIT, wrongEnd,
} from '../src/index.ts';
import type { Axial, Command, PortWay, SimState, StructureKind } from '../src/index.ts';
import { aimed, base, facing, takesAt, inFrom, link, lit, ownAll, play, reasonFor, run, SEED, settle, turned, units, via, outTo } from './helpers.ts';

const HOME = { q: 0, r: 0 };
const [EAST, NORTH_EAST, NORTH_WEST, WEST, SOUTH_WEST, SOUTH_EAST] = DIRECTIONS as [Axial, Axial, Axial, Axial, Axial, Axial];
const side = (structure: number, i: number, way: PortWay | null): Command => ({ type: 'side', structure, side: i, way });
/** Turns a Grinder so that it takes in on this side and the two after it. */
const rotate = (structure: number, side: number): Command => ({ type: 'rotate', structure, facing: inFrom(side) });
const fits = (s: SimState) =>
  s.corridors.every((c) => !wrongEnd(structureById(s, c.from)!, structureById(s, c.to)!, s.corridors));

// Sides that are fixed (D33)

test('a Grinder takes in on three sides and gives out on the three across, and rotation turns them', () => {
  const s = base(['smelter', HOME]);
  const at = (facing: number) => fixedSides(structureById(turned(s, 1, facing), 1)!);
  expect(at(0)).toEqual(['in', 'in', 'in', 'out', 'out', 'out']);
  expect(at(1)).toEqual(['out', 'in', 'in', 'in', 'out', 'out']);
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 6; i++) expect(at(f)[i]).not.toBe(at(f)[(i + 3) % 6]);
  }
  expect(fixedSides(structureById(base(['extractor', HOME]), 1)!)).toEqual(['none', 'none', 'none', 'none', 'none', 'out']);
});

test('a corridor on a wrong side is refused by name, ordered or planned, and fits after a rotation', () => {
  const s = ownAll(base(['yard', WEST, { scrap: 50 }], ['smelter', HOME], ['yard', { q: 1, r: -2 }, { scrap: 50 }]));
  const order: Command = { type: 'link', from: 1, to: 2 };
  expect(reasonFor(s, order)).toBe('The North-west side of Grinder (0,0) is OUT. Rotate it first');
  expect(reasonFor(s, { ...order, staged: true })).toBe('The North-west side of Grinder (0,0) is OUT. Rotate it first');
  // Turned the right way, the two join by themselves (D61).
  expect(play(s, rotate(2, 3)).corridors).toMatchObject([{ from: 1, to: 2 }]);
  // A line of pieces needs the very side that its last piece lies at, here the one to the north-east.
  const allowed = [0, 1, 2, 3, 4, 5].filter((f) => applyCommand(turned(s, 2, f), via(3, [{ q: 1, r: -1 }], HOME)).ok);
  expect(allowed).toEqual([0, 1, 5]);
});

// What a turn does to corridors (D61)

const pairs = (s: SimState) => s.corridors.map((c) => [c.from, c.to, c.channel]);

test('turning a building is free and at once, keeps what fits and drops what does not', () => {
  const s = settle(play(base(['yard', EAST, { scrap: 50 }], ['smelter', HOME]), { type: 'link', from: 1, to: 2 }));
  const kept = play(s, rotate(2, 5));
  expect(structureById(kept, 2)!.facing).toBe(inFrom(5));
  expect(funds(kept)).toEqual(funds(s));
  expect(kept.corridors).toEqual(s.corridors);
  const away = play(s, rotate(2, 1));
  expect(structureById(away, 2)!.facing).toBe(inFrom(1));
  expect(away.corridors).toEqual([]);
  // Back again, the two join by themselves.
  expect(pairs(play(away, rotate(2, 0)))).toEqual(pairs(s));
  expect(reasonFor(s, rotate(2, 0))).toBe('It stands that way already');
  expect(reasonFor(s, { type: 'rotate', structure: 2, facing: 6 })).toBe('There is no such rotation');
  expect(reasonFor(s, rotate(1, 1))).toBe('Turning it makes no difference');
});

test('an ordered link that does not fit after a turn is dropped too', () => {
  const ordered = play(ownAll(base(['yard', { q: 2, r: 0 }, { scrap: 50 }], ['smelter', HOME])),
    { type: 'relocate', structure: 1, hex: EAST }, { type: 'link', from: 1, to: 2 });
  expect(play(ordered, rotate(2, 5)).jobs.map((j) => j.type)).toEqual(ordered.jobs.map((j) => j.type));
  const turnedAway = play(ordered, rotate(2, 1));
  expect([...turnedAway.jobs, turnedAway.bots[0]!.job].some((j) => j?.type === 'link')).toBe(false);
});

test('whatever way it is turned from and to, every corridor fits, no side serves two neighbours, and it is the same each time', () => {
  for (let start = 0; start < 6; start++) {
    const s = settle(play(crowd(), place('smelter', HOME, start)));
    for (let facing = 0; facing < 6; facing++) {
      if (facing === start) continue;
      const after = play(s, rotate(7, facing));
      expect(fits(after)).toBe(true);
      expect(sharedSide(after, 7)).toBeUndefined();
      expect(after).toEqual(play(s, rotate(7, facing)));
      expect(after.jobs).toEqual(s.jobs);
      for (const c of after.corridors.filter((x) => x.to === 7 || x.from === 7)) {
        const { sides, byCorridor } = portsOf(after, 7);
        const used = byCorridor.get(c.id)!;
        expect(sides[used]).toBe(c.to === 7 ? 'in' : 'out');
        expect(fixedSides(structureById(after, 7)!)[used]).toBe(sides[used]);
      }
      // What fits both ways is not touched, so it keeps its id and its tier.
      for (const c of s.corridors) {
        if (after.corridors.some((x) => x.from === c.from && x.to === c.to && x.channel === c.channel)) expect(after.corridors).toContainEqual(c);
      }
    }
  }
});

test('turned half way round, a depot that fed the Grinder takes its Components instead', () => {
  const s = link(base(['hub', EAST, { scrap: 50 }], ['smelter', HOME]), 1, 2);
  expect(pairs(play(s, rotate(2, 3)))).toEqual([[2, 1, 'solids']]);
});

test('a loop with one depot stays as long as both ways fit', () => {
  const s = link(link(base(['hub', EAST, { scrap: 50 }], ['smelter', HOME]), 1, 2), 2, 1);
  for (const facing of [1, 3, 4]) expect(play(s, rotate(2, facing)).corridors).toHaveLength(2);
  for (const facing of [2, 5]) expect(play(s, rotate(2, facing)).corridors).toHaveLength(1);
});

test('a pair that the player unlinked stays apart in a turn, until the player links it again', () => {
  const s = link(base(['yard', EAST, { scrap: 50 }], ['smelter', HOME]), 1, 2);
  const cut = play(s, { type: 'unlink', corridor: s.corridors[0]!.id });
  expect(cut.unlinked).toEqual([[1, 2]]);
  expect(play(cut, rotate(2, 1), rotate(2, 0)).corridors).toEqual([]);
  expect(reconnect(play(cut, rotate(2, 5)), 2).skipped).toEqual([{ neighbor: 1, reason: 'You unlinked it. Link it yourself' }]);
  const again = play(cut, { type: 'link', from: 1, to: 2 });
  expect(again.unlinked).toEqual([]);
  expect(play(again, rotate(2, 1), rotate(2, 0)).corridors).toHaveLength(1);
  // It is saved, and a building that goes takes it along.
  expect(deserialize(serialize(cut, SEED)).state.unlinked).toEqual([[1, 2]]);
  expect(play(cut, { type: 'remove', structure: 2 }).unlinked).toEqual([]);
});

test('sides tell which way they go and what is on them, and walls without a port tell nothing (D62)', () => {
  const s = play(base(['yard', EAST, { scrap: 50 }], ['smelter', HOME], ['extractor', WEST]), { type: 'link', from: 1, to: 2 });
  expect(portViews(s, 2)).toEqual([
    { way: 'in', links: [s.corridors[0]!.id] }, { way: 'in', links: [] }, { way: 'in', links: [] },
    { way: 'out', links: [] }, { way: 'out', links: [] }, { way: 'out', links: [] },
  ]);
  expect(portViews(s, 3)).toEqual([{ way: 'out', links: [] }, null, null, null, null, null]);
  // Storage shows only the sides in use.
  expect(portViews(s, 1).map((v) => v?.way ?? null)).toEqual([null, null, null, 'out', null, null]);
});

test('a move to a wrong side is refused, and one to a side that fits keeps the link', () => {
  const s = link(base(['yard', { q: 1, r: -1 }, { scrap: 50 }], ['smelter', HOME]), 1, 2);
  expect(reasonFor(s, { type: 'relocate', structure: 1, hex: WEST })).toBe('It would break Storage Yard (1,-1) → Grinder (0,0). Unlink it first');
  expect(settle(play(s, { type: 'relocate', structure: 1, hex: EAST })).corridors).toHaveLength(1);
});

test('a corridor back leans on the one the other way, and only right next to that side', () => {
  const start = base(['hub', EAST, { scrap: 50 }], ['smelter', HOME], ['yard', { q: 0, r: 1 }, { scrap: 50 }]);
  const forth: Command = { type: 'link', from: 1, to: 2 };
  const back: Command = { type: 'link', from: 2, to: 1 };
  const works = [0, 1, 2, 3, 4, 5].filter((f) => {
    const s = turned(start, 2, f);
    return [[forth, back], [back, forth]].some(([a, b]) => {
      const first = applyCommand(s, a!);
      return first.ok && applyCommand(first.state, b!).ok;
    });
  });
  // The edge between IN and OUT has to touch the side that faces the depot.
  expect(works).toEqual([0, 1, 3, 4]);
});

// One side, one neighbour (D60)

test('no side serves two neighbours: the corridor that would share one is refused by name', () => {
  const start = ownAll(base(['hub', EAST, { scrap: 50 }], ['smelter', HOME], ...[1, 2, 3, 4, 5].map((i): ['yard', Axial] => ['yard', DIRECTIONS[i]!])));
  const forth: Command = { type: 'link', from: 1, to: 2 };
  const back: Command = { type: 'link', from: 2, to: 1 };
  let checked = 0;
  for (let f = 0; f < 6; f++) {
    // The depot feeds the Grinder and takes its Components back over the side next to it.
    const first = applyCommand(turned(start, 2, f), forth);
    const second = first.ok ? applyCommand(first.state, back) : first;
    if (!first.ok || !second.ok) continue;
    const { byCorridor } = portsOf(second.state, 2);
    const leaned = byCorridor.get(second.state.corridors.find((c) => c.from === 2)!.id)!;
    const other = 2 + leaned; // the yard on that side
    expect(reasonFor(second.state, { type: 'link', from: 2, to: other })).toMatch(/side of Grinder \(0,0\) is taken by Grinder \(0,0\) → Supply Depot/);
    // The other way round, too.
    expect(reasonFor(play(first.state, { type: 'link', from: 2, to: other }), back)).toMatch(/is taken by Grinder \(0,0\) → Storage Yard/);
    checked++;
  }
  expect(checked).toBe(2);
});

test('a corridor that leans on the side next to it leaves the sides of others alone', () => {
  // Storage on Auto has free sides, so its way back to the Recycler goes round the one to the Grinder.
  const s = link(link(link(base(['hub', HOME], ['recycler', EAST], ['smelter', NORTH_EAST], ['smelter', SOUTH_EAST]), 2, 1), 1, 2), 1, 3);
  const { byCorridor } = portsOf(s, 1);
  expect(new Set(byCorridor.values()).size).toBe(3);
  expect(byCorridor.get(s.corridors[2]!.id)).toBe(1);
});

test('a Waste Processor takes one corridor, on its one side, until it is turned (D67)', () => {
  const s = turned(turned(ownAll(base(['processor', HOME], ['smelter', DIRECTIONS[2]!, { slag: 5 }], ['smelter', DIRECTIONS[0]!, { slag: 5 }])), 2, 1), 3, 5);
  const first = settle(play(s, { type: 'link', from: 2, to: 1 }));
  expect(run(first, 5).corridors[0]!.flow).toBeGreaterThan(0);
  expect(reasonFor(first, { type: 'link', from: 3, to: 1 })).toBe('Basic Waste Processor (0,0) has no port on its South-east side. Rotate it first');
});

test('a Recycler takes in on two sides across from each other, and gives out on one (D67)', () => {
  expect(fixedSides({ kind: 'recycler', facing: 0, forced: [] })).toEqual(['out', 'none', 'in', 'none', 'none', 'in']);
  for (let facing = 0; facing < 6; facing++) {
    const sides = fixedSides({ kind: 'recycler', facing, forced: [] });
    const ins = sides.flatMap((way, i) => (way === 'in' ? [i] : []));
    expect(ins[1]! - ins[0]!).toBe(3);
  }
});

// Sides that the player forces (D35)

test('a yard has the same sides as a depot: they follow its corridors', () => {
  const s = link(link(base(['yard', HOME, { scrap: 9 }], ['extractor', EAST], ['smelter', WEST]), 2, 1), 1, 3);
  expect(portsOf(s, 1).sides).toEqual(['in', null, null, 'out', null, null]);
});

test('a forced side never flips: it refuses the wrong way, and the others turn around it', () => {
  for (const kind of ['yard', 'hub'] as const) {
    const label = kind === 'yard' ? 'Storage Yard' : 'Supply Depot';
    const start = play(base([kind, HOME], ['extractor', EAST], ['yard', NORTH_WEST, { scrap: 50 }]), side(1, 0, 'out'));
    expect(reasonFor(start, { type: 'link', from: 2, to: 1 })).toBe(`The South-east side of ${label} (0,0) is forced OUT`);
    const open = play(start, side(1, 0, null));
    play(open, { type: 'link', from: 2, to: 1 });
    play(play(open, side(1, 0, 'in')), { type: 'link', from: 2, to: 1 });
  }
  // What goes out toward a side that is taken moves over, but never onto one that is forced IN.
  const s = link(link(base(['hub', HOME], ['recycler', EAST]), 2, 1), 1, 2);
  expect(portsOf(s, 1).sides[0]).toBe('in');
  const out = portsOf(s, 1).sides.indexOf('out');
  const forced = { ...s, structures: s.structures.map((x) => (x.id === 1 ? { ...x, forced: x.forced.map((_, i) => (i === out ? 'in' as const : null)) } : x)) };
  const { sides } = portsOf(forced, 1);
  expect(sides[out]).not.toBe('out');
  expect(sides.filter((x) => x === 'out')).toHaveLength(1);
});

test('a side cannot be forced against a corridor that is there or ordered', () => {
  const start = ownAll(base(['yard', HOME, { scrap: 50 }], ['extractor', EAST], ['smelter', WEST]));
  // It gives out to the north, which is where the yard is once it has moved.
  const ordered = play(aimed(start, 2, { q: 1, r: -1 }), { type: 'relocate', structure: 2, hex: SOUTH_EAST }, { type: 'link', from: 2, to: 1 });
  expect(reasonFor(ordered, side(1, 5, 'out')))
    .toBe('Salvage Extractor (0,1) → Storage Yard (0,0) would not fit its sides. Cancel that link first');
  const built = play(start, { type: 'link', from: 2, to: 1 });
  expect(reasonFor(built, side(1, 0, 'out'))).toBe('Salvage Extractor (1,0) → Storage Yard (0,0) would not fit its sides. Unlink it first');
  play(built, side(1, 0, 'in'), side(1, 0, null), side(1, 3, 'out'));
  expect(reasonFor(built, side(1, 0, null))).toBe('It is set to that already');
  expect(reasonFor(built, side(3, 0, 'in'))).toBe('It has no such side to set');
  expect(reasonFor(built, side(1, 6, 'in'))).toBe('It has no such side to set');
});

test('every way to force sides leaves a side for each corridor that was accepted', () => {
  // All settings of six sides, with one corridor in from the south-east and one out to the north-west.
  const ways = [null, 'in', 'out'] as const;
  const s = link(link(base(['hub', HOME], ['extractor', EAST], ['smelter', WEST]), 2, 1), 1, 3);
  for (let n = 0; n < 3 ** 6; n++) {
    const forced = Array.from({ length: 6 }, (_, i) => ways[Math.floor(n / 3 ** i) % 3]!);
    if (forced[0] === 'out' || forced[3] === 'in') continue; // these would be refused
    const set = { ...s, structures: s.structures.map((x) => (x.id === 1 ? { ...x, forced } : x)) };
    const { sides, byCorridor } = portsOf(set, 1);
    for (const c of s.corridors) {
      const used = byCorridor.get(c.id)!;
      expect(sides[used]).toBe(c.to === 1 ? 'in' : 'out');
      expect([null, sides[used]]).toContain(forced[used]);
    }
  }
});

test('yards keep one good and switch only when empty, whatever their sides are', () => {
  const s = play(base(['yard', HOME, { scrap: 5 }]), side(1, 0, 'in'));
  expect(reasonFor(s, { type: 'assign', structure: 1, resource: 'metal' })).toBe('Still holds 5 Scrap');
});

// Corridors that come with a new building (D36)

const place = (kind: StructureKind, hex: Axial, inSide = 0, connect = true) =>
  ({ type: 'place', kind, hex, facing: inFrom(inSide), connect }) as const;
const connections = (s: SimState, kind: StructureKind, hex: Axial, inSide = 0) =>
  autoConnect(s, { type: 'build', kind, hex, facing: inFrom(inSide) });
/** Six buildings around HOME. */
const crowd = () => aimed(facing(base(
  ['yard', EAST, { scrap: 100 }], ['yard', NORTH_EAST, { metal: 20 }], ['hub', NORTH_WEST],
  ['extractor', WEST], ['processor', SOUTH_WEST], ['depot', SOUTH_EAST],
), 5, takesAt(sideToward(SOUTH_WEST, HOME))), 4, HOME);

test('all six rotations of a Grinder: the order is exactly the preview, and only the Grinder costs something', () => {
  for (let facing = 0; facing < 6; facing++) {
    const s = crowd();
    const { preview, links, skipped } = connections(s, 'smelter', HOME, facing);
    expect(links.length + skipped.length).toBe(6);
    const ordered = play(s, place('smelter', HOME, facing));
    const pairs = (x: SimState) => x.jobs.flatMap((j) => (j.type === 'link' ? [[j.from, j.to, j.channel]] : []));
    expect(pairs(ordered)).toEqual(pairs(preview!));
    expect(pairs(ordered)).toHaveLength(links.length);
    // Only the Grinder has a price.
    expect(funds(s).scrap! - funds(ordered).scrap!).toBe(30 * UNIT);
    const done = settle(ordered);
    expect(done.corridors).toHaveLength(links.length);
    expect(fits(done)).toBe(true);
    // One way only: no pair is linked twice.
    expect(new Set(done.corridors.map((c) => [c.from, c.to].sort().join())).size).toBe(links.length);
  }
});

test('it connects what fits and says why the rest stays open', () => {
  const s = crowd();
  // In from the south-east and north, out to the north-west and south.
  const { links, skipped } = connections(s, 'smelter', HOME, 0);
  expect(links.map((l) => [l.order.from, l.order.to, l.goods])).toEqual([[1, 7, ['scrap']], [3, 7, ['scrap']], [7, 5, ['slag']], [7, 6, ['metal']]]);
  expect(skipped).toEqual([
    { neighbor: 2, reason: 'This Storage Yard is for Components' },
    { neighbor: 4, reason: 'The North-west side of Grinder (0,0) is OUT. Rotate it first' },
  ]);
});

test('waste never goes into storage by itself, but to buildings that clear it', () => {
  for (let facing = 0; facing < 6; facing++) {
    const s = crowd();
    for (const { order } of connections(s, 'smelter', HOME, facing).links) {
      if (order.channel === 'waste') expect(structureById(s, order.to)!.kind).toBe('processor');
    }
  }
  const dirty = (slag: number) => base(['yard', EAST, { scrap: 9 }], ['hub', NORTH_WEST, { slag }]);
  expect(connections(dirty(0), 'processor', HOME).skipped).toContainEqual({ neighbor: 2, reason: 'Holds no Waste' });
  expect(autoConnect(dirty(5), { type: 'build', kind: 'processor', hex: HOME, facing: takesAt(sideToward(HOME, NORTH_WEST)) }).links).toHaveLength(1);
});

test('storage is never linked to storage by itself, though the player can', () => {
  const s = base(['yard', EAST, { scrap: 100, metal: 50 }], ['hub', WEST]);
  const { links, skipped } = connections(s, 'yard', HOME);
  expect(links).toEqual([]);
  expect(skipped).toHaveLength(2);
  play(settle(play(s, { type: 'build', kind: 'yard', hex: HOME })), { type: 'link', from: 1, to: 3 });
});

test('a new yard does not take two kinds of goods', () => {
  // The Grinder gives out toward HOME. The extractor comes first.
  const s = aimed(turned(ownAll(base(['yard', { q: 0, r: -2 }, { scrap: 100 }], ['extractor', EAST], ['smelter', WEST])), 3, 3), 2, HOME);
  const { links, skipped } = connections(s, 'yard', HOME);
  expect(links.map((l) => l.order.from)).toEqual([2]);
  expect(skipped).toEqual([{ neighbor: 3, reason: 'This Storage Yard is for Scrap' }]);
});

test('a forced side is respected', () => {
  const s = play(base(['yard', EAST, { scrap: 100 }]), side(1, 3, 'in'));
  expect(connections(s, 'smelter', HOME)).toMatchObject({
    links: [], skipped: [{ neighbor: 1, reason: 'The North-west side of Storage Yard (1,0) is forced IN' }],
  });
});

test('a price that is too high builds nothing, and corridors add nothing to it', () => {
  const s = base(['yard', EAST, { scrap: 30 }]);
  for (const connect of [true, false]) {
    expect(applyCommand(base(['yard', EAST, { scrap: 29 }]), place('smelter', HOME, 0, connect)))
      .toEqual({ ok: false, short: true, reason: 'Costs 30 Scrap. Missing: 1 Scrap' });
    const ordered = play(s, place('smelter', HOME, 0, connect));
    expect(ordered.jobs).toHaveLength(connect ? 2 : 1);
    expect(funds(ordered).scrap).toBe(0);
  }
  // As a plan it is free.
  expect(play(s, { ...place('smelter', HOME), staged: true }).jobs.map((j) => [j.type, j.staged])).toEqual([['build', true], ['link', true]]);
});

test('an ordered neighbour gets a corridor, a planned one only in a plan', () => {
  const s = lit(base(['yard', NORTH_EAST, { scrap: 100 }]));
  const extractor = { type: 'build', kind: 'extractor', hex: EAST, facing: outTo(3) } as const;
  expect(connections(play(s, extractor), 'smelter', HOME).links).toHaveLength(2);
  const plan = play(s, { ...extractor, staged: true });
  expect(connections(plan, 'smelter', HOME).links).toHaveLength(1);
  expect(autoConnect(plan, { type: 'build', kind: 'smelter', hex: HOME, facing: inFrom(0), staged: true }).links).toHaveLength(2);
  const done = settle(play(play(s, extractor), place('smelter', HOME)));
  expect(units(run(done, 200), buildingAt(done, HOME)!.id, 'metal')).toBeGreaterThan(0);
});

test('land and water rules hold, and pieces keep their hex: a building that may not stand there connects nothing', () => {
  const s = ownAll(base(['yard', WEST, { scrap: 100 }], ['yard', { q: -1, r: 1 }, { scrap: 1 }]));
  const wet = connections(s, 'smelter', { q: -2, r: 1 });
  expect(wet).toMatchObject({ preview: null, links: [], reason: 'Cannot stand on Water' });
  expect(reasonFor(s, place('smelter', { q: -2, r: 1 }))).toBe('Cannot stand on Water');
  const crossed = settle(play(base(['yard', WEST, { scrap: 100 }], ['yard', EAST, { scrap: 1 }]), via(1, [HOME], EAST)));
  expect(connections(crossed, 'smelter', HOME)).toMatchObject({ preview: null, reason: 'A corridor lies here. Remove that piece first' });
  const small = base(['yard', WEST, { scrap: 100 }]);
  expect(connections(small, 'smelter', { q: 3, r: 0 }).reason).toBe('Claim this hex first');
});

test('the first suggestion is the rotation with the most corridors', () => {
  const s = crowd();
  const build = { type: 'build', kind: 'smelter', hex: HOME } as const;
  const best = bestRotation(s, build);
  const counts = [0, 1, 2, 3, 4, 5].map((facing) => autoConnect(s, { ...build, facing }).links.length);
  expect(counts[best]).toBe(Math.max(...counts));
});

test('an Extractor gets one corridor out by itself, to a building that uses Scrap before storage', () => {
  // The yard comes first around the hex, but the Grinder uses the goods.
  const s = base(['yard', { q: 1, r: -1 }, { scrap: 9 }], ['hub', { q: 0, r: 1 }], ['smelter', HOME]);
  const best = (state: SimState) => {
    const build = { type: 'build', kind: 'extractor', hex: EAST } as const;
    return autoConnect(state, { ...build, facing: bestRotation(state, build) });
  };
  const { links, skipped } = best(s);
  const only = 'Salvage Extractor (1,0) gives to one building only, now Grinder (0,0)';
  expect(links.map((l) => l.order.to)).toEqual([3]);
  expect(skipped.map((x) => [x.neighbor, x.reason])).toEqual([[1, only], [2, only]]);
  // If the Grinder has its OUT side there, storage gets it instead.
  expect(best(turned(s, 3, 3)).links.map((l) => l.order.to)).toEqual([1]);
});

test('an Extractor gives to one building only, by hand, in a plan and beside a new building', () => {
  const s = base(['extractor', EAST], ['yard', { q: 1, r: -1 }, { scrap: 50 }]);
  expect(connections(aimed(s, 1, HOME), 'smelter', HOME, 0).links.map((l) => l.order.from)).toEqual([1, 2]);
  // Turned without asking, so that only the limit to one corridor is in the way.
  const ordered = aimed(play(s, { type: 'link', from: 1, to: 2 }), 1, HOME);
  for (const busy of [ordered, settle(ordered)]) {
    expect(connections(busy, 'smelter', HOME, 0)).toMatchObject({
      links: [{ order: { from: 2 } }],
      skipped: [{ neighbor: 1, reason: 'Salvage Extractor (1,0) gives to one building only, now Storage Yard (1,-1)' }],
    });
  }
  const done = settle(play(settle(ordered), place('smelter', HOME, 0)));
  const more: Command = { type: 'link', from: 1, to: buildingAt(done, HOME)!.id };
  const reason = 'Salvage Extractor (1,0) gives to one building only, now Storage Yard (1,-1)';
  expect(reasonFor(done, more)).toBe(reason);
  expect(reasonFor(done, { ...more, staged: true })).toBe(reason);
  // Unlinking frees it.
  const direct = done.corridors.find((c) => c.from === 1)!;
  play(play(done, { type: 'unlink', corridor: direct.id }), more);
});

test('an Exploration Depot takes Components from a Grinder beside it, whichever is built last, and nothing else', () => {
  const s = turned(base(['smelter', EAST], ['yard', WEST, { scrap: 100 }], ['hub', NORTH_WEST, { metal: 20 }], ['extractor', SOUTH_EAST]), 1, 0);
  const { links, skipped } = connections(s, 'depot', HOME);
  expect(links.map((l) => [l.order.from, l.goods])).toEqual([[1, ['metal']]]);
  const reason = 'Goods there turn into EU for good. Link it yourself';
  expect(skipped).toEqual([3, 2, 4].map((neighbor) => ({ neighbor, reason })));
  // The Grinder has to give out on that side.
  expect(connections(turned(s, 1, 3), 'depot', HOME).links).toEqual([]);
  const grinder = connections(base(['depot', WEST]), 'smelter', HOME, 0);
  expect(grinder.links.map((l) => [l.order.to, l.goods])).toEqual([[1, ['metal']]]);
});

test('an older save keeps the corridors that an Extractor has too many of, but a copy gets only one', () => {
  const s = link(lit(base(['extractor', EAST], ['yard', { q: 1, r: -1 }], ['smelter', HOME]), { q: -1, r: 1 }), 1, 2);
  const extra = { ...s.corridors[0]!, id: s.nextId, to: 3 };
  const old: SimState = { ...s, nextId: s.nextId + 1, corridors: [...s.corridors, extra] };
  const loaded = deserialize(serialize(old, SEED)).state;
  expect(loaded.corridors).toEqual(old.corridors);
  const busy = run(loaded, 200);
  expect(busy.corridors.every((c) => c.flow > 0)).toBe(true);
  // Once unlinked, it does not come back until the other one goes too.
  const cut = play(busy, { type: 'unlink', corridor: extra.id });
  expect(reasonFor(cut, { type: 'link', from: 1, to: 3 })).toMatch(/gives to one building only/);
  expect(captureBlueprint(old, EAST, 1).links).toHaveLength(1);
});

test('a new building turns to join the lines of pieces that end where it stands (D42)', () => {
  const s = settle(play(base(['yard', WEST, { scrap: 100 }]), via(1, [HOME], null)));
  const build = { type: 'build', kind: 'smelter', hex: EAST } as const;
  const facing = bestRotation(s, build);
  expect(autoConnect(s, { ...build, facing }).lines).toMatchObject([{ from: 1 }]);
  expect(settle(play(s, { ...place('smelter', EAST), facing })).corridors).toHaveLength(1);
  // Turned away, it does not take the line, which stays open.
  expect(autoConnect(s, { ...build, facing: inFrom(0) }).lines).toEqual([]);
});
