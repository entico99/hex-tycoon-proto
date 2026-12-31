import { expect, test } from 'vitest';
import {
  buildingAt, createInitialState, distance, funds, haulReach, hexesOf, isClaimed, ORIGIN, terrainAt, UNIT,
} from '../src/index.ts';
import type { Axial, SimState, StructureKind } from '../src/index.ts';
import { banked, base, networked, play, reasonFor, run, settle, units, outTo } from './helpers.ts';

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

test('from nothing to a running Grinder and a Waste Processor on the first land, in any region (D59)', () => {
  const [VENT, YARD, FIELD, GRINDER, WASTE] = [{ q: 0, r: -1 }, HOME, FIELDS[0]!, FIELDS[1]!, { q: -1, r: 1 }];
  for (let seed = 0; seed < 20; seed++) {
    let s = createInitialState(seed);
    // The robot gathers what the first tap costs, and needs no storage, no claim and no pylon for it.
    for (let i = 0; i < 2; i++) s = settle(play(s, gather(FIELD)), seed);
    s = settle(play(s, build('clamp', VENT)), seed);
    for (const [kind, hex] of [['yard', YARD], ['extractor', FIELD]] as const) {
      s = settle(play(s, gather(FIELD)), seed);
      s = settle(play(s, { ...build(kind, hex), facing: kind === 'extractor' ? outTo(3) : 0 }), seed);
    }
    s = run(play(s, { type: 'link', from: idAt(s, FIELD), to: idAt(s, YARD) }), 400, seed);
    s = settle(play(s, build('smelter', GRINDER)), seed);
    s = run(settle(play(s, { type: 'link', from: idAt(s, YARD), to: idAt(s, GRINDER) }), seed), 200, seed);
    // Its first Components come straight from the Grinder.
    s = settle(play(s, build('processor', WASTE)), seed);
    expect(buildingAt(s, WASTE)?.kind, `seed ${seed}`).toBe('processor');
    expect(s.expansion.claims).toBe(0);
  }
});

test('the first EU can be earned by hand, without any power (D59)', () => {
  let s = createInitialState(1);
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
