import { expect, test } from 'vitest';
import {
  createInitialState, depositAt, DEPOSITS, depositDef, distance, hexesOf, hexKey, inMap, isClaimed, LAND_RADIUS, makesOf, neighbors, ORIGIN, powerReports, RIFT,
  SOURCES, sourceAt, structureById, survey, terrainAt, type Axial, type DepositId, type GameMap, type SimState, UNIT,
} from '../src/index.ts';
import { banked, base, networked, ownAll, play, reasonFor, regions, run, seamed, settle, withSource } from './helpers.ts';

// Sources of power on the map (D58)

const HOME = { q: 0, r: 0 };
const [EAST, WEST, FAR] = [{ q: 1, r: 0 }, { q: -1, r: 0 }, { q: -1, r: 1 }];

const sources = (map: GameMap) => hexesOf(map).flatMap((hex) => {
  const id = sourceAt(map, hex);
  return id ? [{ hex, id, tap: depositDef(id).source!.tap, ring: distance(ORIGIN, hex) }] : [];
});
const makes = (id: DepositId) => depositDef(id).source!.makes;

/** Groups of hexes that touch. */
function groups(hexes: readonly Axial[]): Axial[][] {
  const left = new Map(hexes.map((h) => [hexKey(h), h]));
  return hexes.flatMap((first) => {
    if (!left.delete(hexKey(first))) return [];
    const group = [first];
    for (const h of group) for (const n of neighbors(h)) if (left.delete(hexKey(n))) group.push(n);
    return [group];
  });
}

test('every region gets as many sources for its size, in places with room between them', () => {
  const wanted = { vents: 0, seams: 0 };
  const found = { vents: 0, seams: 0 };
  for (const [name, { map }] of regions(100)) {
    const beyond = (from: number, per: number) =>
      hexesOf(map).filter((h) => distance(ORIGIN, h) >= LAND_RADIUS + from && !terrainAt(map, h)!.noBuilding).length / per;
    const all = sources(map);
    const vents = groups(all.filter((x) => x.tap === 'vent').map((x) => x.hex));
    const seams = groups(all.filter((x) => x.tap === 'seam').map((x) => x.hex));
    wanted.vents += 2 + SOURCES.near.count + beyond(SOURCES.far.from, SOURCES.far.per);
    wanted.seams += SOURCES.seams[0].count + beyond(SOURCES.seams[1].from, SOURCES.seams[1].per);
    [found.vents, found.seams] = [found.vents + vents.length, found.seams + seams.length];
    vents.forEach((a, i) => vents.slice(i + 1).forEach((b) => {
      const gap = Math.min(...a.flatMap((x) => b.map((y) => distance(x, y))));
      if (gap < SOURCES.ventGap) expect.unreachable(`${name}: vents ${gap} hexes apart`);
    }));
    // A seam is three hexes that all touch.
    for (const seam of seams) expect([seam.length, distance(seam[0]!, seam[1]!), distance(seam[1]!, seam[2]!), distance(seam[0]!, seam[2]!)], name).toEqual([3, 1, 1, 1]);
    for (const vent of vents) {
      const ids = new Set(vent.map((h) => sourceAt(map, h)));
      expect(ids.size).toBe(1);
      if (!ids.has(RIFT.id)) expect(vent, name).toHaveLength(1);
      else {
        // A crack (D69): three or four hexes in a row that never closes in on itself.
        expect([3, 4], name).toContain(vent.length);
        expect(vent.map((h) => neighbors(h).filter((n) => sourceAt(map, n)).length).sort(), name).toEqual([1, 1, 2, 2].slice(0, vent.length));
      }
    }
    for (const { hex, id } of all) {
      const { ground } = depositDef(id);
      expect(terrainAt(map, hex)!.noBuilding).toBeFalsy();
      if (ground) expect(terrainAt(map, hex)!.id).toBe(ground);
      // What only a technology opens never stands beside them.
      expect(neighbors(hex).some((n) => depositAt(map, n)?.id === 'uranium')).toBe(false);
    }
  }
  // Hardly any finds no place.
  expect(found.vents / wanted.vents).toBeGreaterThan(0.97);
  expect(found.seams / wanted.seams).toBeGreaterThan(0.9);
});

test('a rift lies on the first land, and a second one just out of sight, with dry land up to it (D59, D69)', () => {
  for (const [name, state, seed] of regions(150)) {
    const rifts = groups(sources(state.map).filter((x) => x.id === RIFT.id).map((x) => x.hex));
    const own = rifts.filter((rift) => rift.some((h) => isClaimed(state.map, h)));
    expect(own, name).toHaveLength(1);
    expect(own[0]!.every((h) => isClaimed(state.map, h) && survey(state.map, h).kind === 'known'), name).toBe(true);
    // The robot stands beside it, not on it.
    expect(Math.min(...own[0]!.map((h) => distance(h, state.bots[0]!.hex)))).toBe(1);
    const ring = LAND_RADIUS + SOURCES.next;
    const second = rifts.find((rift) => rift.some((h) => distance(ORIGIN, h) === ring))!;
    expect(second, name).toBeDefined();
    for (const h of second) expect(survey(state.map, h)).toEqual({ kind: 'fog' });
    const next = second.find((h) => distance(ORIGIN, h) === ring && neighbors(h).some((n) => distance(ORIGIN, n) === ring - 1 && !terrainAt(state.map, n)!.noBuilding))!;
    const step = neighbors(next).find((h) => distance(ORIGIN, h) === ring - 1 && !terrainAt(state.map, h)!.noBuilding)!;
    // The way and the rift cost little, so the first depot soon pays for them.
    let s = settle(play(banked(state, 300), { type: 'scout', hex: next }), seed);
    for (const h of [step, next]) s = play(s, { type: 'claim', hex: h });
    expect(s.expansion.bankedEu).toBeGreaterThanOrEqual(0);
  }
});

test('each hex of a rift takes a Vent Clamp of its own (D69)', () => {
  const start = createInitialState(7);
  const rift = sources(start.map).filter((x) => x.id === RIFT.id && isClaimed(start.map, x.hex)).map((x) => x.hex);
  let s: SimState = { ...start, bots: [{ ...start.bots[0]!, cargo: { scrap: 40 * rift.length * UNIT } }] };
  s = run(settle(play(s, ...rift.map((hex) => ({ type: 'build', kind: 'clamp', hex }) as const)), 7), 1);
  expect(powerReports(s.structures)).toHaveLength(1);
  expect(powerReports(s.structures)[0]).toMatchObject({ supply: rift.length * 2000 });
});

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
  const { map } = createInitialState(1, { chunkSize: 8, side: 4 });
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
