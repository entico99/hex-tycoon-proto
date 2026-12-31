import { expect, test } from 'vitest';
import {
  createInitialState, depositAt, DEPOSITS, depositDef, distance, hexesOf, inMap, isClaimed, makesOf, neighbors, ORIGIN, powerReports,
  SOURCES, sourceAt, structureById, survey, terrainAt, type Axial, type DepositId, type GameMap,
} from '../src/index.ts';
import { banked, base, networked, ownAll, play, reasonFor, run, seamed, settle, withSource } from './helpers.ts';

// Sources of power on the map (D58)

const HOME = { q: 0, r: 0 };
const [EAST, WEST, FAR] = [{ q: 1, r: 0 }, { q: -1, r: 0 }, { q: -1, r: 1 }];

const sources = (map: GameMap) => hexesOf(map).flatMap((hex) => {
  const id = sourceAt(map, hex);
  return id ? [{ hex, id, tap: depositDef(id).source!.tap, ring: distance(ORIGIN, hex) }] : [];
});
const makes = (id: DepositId) => depositDef(id).source!.makes;

test('every region gets the same sources, in places with room between them', () => {
  for (let seed = 0; seed < 150; seed++) {
    const { map } = createInitialState(seed);
    const all = sources(map);
    const [vents, seams] = [all.filter((x) => x.tap === 'vent'), all.filter((x) => x.tap === 'seam')];
    expect([vents.length, seams.length], `seed ${seed}`).toEqual([2 + SOURCES.near.count + SOURCES.far.count, 3 * SOURCES.seams.length]);
    vents.forEach((a, i) => vents.slice(i + 1).forEach((b) => expect(distance(a.hex, b.hex)).toBeGreaterThanOrEqual(SOURCES.ventGap)));
    // A seam is three hexes that all touch.
    for (const { hex } of seams) expect(seams.filter((x) => distance(x.hex, hex) <= 1)).toHaveLength(3);
    for (const { hex, id } of all) {
      const { ground } = depositDef(id);
      expect(terrainAt(map, hex)!.noBuilding).toBeFalsy();
      if (ground) expect(terrainAt(map, hex)!.id).toBe(ground);
      // What only a technology opens never stands beside them.
      expect(neighbors(hex).some((n) => depositAt(map, n)?.id === 'uranium')).toBe(false);
    }
    // Two Extractors, a Grinder and a Waste Processor use 4.0.
    expect(vents.filter((x) => x.ring <= SOURCES.near.to).reduce((sum, x) => sum + makes(x.id), 0)).toBeGreaterThanOrEqual(4000);
  }
});

test('the first vent lies on the first land, and a second one just out of sight, with dry land up to it (D59)', () => {
  for (let seed = 0; seed < 300; seed++) {
    const state = createInitialState(seed);
    const early = sources(state.map).filter((x) => x.ring <= SOURCES.next.ring).sort((a, b) => a.ring - b.ring);
    expect(early.map((x) => x.id), `seed ${seed}`).toEqual([SOURCES.starter.id, SOURCES.next.id]);
    const [first, next] = early.map((x) => x.hex) as [Axial, Axial];
    expect(isClaimed(state.map, first) && survey(state.map, first).kind).toBe('known');
    // The robot stands beside it, not on it.
    expect(distance(first, state.bots[0]!.hex)).toBe(1);
    expect(survey(state.map, next)).toEqual({ kind: 'fog' });
    const step = neighbors(next).find((h) => distance(ORIGIN, h) === 2 && !terrainAt(state.map, h)!.noBuilding)!;
    // The way and the vent cost little, so the first depot soon pays for them.
    let s = settle(play(banked(state, 300), { type: 'scout', hex: next }), seed);
    for (const h of [step, next]) s = play(s, { type: 'claim', hex: h });
    expect(s.expansion.bankedEu).toBeGreaterThanOrEqual(0);
  }
}, 30_000);

test('a seam glows through the fog, and nothing else about its hex shows', () => {
  const { map } = createInitialState(3);
  for (const { hex, tap } of sources(map).filter((x) => survey(map, x.hex).kind === 'fog')) {
    const known = survey(map, hex);
    expect(known).toEqual(tap === 'seam' ? { kind: 'fog', landmark: depositDef('seam') } : { kind: 'fog' });
  }
  const fogged = hexesOf(map).filter((h) => depositAt(map, h)?.id === 'uranium' && survey(map, h).kind === 'fog');
  for (const h of fogged) expect(survey(map, h)).toEqual({ kind: 'fog' });
});

test('tiny maps leave out what finds no place', () => {
  const { map } = createInitialState(1, { chunkSize: 8, chunkRadius: 0 });
  expect(sources(map).every(({ hex }) => inMap(map, hex))).toBe(true);
});

const vented = (id: DepositId, hex: Axial = HOME) =>
  withSource(networked(banked(base(['yard', { q: 0, r: -1 }, { scrap: 200 }], ['hub', { q: 1, r: -1 }, { metal: 200 }]), 0)), hex, id);

test.each(['fumarole', 'seep', 'shelf'] as const)('a clamp on a %s gives what the vent has, to 2 hexes around', (id) => {
  let s = settle(play(vented(id), { type: 'build', kind: 'clamp', hex: HOME }));
  const clamp = s.structures.at(-1)!;
  expect([clamp.source, makesOf(clamp)]).toEqual([id, makes(id)]);
  s = settle(play(s, { type: 'build', kind: 'extractor', hex: EAST }, { type: 'build', kind: 'extractor', hex: { q: 0, r: 1 } }));
  s = run(s, 1);
  expect(powerReports(s.structures)[0]).toMatchObject({ supply: makes(id), demand: 2000 });
  // Short of power, both slow down alike (D38).
  expect(s.structures.slice(-2).map((x) => x.speed)).toEqual([makes(id) / 2, makes(id) / 2]);
});

test('only its tap fits on a source, and a tap fits nowhere else', () => {
  const s = seamed(vented('shelf'), WEST);
  const build = (kind: 'clamp' | 'focus' | 'yard', hex: Axial) => ({ type: 'build', kind, hex }) as const;
  expect(reasonFor(s, build('yard', HOME))).toBe('Only a Vent Clamp fits on a Warm Basalt Shelf');
  expect(reasonFor(s, build('focus', HOME))).toBe('Only a Vent Clamp fits on a Warm Basalt Shelf');
  expect(reasonFor(s, build('clamp', WEST))).toBe('Only a Crystal Focus fits on a Crystal Seam');
  expect(reasonFor(s, build('clamp', FAR))).toBe('Stands only on a heat vent');
  expect(reasonFor(s, build('focus', FAR))).toBe('Stands only on a Crystal Seam');
  expect(reasonFor(s, { type: 'lay', hex: HOME, in: 0, out: 3, channel: 'solids' })).toBe('Only a Vent Clamp fits on a Warm Basalt Shelf');
  expect(reasonFor(s, { type: 'relocate', structure: 1, hex: HOME })).toBe('Only a Vent Clamp fits on a Warm Basalt Shelf');
  expect(reasonFor({ ...s, techs: [] }, build('focus', WEST))).toBe('Research Crystal Harness first');
});

test('a tap that moves to another source gives what that one has', () => {
  const s = withSource(settle(play(vented('fumarole'), { type: 'build', kind: 'clamp', hex: HOME })), FAR, 'shelf');
  const { id } = s.structures.at(-1)!;
  expect(reasonFor(s, { type: 'relocate', structure: id, hex: WEST })).toBe('Stands only on a heat vent');
  const moved = structureById(settle(play(s, { type: 'relocate', structure: id, hex: FAR })), id)!;
  expect([moved.source, makesOf(moved)]).toEqual(['shelf', 1000]);
});

test('each hex of a seam takes a Crystal Focus of its own', () => {
  const s = settle(play(ownAll(seamed(vented('fumarole', { q: 5, r: 5 }), HOME, WEST, FAR)),
    ...[HOME, WEST, FAR].map((hex) => ({ type: 'build', kind: 'focus', hex }) as const)));
  expect(powerReports(s.structures)[0]).toMatchObject({ supply: 3 * makes('seam') });
});

test('codes of deposits are unique', () => {
  expect(new Set(DEPOSITS.map((d) => d.code)).size).toBe(DEPOSITS.length);
});
