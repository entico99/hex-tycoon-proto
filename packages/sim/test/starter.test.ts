import { expect, test } from 'vitest';
import {
  buildingAt, CORE, deserialize, distance, equals, funds, hexesOf, isClaimed, powerReports, serialize,
  structureById, structureDef, terrainAt, UNIT,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { banked, base, link, networked, play, run, settle, units, via, opened } from './helpers.ts';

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
const core = (s: SimState) => powerReports(s.structures).find((r) => r.grid.hasCore)!;

/** The opening with what the starter loop costs. */
const funded = (seed: number): SimState => {
  const s = opened(seed);
  return { ...s, structures: s.structures.map((x) => ({ ...x, stock: { ...x.stock, scrap: 90 * UNIT, metal: 5 * UNIT } })) };
};

/** Two Extractors, a Grinder, a Waste Processor and an Exploration Depot. */
const starter = (seed: number): SimState => {
  const s = play(
    funded(seed),
    build('extractor', FIELD_1), build('smelter', HOME, 5), build('extractor', FIELD_2), build('processor', FREE), build('depot', OUTSIDE),
  );
  const site = (hex: Axial) => s.jobs.flatMap((j) => (j.type === 'build' && equals(j.hex, hex) ? [j.id] : []))[0]!;
  // The depot stands outside the ring, 2 hexes from the Grinder, so one piece joins them (D42).
  return play(s, via(site(HOME), [WEST], OUTSIDE));
};

test('what each building makes and uses', () => {
  const power = (kind: StructureKind) => structureDef(kind).power;
  expect(CORE).toMatchObject({ makes: 2000, range: 1 });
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
] as const)('%s on the core alone', (_, kinds, demand, speed) => {
  const fields = [FIELD_1, FIELD_2, FIELD_3];
  const load = (focus: boolean) => run(base(...kinds.map((kind): [StructureKind, Axial, Record<string, number>?] =>
    kind === 'extractor' ? [kind, fields.shift() ?? HOME]
      : kind === 'smelter' ? [kind, HOME, { scrap: 20 }] : [kind, WEST, { slag: 20 }]),
  ...(focus ? [['focus', FREE] as [StructureKind, Axial]] : [])), 1);
  const s = load(false);
  expect(core(s)).toMatchObject({ supply: 2000, demand });
  expect(s.structures.map((x) => x.speed)).toEqual(kinds.map(() => speed));
  fields.splice(0, 3, FIELD_1, FIELD_2, FIELD_3);
  // The first Focus doubles the supply.
  const more = Math.min(1000, Math.floor(4_000_000 / demand / 10) * 10);
  expect(load(true).structures.slice(0, -1).map((x) => x.speed)).toEqual(kinds.map(() => more));
});

test('the starter loop fits every region, costs 90 Scrap and 5 Components, and leaves one place in the ring', () => {
  for (let seed = 0; seed < 200; seed++) {
    const start = funded(seed);
    const land = hexesOf(start.map).filter((h) => isClaimed(start.map, h));
    expect(land).toHaveLength(9);
    for (const h of land) expect(terrainAt(start.map, h)!.noBuilding, `seed ${seed}`).toBeFalsy();
    const ordered = starter(seed);
    expect([funds(ordered).scrap, funds(ordered).metal], `seed ${seed}`).toEqual([0, 0]);
    const taken = [...ordered.structures, ...ordered.jobs.filter((j) => j.type === 'build')].map((x) => x.hex);
    const waits = [...taken, ...ordered.jobs.flatMap((j) => (j.type === 'lay' ? [j.hex] : []))];
    const inRing = land.filter((h) => distance(CORE.hex, h) <= CORE.range && !waits.some((t) => equals(t, h)));
    expect(inRing).toEqual([FIELD_3]);
  }
});

test('the starter loop runs on the core alone, and a Focus in its ring gives it full power', () => {
  const built = settle(starter(1));
  const s = run(built, 60 * SECOND);
  for (const kind of ['extractor', 'smelter', 'processor']) {
    for (const x of s.structures.filter((b) => b.kind === kind)) expect(x.speed, kind).toBeGreaterThan(0);
  }
  expect(core(s)).toMatchObject({ supply: 2000 });
  expect(core(s).efficiency).toBeLessThan(1000);
  expect(s.expansion.bankedEu).toBeGreaterThan(built.expansion.bankedEu);
  // Its price comes from the Grinder in play. Here it is simply there.
  const rich = networked({ ...s, structures: s.structures.map((x) => (x.kind === 'yard' ? { ...x, stock: { metal: 50 * UNIT }, stores: 'metal' as const } : x)) });
  const lit = run(settle(play(rich, build('focus', FIELD_3))), SECOND);
  expect(core(lit)).toMatchObject({ supply: 4000, efficiency: 1000 });
});

test('from nothing: buildings out of reach stand still, and the first fields bring a base back', () => {
  // Everything the base has stands far from any power, and its Extractor already gives to a yard out there.
  const far = [{ q: 4, r: 0 }, { q: 4, r: 1 }] as const;
  let s = link(base(['yard', { q: 0, r: -1 }], ['extractor', far[0]], ['yard', far[1]]), 2, 3);
  s = run(banked(s, 0), 10 * SECOND);
  expect(structureById(s, 2)).toMatchObject({ status: 'off-grid', speed: 0 });
  expect(funds(s).scrap).toBe(0);
  // Scrap gathered by hand pays for a new Extractor, so nothing has to be unlinked first.
  s = settle(play(s, { type: 'gather', hex: FIELD_3 }));
  s = play(s, { type: 'build', kind: 'extractor', hex: FIELD_3 });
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
