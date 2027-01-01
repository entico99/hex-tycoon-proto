import { expect, test } from 'vitest';
import {
  buildingAt, createInitialState, deserialize, newStructure, powerRange, sourceAt, SOURCES, distance, equals, funds, hexesOf, isClaimed, powerReports, serialize,
  structureById, structureDef, terrainAt, UNIT,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { banked, base, link, lit, play, run, settle, units, via, opened, seamed, inFrom, outTo, takesAt } from './helpers.ts';

// The starter base and what it draws (D40)

const HOME = { q: 0, r: 0 };
const [FIELD_1, FIELD_2, FIELD_3] = [{ q: 1, r: 0 }, { q: 0, r: 1 }, { q: 1, r: -1 }];
const WEST = { q: -1, r: 0 };
const FREE = { q: -1, r: 1 };
const OUTSIDE = { q: -1, r: -1 };
const SECOND = 10;

const build = (kind: StructureKind, hex: Axial, facing = 0): Command =>
  ({ type: 'place', kind, hex, facing, connect: true });
const at = (s: SimState, hex: Axial) => buildingAt(s, hex)!;
const power = (s: SimState) => powerReports(s.structures)[0]!;

/** The opening with what the starter loop costs. */
const funded = (seed: number): SimState => {
  const s = opened(seed);
  return { ...s, structures: s.structures.map((x) => ({ ...x, stock: { ...x.stock, scrap: 90 * UNIT, metal: 20 * UNIT } })) };
};

/** Taps stand on seams in the older of these tests, so that they can be next to everything. A Focus, two Extractors, a Grinder, a Waste Processor and an Exploration Depot. */
const starter = (seed: number): SimState => {
  const s = play(
    seamed(funded(seed), FIELD_3),
    build('focus', FIELD_3), build('extractor', FIELD_1, outTo(3)), build('smelter', HOME, inFrom(5)), build('extractor', FIELD_2, outTo(2)), build('processor', FREE, takesAt(1)), build('depot', OUTSIDE),
  );
  const site = (hex: Axial) => s.jobs.flatMap((j) => (j.type === 'build' && equals(j.hex, hex) ? [j.id] : []))[0]!;
  // The depot stands outside the ring, 2 hexes from the Grinder, so one piece joins them (D42).
  return play(s, via(site(HOME), [WEST], OUTSIDE));
};

test('what each building makes and uses', () => {
  const power = (kind: StructureKind) => structureDef(kind).power;
  expect(power('focus')).toEqual({ makes: 2000, range: 2 });
  expect(power('extractor')).toEqual({ uses: 1000 });
  expect(power('smelter')).toEqual({ uses: 1500 });
  expect(power('processor')).toEqual({ uses: 500 });
  for (const kind of ['yard', 'hub', 'depot', 'wetland'] as const) expect(power(kind), kind).toBeUndefined();
});

test.each([
  ['1 Extractor', ['extractor'], 1000, 1000],
  ['2 Extractors', ['extractor', 'extractor'], 2000, 1000],
  ['1 Extractor and the Grinder', ['extractor', 'smelter'], 2500, 800],
  ['2 Extractors, Grinder and Processor', ['extractor', 'extractor', 'smelter', 'processor'], 4000, 500],
  ['3 Extractors, Grinder and Processor', ['extractor', 'extractor', 'extractor', 'smelter', 'processor'], 5000, 400],
] as const)('%s on one Focus', (_, kinds, demand, speed) => {
  const fields = [FIELD_1, FIELD_2, FIELD_3];
  const load = (focus: boolean) => run(lit(base(...kinds.map((kind): [StructureKind, Axial, Record<string, number>?] =>
    kind === 'extractor' ? [kind, fields.shift() ?? HOME]
      : kind === 'smelter' ? [kind, HOME, { scrap: 20 }] : [kind, WEST, { slag: 20 }]),
  ...(focus ? [['focus', FREE] as [StructureKind, Axial]] : []))), 1);
  const s = load(false);
  expect(power(s)).toMatchObject({ supply: 2000, demand });
  expect(s.structures.slice(0, -1).map((x) => x.speed)).toEqual(kinds.map(() => speed));
  fields.splice(0, 3, FIELD_1, FIELD_2, FIELD_3);
  // A second Focus doubles the supply.
  const more = Math.min(1000, Math.floor(4_000_000 / demand / 10) * 10);
  expect(load(true).structures.slice(0, -2).map((x) => x.speed)).toEqual(kinds.map(() => more));
});

test('the starter loop fits every region, costs 90 Scrap and 20 Components, and fills the first ring', () => {
  for (let seed = 0; seed < 200; seed++) {
    const start = funded(seed);
    const land = hexesOf(start.map).filter((h) => isClaimed(start.map, h));
    expect(land).toHaveLength(15);
    for (const h of land) expect(terrainAt(start.map, h)!.noBuilding, `seed ${seed}`).toBeFalsy();
    const ordered = starter(seed);
    expect([funds(ordered).scrap, funds(ordered).metal], `seed ${seed}`).toEqual([0, 0]);
    const taken = [...ordered.structures, ...ordered.jobs.filter((j) => j.type === 'build')].map((x) => x.hex);
    const waits = [...taken, ...ordered.jobs.flatMap((j) => (j.type === 'lay' ? [j.hex] : []))];
    expect(land.filter((h) => distance(HOME, h) <= 1 && !waits.some((t) => equals(t, h)))).toEqual([]);
    // Everything that uses power is in reach of the Focus.
    expect(taken.every((h) => equals(h, OUTSIDE) || distance(FIELD_3, h) <= 2)).toBe(true);
  }
});

/** The land and the vent that a new game really has (D59). */
test('the first loop fits around the first vent, in reach of its clamp, with no claim and room left for corridors', () => {
  const VENT = { q: 0, r: -1 };
  for (let seed = 0; seed < 100; seed++) {
    const fresh = createInitialState(seed);
    expect(sourceAt(fresh.map, VENT), `seed ${seed}`).toBe(SOURCES.starter.id);
    const land = hexesOf(fresh.map).filter((h) => isClaimed(fresh.map, h));
    expect(land).toHaveLength(15);
    for (const h of land) {
      expect(terrainAt(fresh.map, h)!.noBuilding, `seed ${seed}`).toBeFalsy();
      expect(distance(VENT, h)).toBeLessThanOrEqual(powerRange({ kind: 'clamp' }));
    }
    let s: SimState = { ...fresh, bots: [{ ...fresh.bots[0]!, cargo: { scrap: 180 * UNIT } }], structures: [newStructure(500, 'hub', { q: 1, r: -3 }, { metal: 30 })], nextId: 501 };
    for (const [kind, hex, facing] of [
      ['clamp', VENT], ['smelter', HOME, inFrom(5)], ['extractor', FIELD_1, outTo(3)], ['extractor', FIELD_2, outTo(2)], ['processor', FREE, takesAt(1)], ['yard', WEST], ['depot', { q: -2, r: 0 }],
    ] as [StructureKind, Axial, number?][]) s = settle(play(s, build(kind, hex, facing ?? 0)), seed);
    s = play(s, { type: 'link', from: at(s, WEST).id, to: at(s, { q: -2, r: 0 }).id });
    s = run(s, 60 * SECOND, seed);
    const speeds = s.structures.filter((x) => structureDef(x.kind).power?.uses).map((x) => x.speed);
    expect(speeds, `seed ${seed}`).toHaveLength(4);
    expect(Math.min(...speeds), `seed ${seed}`).toBeGreaterThan(0);
    // Two Extractors into the Grinder, its Waste to the processor and its Components over the yard to the depot.
    expect(s.corridors).toHaveLength(5);
    expect(s.expansion).toMatchObject({ claims: 0 });
    expect(s.expansion.bankedEu).toBeGreaterThan(fresh.expansion.bankedEu);
    expect(land.filter((h) => !buildingAt(s, h)).length).toBeGreaterThanOrEqual(5);
  }
}, 20_000); // a minute of play in 100 regions

test('from a new game to the first Junction, with one way into each Waste Processor (D67)', () => {
  const VENT = { q: 0, r: -1 };
  const STUDIO = { q: -1, r: -1 };
  for (const seed of [0, 7, 42]) {
    let s = createInitialState(seed);
    const gather = (times: number) => {
      const field = hexesOf(s.map).find((h) => isClaimed(s.map, h) && terrainAt(s.map, h)!.byHand && !buildingAt(s, h) && !equals(h, FIELD_1) && !equals(h, FIELD_2)) ?? FIELD_2;
      for (let i = 0; i < times; i++) s = settle(play(s, { type: 'gather', hex: field }), seed);
    };
    // Every good in it was gathered by hand or made here.
    for (const [kind, hex, facing, trips] of [
      ['clamp', VENT, 0, 2], ['smelter', HOME, inFrom(5), 2], ['extractor', FIELD_1, outTo(3), 1], ['yard', WEST, 0, 1],
    ] as [StructureKind, Axial, number, number][]) {
      gather(trips);
      s = settle(play(s, build(kind, hex, facing)), seed);
    }
    const until = (is: () => boolean) => {
      for (let i = 0; i < 6000 && !is(); i++) s = run(s, 1, seed);
      expect(is(), `seed ${seed}`).toBe(true);
    };
    const saved = (n: number) => until(() => units(s, at(s, WEST).id, 'metal') >= n);
    saved(5);
    s = settle(play(s, build('processor', FREE, takesAt(1))), seed);
    saved(10);
    s = settle(play(s, build('studio', STUDIO)), seed);
    s = play(s, { type: 'link', from: at(s, WEST).id, to: at(s, STUDIO).id }, { type: 'research', tech: 'logistic-channel' });
    until(() => s.techs.includes('logistic-channel'));
    expect(at(s, HOME).venting).toBe(false);
    // Ten minutes at most, all by one Grinder and one vent.
    expect(s.elapsedMs).toBeLessThan(10 * 60_000);
  }
});

test('the starter loop runs on one Focus, and a second one gives it full power', () => {
  const built = settle(starter(1));
  const s = run(built, 60 * SECOND);
  for (const kind of ['extractor', 'smelter', 'processor']) {
    for (const x of s.structures.filter((b) => b.kind === kind)) expect(x.speed, kind).toBeGreaterThan(0);
  }
  expect(power(s)).toMatchObject({ supply: 2000 });
  expect(power(s).efficiency).toBeLessThan(1000);
  expect(s.expansion.bankedEu).toBeGreaterThan(built.expansion.bankedEu);
  // Its price comes from the Grinder in play. Here it is simply there.
  const rich = banked({ ...s, structures: s.structures.map((x) => (x.kind === 'yard' ? { ...x, stock: { metal: 50 * UNIT }, stores: 'metal' as const } : x)) }, 500);
  const more = run(settle(play(seamed(rich, { q: 2, r: -1 }), build('focus', { q: 2, r: -1 }))), SECOND);
  expect(power(more)).toMatchObject({ supply: 4000, efficiency: 1000 });
});

test('from nothing: buildings out of reach stand still, and the first fields bring a base back', () => {
  // Everything the base has stands far from any power, and its Extractor already gives to a yard out there.
  const far = [{ q: 4, r: 0 }, { q: 4, r: 1 }] as const;
  let s = link(base(['yard', { q: 0, r: -1 }], ['extractor', far[0]], ['yard', far[1]]), 2, 3);
  s = run(banked(s, 0), 10 * SECOND);
  expect(structureById(s, 2)).toMatchObject({ status: 'off-grid', speed: 0 });
  expect(funds(s).scrap).toBe(0);
  // Work by hand pays for a new Focus and a new Extractor, so nothing has to be unlinked first.
  for (let i = 0; i < 4; i++) s = settle(play(s, { type: 'gather', hex: FIELD_3 }));
  for (let i = 0; i < 3; i++) s = settle(play(s, { type: 'grind', hex: HOME }));
  s = settle(play(seamed(s, HOME), build('focus', HOME)));
  s = play(s, { type: 'build', kind: 'extractor', hex: FIELD_3, facing: outTo(3) });
  s = play(s, { type: 'link', from: s.nextId - 1, to: 1 });
  s = run(settle(s), 60 * SECOND);
  expect(units(s, 1, 'scrap')).toBeGreaterThan(30);
});

test('a waste jam without any power still clears by itself', () => {
  const s = run(base(['processor', { q: 5, r: 0 }, { slag: 10 }], ['smelter', { q: 6, r: 0 }, { slag: 30 }]), 10 * SECOND);
  expect(structureById(s, 1)).toMatchObject({ status: 'off-grid', speed: 0 });
  expect(units(s, 1, 'slag')).toBeLessThan(10);
  expect(units(s, 2, 'slag')).toBeLessThan(30);
});

test('the starter base survives saving, and plays on the same', () => {
  const s = run(settle(starter(3)), 20 * SECOND);
  const loaded = deserialize(serialize(s, 3)).state;
  expect(loaded).toEqual(s);
  expect(run(loaded, 100)).toEqual(run(s, 100));
  expect(at(loaded, HOME).kind).toBe('smelter');
});
