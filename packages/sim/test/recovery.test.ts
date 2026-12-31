import { expect, test } from 'vitest';
import {
  buildingAt, createInitialState, distance, equals, funds, haulReach, hexesOf, isClaimed, neighbors, ORIGIN, sourceAt, SOURCES, terrainAt, UNIT,
} from '../src/index.ts';
import type { Axial, SimState, StructureKind } from '../src/index.ts';
import { banked, base, networked, play, reasonFor, run, settle, units } from './helpers.ts';

// No building is free, and still no base can get stuck (D46)

const HOME = { q: 0, r: 0 };
const YARD = { q: 0, r: -1 };
const FIELDS = [{ q: 1, r: 0 }, { q: 0, r: 1 }, { q: 1, r: -1 }];
const build = (kind: StructureKind, hex: Axial) => ({ type: 'build', kind, hex }) as const;
const gather = (hex: Axial) => ({ type: 'gather', hex }) as const;
const grind = (hex: Axial) => ({ type: 'grind', hex }) as const;
const idAt = (s: SimState, hex: Axial) => buildingAt(s, hex)!.id;

test('every region starts with three Scrap Fields that the robot reaches over its own land', () => {
  for (let seed = 0; seed < 200; seed++) {
    const { map, ...rest } = createInitialState(seed);
    const reach = haulReach({ map, ...rest }, ORIGIN);
    const fields = hexesOf(map).filter((h) => isClaimed(map, h) && terrainAt(map, h)!.byHand && reach(h));
    expect(fields.length, `seed ${seed}`).toBeGreaterThanOrEqual(3);
    // One pylon in the middle powers an Extractor on each of the first three.
    expect(fields.filter((h) => distance(ORIGIN, h) <= 1).length, `seed ${seed}`).toBeGreaterThanOrEqual(3);
  }
});

/** The first vent and the free land in between, the way a player would find them. */
const wayToVent = (s: SimState): [Axial, Axial] => {
  const vent = hexesOf(s.map).find((h) => distance(ORIGIN, h) === SOURCES.starter.ring && sourceAt(s.map, h))!;
  const step = neighbors(vent).filter((h) => distance(ORIGIN, h) === 2 && !terrainAt(s.map, h)!.noBuilding)
    .sort((a, b) => Number(isClaimed(s.map, b)) - Number(isClaimed(s.map, a)))[0]!;
  return [step, vent];
};

test('from nothing to a running Grinder and a Waste Processor, in any region', () => {
  for (let seed = 0; seed < 20; seed++) {
    let s = createInitialState(seed);
    const [step, vent] = wayToVent(s);
    s = settle(play(s, { type: 'scout', hex: vent }), seed);
    // The EU of the start pay for the land up to the first vent (D58).
    for (const hex of [step, vent]) if (!isClaimed(s.map, hex)) s = settle(play(s, { type: 'claim', hex }), seed);
    // The robot gathers what the first tap costs, and needs no storage for it.
    for (let i = 0; i < 2; i++) s = settle(play(s, gather(FIELDS[0]!)), seed);
    s = settle(play(s, build('clamp', vent)), seed);
    // One pylon brings its power to all of the first land.
    const land = hexesOf(s.map).filter((h) => isClaimed(s.map, h) && distance(ORIGIN, h) <= 2 && !equals(h, step));
    const spot = land.find((h) => distance(h, vent) <= 4 && FIELDS.every((f) => distance(f, h) <= 2) && distance(ORIGIN, h) <= 2 &&
      ![ORIGIN, YARD, FIELDS[0]!, FIELDS[2]!, { q: -1, r: 0 }].some((x) => equals(x, h)) && !terrainAt(s.map, h)!.noBuilding) ?? FIELDS[1]!;
    s = settle(play(s, gather(FIELDS[0]!)), seed);
    s = settle(play(s, grind(HOME)), seed);
    s = settle(play(s, build('pylon', spot)), seed);
    for (const kind of ['yard', 'extractor'] as const) {
      s = settle(play(s, gather(FIELDS[0]!)), seed);
      s = settle(play(s, build(kind, kind === 'yard' ? YARD : FIELDS[2]!)), seed);
    }
    s = run(play(s, { type: 'link', from: idAt(s, FIELDS[2]!), to: idAt(s, YARD) }), 400, seed);
    s = settle(play(s, build('smelter', HOME)), seed);
    s = run(settle(play(s, { type: 'link', from: idAt(s, YARD), to: idAt(s, HOME) }), seed), 200, seed);
    // Its first Components come straight from the Grinder.
    s = settle(play(s, build('processor', { q: -1, r: 0 })), seed);
    expect(buildingAt(s, { q: -1, r: 0 })?.kind, `seed ${seed}`).toBe('processor');
  }
});

test('whoever spends the first EU elsewhere earns more by hand (D58)', () => {
  let s = banked(createInitialState(1), 0);
  s = settle(play(s, gather(FIELDS[0]!)), 1);
  s = settle(play(s, build('depot', HOME)), 1);
  s = settle(play(s, gather(FIELDS[0]!)), 1);
  s = settle(play(s, grind({ q: -1, r: 0 })), 1);
  s = settle(play(s, { type: 'unload', structure: idAt(s, HOME), resource: 'metal' }), 1);
  expect(s.expansion.bankedEu).toBe(50 * UNIT);
});

test('gathering goes on under any building, so a built-over base with nothing in it recovers', () => {
  const s = banked(base(['yard', YARD], ...FIELDS.map((h): [StructureKind, Axial] => ['yard', h]), ['smelter', HOME]), 0);
  expect(funds(s).scrap).toBe(0);
  const gathered = settle(play(s, gather(FIELDS[1]!)));
  expect(funds(gathered).scrap).toBe(20 * UNIT);
  // It makes room for an Extractor again.
  const cleared = play(gathered, { type: 'remove', structure: idAt(gathered, FIELDS[2]!) });
  expect(buildingAt(settle(play(cleared, build('extractor', FIELDS[2]!))), FIELDS[2]!)?.kind).toBe('extractor');
});

test('an Extractor is paid like any other building: set aside, fetched, and given back', () => {
  const s = base(['yard', YARD, { scrap: 50 }]);
  const ordered = play(s, build('extractor', FIELDS[0]!));
  expect(ordered.jobs[0]!.sources).toEqual([{ from: 1, resource: 'scrap', amount: 20 * UNIT }]);
  expect(units(ordered, 1, 'scrap')).toBe(30);
  expect(units(play(ordered, { type: 'cancel', job: ordered.jobs[0]!.id }), 1, 'scrap')).toBe(50);
  const built = settle(ordered);
  expect(buildingAt(built, FIELDS[0]!)!.paid).toEqual({ scrap: 20 * UNIT });
  expect(funds(play(built, { type: 'remove', structure: idAt(built, FIELDS[0]!) })).scrap).toBeGreaterThanOrEqual(50 * UNIT);
  const off = play(s, { type: 'pickup', kind: 'yard', mode: 'block' });
  expect(reasonFor(off, build('extractor', FIELDS[0]!))).toBe(
    'Costs 20 Scrap. Missing: 20 Scrap. Not used: 50 Scrap in Storage Yard (build pickup is off)');
});

test('with every building type switched off, nothing at all can be built', () => {
  let s = networked(base(['yard', YARD, { scrap: 200, metal: 200 }], ['hub', { q: -1, r: 0 }, { scrap: 50, metal: 100 }]));
  s = play(s, { type: 'pickup', kind: 'yard', mode: 'block' }, { type: 'pickup', kind: 'hub', mode: 'block' });
  for (const kind of ['extractor', 'smelter', 'yard', 'hub', 'processor', 'depot', 'pylon', 'recycler', 'wetland'] as const) {
    expect(reasonFor(s, build(kind, FIELDS[0]!)), kind).toMatch(/Not used: .*build pickup is off/);
  }
});
