import { expect, test } from 'vitest';
import {
  applyCommand, autoConnect, blockersOf, buildingAt, claimFrontier, CORRIDOR_TIERS, clearances, deserialize, DIRECTIONS, distance, distanceBudget, funds, goodsTotals, IMPROVEMENTS, ORIGIN, powerReports, RESEARCH, researchProgress,
  serialize, STRUCTURES, structureById, structureDef, newStructure, techDef, tick, UNIT, workDef,
} from '../src/index.ts';
import type { Axial, Command, SimState, TechId } from '../src/index.ts';
import { banked, base, link, facing, lit, litBase, opened, outTo, play, reasonFor, researched, run, settle, turned, units } from './helpers.ts';

// The pace of the slice (D51) and the Research Studio (D53, D54)

const MINUTE = 600;
const HOME = { q: 0, r: 0 };
const research = (tech: TechId): Command => ({ type: 'research', tech });
const knows = (state: SimState, ...techs: TechId[]): SimState => ({ ...state, techs });

const STUDIO = { q: 1, r: 0 };
/** Micro-units of Components in every building, on robots, and used up by research. */
const components = (s: SimState): number =>
  s.structures.reduce((sum, x) => sum + (x.stock.metal ?? 0), 0) +
  RESEARCH.reduce((sum, t) => sum + (s.techs.includes(t) ? techDef(t).components! * UNIT : researchProgress(s, t).used), 0);
/** A yard of Components beside a Studio with power. */
const lab = (metal = 200): SimState => link(litBase(['yard', HOME, { metal }], ['studio', STUDIO]), 1, 2);

test('research is refused without a Studio, twice, when it is known or not for research, and never touches the bank', () => {
  const s = lab();
  const picked = play(s, research('waste-relief'));
  expect(picked.research).toEqual({ active: 'waste-relief', progress: {} });
  expect(picked.techs).toEqual([]);
  expect(reasonFor(picked, research('waste-relief'))).toBe('It is being researched');
  expect(reasonFor(knows(s, 'waste-relief'), research('waste-relief'))).toBe('Waste Relief is known already');
  for (const tech of ['power-network', 'electricity'] as const) expect(reasonFor(s, research(tech))).toMatch(/cannot be researched/);
  const gone = play(s, { type: 'remove', structure: 2 });
  expect(reasonFor(gone, research('waste-relief'))).toBe('Build a Research Studio first');
  expect(reasonFor(play(gone, { type: 'build', kind: 'studio', hex: STUDIO }), research('waste-relief')), 'a Studio on order')
    .toBe('Build a Research Studio first');
  const done = run(picked, 2 * MINUTE);
  expect(done.techs).toEqual(['waste-relief']);
  expect(done.expansion).toEqual(s.expansion);
});

test('a technology uses up exactly its price in Components, and is known the moment it has them all', () => {
  const s = lab();
  for (const tech of RESEARCH) {
    let now = play(s, research(tech));
    while (!now.techs.includes(tech)) {
      now = run(now, 1);
      expect(components(now)).toBe(200 * UNIT);
      expect(now.tick).toBeLessThan(2 * MINUTE);
    }
    expect(now.tick / 10, 'seconds at 1 per second, after the first ones arrive').toBeCloseTo(techDef(tech).components!, 0);
    expect(now.research).toEqual({ active: null, progress: {} });
    // After that it takes no more than fits in, and rests.
    const later = run(now, MINUTE);
    expect(components(later)).toBe(200 * UNIT);
    expect(structureById(later, 2)).toMatchObject({ status: 'idle', speed: 0, wants: 0, stock: { metal: 20 * UNIT } });
  }
});

test('a Studio uses nothing until a technology is picked, pausing keeps what was used, and so does another pick', () => {
  const idle = run(lab(), MINUTE);
  expect(idle.research.progress).toEqual({});
  expect(components(idle)).toBe(200 * UNIT);
  expect(powerReports(idle.structures)[0]!.demand).toBe(0);
  expect(reasonFor(idle, { type: 'research', tech: null })).toBe('Nothing is being researched');

  const some = run(play(idle, research('waste-relief')), 100);
  expect(researchProgress(some, 'waste-relief').used).toBe(10 * UNIT);
  const paused = run(play(some, { type: 'research', tech: null }), MINUTE);
  expect(paused.research).toEqual({ active: null, progress: { 'waste-relief': 10 * UNIT } });
  const other = run(play(paused, research('basalt-extractor')), 50);
  expect(other.research.progress).toEqual({ 'waste-relief': 10 * UNIT, 'basalt-extractor': 5 * UNIT });
  const back = run(play(other, research('waste-relief')), 500);
  expect(back.techs).toEqual(['waste-relief']);
  expect(back.research).toEqual({ active: null, progress: { 'basalt-extractor': 5 * UNIT } });
});

test('without power or Components the Studio stands still, and in a shortage it slows', () => {
  const dark = play(link(base(['yard', HOME, { metal: 200 }], ['studio', STUDIO]), 1, 2), research('waste-relief'));
  expect(structureById(run(dark, 50), 2)).toMatchObject({ status: 'off-grid', speed: 0 });
  expect(run(dark, 50).research.progress).toEqual({});
  const empty = run(play(lab(0), research('waste-relief')), 50);
  expect(structureById(empty, 2)).toMatchObject({ status: 'short-input', speed: 0 });
  expect(blockersOf(structureById(empty, 2)!)).toEqual(['input']);

  // 1.0 for the Studio and 1.5 for a Grinder, out of 2.0.
  const s = link(litBase(['yard', HOME, { metal: 200 }], ['studio', STUDIO], ['smelter', { q: 0, r: 1 }, { scrap: 20 }]), 1, 2);
  const short = run(play(s, research('waste-relief')), 10);
  expect(structureById(short, 2)).toMatchObject({ status: 'short-power', speed: 800 });
});

test('several Studios share the work and together use no more than the price, whatever holds one of them up', () => {
  const s = link(link(litBase(['yard', HOME, { metal: 200 }], ['studio', STUDIO], ['studio', { q: 0, r: 1 }]), 1, 2), 1, 3);
  let now = play(s, research('logistic-channel'));
  while (!now.techs.length) {
    now = run(now, 1);
    expect(components(now)).toBe(200 * UNIT);
    expect(now.tick).toBeLessThan(40 * 10);
  }
  // One that stands in the dark with Components inside never keeps the other from the last bit.
  const far = { ...s, structures: s.structures.map((x) => (x.id === 2 ? { ...x, hex: { q: 5, r: 0 }, stock: { metal: 20 * UNIT } } : x)) };
  const lone = run(play({ ...far, corridors: far.corridors.filter((c) => c.to === 3) }, research('logistic-channel')), MINUTE);
  expect(lone.techs).toEqual(['logistic-channel']);
  expect(units(lone, 2, 'metal')).toBe(20);
});

test('Components reach the Studio like any other good: a Grinder beside it joins by itself, storage only by hand', () => {
  for (const [kind, held, joins] of [['smelter', {}, true], ['yard', { metal: 50 }, false], ['hub', { metal: 50 }, false]] as const) {
    const s = base(['yard', { q: 0, r: -1 }, { metal: 30 }], [kind, { q: -1, r: 0 }, held]);
    const order = { type: 'place', kind: 'studio', hex: HOME, facing: 0, connect: true } as const;
    const built = settle(play(turned(s, 2, 3), order));
    const studio = buildingAt(built, HOME)!.id;
    expect(built.corridors.some((c) => c.from === 2 && c.to === studio), kind).toBe(joins);
    if (joins) continue;
    expect(built.corridors).toEqual([]);
    expect(autoConnect(turned(s, 2, 3), { type: 'build', kind: 'studio', hex: HOME, facing: 0 }).skipped.map((x) => x.reason))
      .toContain('Goods there are used up for research. Link it yourself');
    // Not even with a technology picked does it draw on storage by itself.
    expect(funds(run(play(built, research('waste-relief')), 100))).toEqual(funds(built));
    const linked = run(play(built, { type: 'link', from: 2, to: studio }), 100);
    expect(units(linked, studio, 'metal')).toBeGreaterThan(10);
  }
  // It gives nothing back by corridor, and robots never fetch there. Removing it returns what is inside.
  expect(reasonFor(lab(), { type: 'link', from: 2, to: 1 })).toMatch(/nothing/i);
  const full = run(lab(), MINUTE);
  expect(funds(full).metal).toBe(180 * UNIT);
  expect(funds(play(full, { type: 'remove', structure: 2 })).metal).toBe(200 * UNIT);
});

test('moving or removing the Studio keeps what is known and what was used', () => {
  const some = run(play(knows(lab(), 'logistic-channel'), research('waste-relief')), 100);
  const { research: work } = some;
  const moved = settle(play(play(some, { type: 'unlink', corridor: some.corridors[0]!.id }), { type: 'relocate', structure: 2, hex: { q: 0, r: 1 } }));
  expect(moved.techs).toEqual(['logistic-channel']);
  expect(moved.research.progress['waste-relief']).toBeGreaterThanOrEqual(work.progress['waste-relief']!);
  const gone = play(some, { type: 'remove', structure: 2 });
  expect([gone.techs, gone.research]).toEqual([['logistic-channel'], work]);
  expect(run(gone, 100).research).toEqual(work);
});

test('every unlock stands alone, and taps never bring one', () => {
  expect(RESEARCH.map((t) => techDef(t).components)).toEqual([40, 60, 80, 100]);
  const grounds = STRUCTURES.flatMap((s) => Object.values(structureDef(s.id).terrainTech ?? {}));
  for (const tech of RESEARCH) {
    expect(run(play(lab(), research(tech)), 2 * MINUTE).techs).toEqual([tech]);
    expect(techDef(tech).taps).toBeUndefined();
    const opens = [...STRUCTURES.map((s) => structureDef(s.id)), ...CORRIDOR_TIERS, ...IMPROVEMENTS].some((x) => x.tech === tech) || grounds.includes(tech);
    expect(opens, tech).toBe(true);
  }
});

test('what is known changes the rates, in whole numbers, and nothing else about a building', () => {
  const all = [...RESEARCH];
  expect(workDef('processor', ['waste-relief']).recipe).toEqual({ consumes: { slag: 3000 }, produces: {} });
  // Only the Processor runs faster. Everything else just loses its Waste sooner.
  expect(workDef('smelter', ['waste-relief']).recipe).toEqual(structureDef('smelter').recipe);
  for (const { id } of STRUCTURES) {
    const [plain, better] = [structureDef(id), workDef(id, all)];
    expect(workDef(id, ['power-network'])).toBe(plain);
    expect({ ...better, slots: [], recipe: null }).toEqual({ ...plain, slots: [], recipe: null });
    better.slots.forEach((slot, i) => {
      const was = plain.slots[i]!;
      expect(slot).toEqual(was.absorption ? { ...was, absorption: was.absorption * 1.5 } : was);
    });
    for (const n of Object.values({ ...better.recipe?.consumes, ...better.recipe?.produces })) expect(Number.isInteger(n)).toBe(true);
  }
});

/** The slowest of some Grinders that never lack Scrap or room and share one Waste Processor, after a long time. */
function slowest(grinders: number, minutes: number, ...techs: TechId[]): number {
  const start = knows(base(['processor', HOME], ...Array.from({ length: grinders }, (_, i): ['smelter', Axial] => ['smelter', DIRECTIONS[i]!]),
    ...Array.from({ length: 5 }, (): ['focus', Axial] => ['focus', { q: 0.2, r: 0.2 }])), ...techs);
  let s: SimState = { ...start, corridors: Array.from({ length: grinders }, (_, i) =>
    ({ id: 100 + i, from: 2 + i, to: 1, channel: 'waste', pieces: [], tier: 0, flow: 0, moved: {}, status: 'idle' })) };
  let least = 1000;
  for (let i = 0; i < minutes * MINUTE; i++) {
    s = tick({ ...s, structures: s.structures.map((x) => (x.kind === 'smelter' ? { ...x, stock: { ...x.stock, scrap: 20 * UNIT, metal: 0 } } : x)) }, 100, 7);
    if (i >= (minutes - 1) * MINUTE) least = Math.min(least, ...s.structures.filter((x) => x.kind === 'smelter').map((x) => x.speed));
  }
  return least;
}

test('one Waste Processor keeps up with 3 Grinders, and with 6 after Waste Relief (D60)', () => {
  expect(slowest(3, 20)).toBe(1000);
  const five = slowest(5, 20);
  expect(five).toBeGreaterThan(600);
  expect(five).toBeLessThan(850);
  expect(slowest(6, 20, 'waste-relief')).toBe(1000);
});

test('totals and the time to clear waste count with research', () => {
  const s = run(litBase(['processor', HOME, { slag: 20 }]), 10);
  const better = run(knows(litBase(['processor', HOME, { slag: 20 }]), 'waste-relief'), 10);
  expect(goodsTotals(s)).toEqual([{ resource: 'slag', made: 0, used: 1500 }]);
  expect(goodsTotals(better)).toEqual([{ resource: 'slag', made: 0, used: 3000 }]);
  expect(units(better, 1, 'slag')).toBeCloseTo(20 - 3.15, 5);
  const eta = (state: SimState) => clearances(state, structureById(state, 1)!)[0]!.etaMs!;
  expect(eta(better)).toBeLessThan(eta(s) / 2);
});

test('research is saved half way, and the game plays on the same', () => {
  const start = lit(opened(3), { q: 1, r: -1 });
  const s = run(play(link({
    ...start, nextId: 902, structures: [...start.structures.map((x) => (x.id === 1 ? { ...x, stock: { scrap: 0, metal: 200 * UNIT }, stores: 'metal' as const } : x)), newStructure(901, 'studio', HOME)],
  }, 1, 901), research('waste-relief')), 100);
  const loaded = deserialize(serialize(s, 3)).state;
  expect(loaded).toEqual(s);
  expect(run(loaded, 600)).toEqual(run(s, 600));
  expect(run(s, 600).techs).toEqual(['waste-relief']);
});

test('Belt and Trunk need the Logistic Channel, and what was upgraded before keeps its speed', () => {
  const s = link(base(['extractor', { q: 1, r: 0 }], ['yard', HOME], ['yard', { q: 0, r: -1 }]), 1, 2);
  const upgrade = { type: 'upgrade', corridor: 4 } as const;
  for (const staged of [false, true]) expect(reasonFor(s, { ...upgrade, staged })).toBe('Research Logistic Channel first');
  let now = researched(s, 'logistic-channel');
  for (const tier of [1, 2]) {
    now = settle(play(now, upgrade));
    expect(now.corridors[0]!.tier).toBe(tier);
  }
  const belt = link(s, 2, 3, 1);
  expect(reasonFor(belt, { type: 'upgrade', corridor: 5 })).toBe('Research Logistic Channel first');
  expect(run(belt, 100).corridors[1]!.tier).toBe(1);
  // Unlinking and linking by the player go on as before, at the first tier.
  const again = play(play(now, { type: 'unlink', corridor: 4 }), { type: 'link', from: 1, to: 2 });
  expect(again.corridors[0]!.tier).toBe(0);
});

/** The same region with rock under this hex. */
const rockAt = (s: SimState, { q, r }: Axial): SimState => ({
  ...s,
  map: {
    ...s.map,
    chunks: s.map.chunks.map((c) => ({
      ...c, terrain: [...c.terrain].map((t, i) => (c.cq * 8 + (i % 8) === q && c.cr * 8 + Math.floor(i / 8) === r ? 'r' : t)).join(''),
    })),
  },
});

test('an Extractor stands on Basalt Rock once that is researched, and works there like anywhere else (D67)', () => {
  const ROCK = { q: 1, r: 0 };
  const s = rockAt(lit(base(['yard', { q: 0, r: -1 }, { scrap: 40 }], ['smelter', HOME], ['yard', { q: 0, r: 1 }])), ROCK);
  const order = (hex: Axial, staged = false): Command => ({ type: 'build', kind: 'extractor', hex, facing: outTo(3), staged });
  for (const staged of [false, true]) expect(reasonFor(s, order(ROCK, staged))).toBe('Research Basalt Digging first');
  const open = researched(s, 'basalt-extractor');
  expect(reasonFor(open, order({ q: -1, r: 0 }))).toBe('Cannot stand on Ash Flat');
  const built = settle(play(open, order(ROCK)));
  const { id, status } = buildingAt(built, ROCK)!;
  expect(status).toBe('running');
  expect(units(built, 1, 'scrap')).toBe(20);

  // Straight into a Grinder, which takes no notice of where its Scrap is from.
  const fed = run(play(built, { type: 'link', from: id, to: 2 }), 200);
  expect(structureById(fed, 2)!.speed).toBeGreaterThan(0);
  expect(units(fed, 2, 'metal')).toBeGreaterThan(5);
  expect(reasonFor(fed, { type: 'link', from: id, to: 3 })).toMatch(/one/i);
  const stored = run(play(facing(built, id, outTo(4)), { type: 'link', from: id, to: 3 }), 300);
  expect(structureById(stored, 3)!.stores).toBe('scrap');
  expect(units(stored, 3, 'scrap')).toBeGreaterThan(30);

  // Two of them, a Grinder and a Focus of 2.0: everything slows alike.
  const short = run(play(built, { type: 'link', from: id, to: 2 }), 100);
  expect(structureById(short, id)).toMatchObject({ status: 'short-power' });
  expect(structureById(short, id)!.speed).toBeGreaterThan(0);
  expect(structureById(short, id)!.speed).toBeLessThan(1000);
});

test('the price of land by distance: 50 at the edge of the start, 1426 at 6 hexes, 4264 at 9', () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => distanceBudget(d) / 100)).toEqual([50, 50, 136, 394, 824, 1426, 2200, 3146, 4264]);
});

/** Far off, on the side where the region goes on. North-west and north of the start it ends 8 hexes out. */
const EAST = { q: 14, r: 0 };

/** Claims straight outwards whenever the bank can pay, at a steady income. Returns the minutes to reach each distance. */
function straightRun(euPerMinute: number, minutes: number): Map<number, number> {
  let s = banked(opened(1), 0);
  const reached = new Map<number, number>();
  for (let second = 0; second < minutes * 60; second++) {
    s = { ...s, expansion: { ...s.expansion, bankedEu: s.expansion.bankedEu + Math.round((euPerMinute * UNIT) / 60) } };
    if (!s.jobs.length && !s.bots[0]!.job) {
      const out = claimFrontier(s).reduce((a, b) => {
        const by = distance(EAST, a.hex) - distance(EAST, b.hex);
        return by > 0 || (by === 0 && b.eu < a.eu) ? b : a;
      });
      const result = applyCommand(s, { type: 'claim', hex: out.hex });
      if (result.ok) {
        s = result.state;
        const d = distance(ORIGIN, out.hex);
        if (!reached.has(d)) reached.set(d, second / 60);
      }
    }
    s = run(s, 10, 1);
  }
  return reached;
}

test('a base on Scrap alone settles around 6 hexes, and a better one gets on to 9 within the hour', () => {
  const [scrap, better] = [straightRun(180, 60), straightRun(1000, 60)];
  expect(scrap.get(6)).toBeLessThan(25);
  expect(scrap.get(7)! - scrap.get(6)!).toBeGreaterThan(9);
  expect(scrap.has(9)).toBe(false);
  expect(better.get(9), 'the way to 9 hexes').toBeLessThan(30);
});

test('the cheapest land stays cheap, so five claims come quickly in every region', () => {
  for (let seed = 0; seed < 200; seed++) {
    let s = banked(opened(seed), 100_000);
    const before = s.expansion.bankedEu;
    for (let i = 0; i < 5; i++) {
      const { hex } = claimFrontier(s).reduce((a, b) => (b.eu < a.eu ? b : a));
      s = play(s, { type: 'claim', hex });
    }
    // About two minutes of a single Extractor and depot.
    expect((before - s.expansion.bankedEu) / UNIT, `seed ${seed}`).toBeLessThanOrEqual(350);
  }
});

test('research also ends in a power shortage, however little is left of it (D67)', () => {
  // A Focus of 2.0 for two Extractors, a Grinder and the Studio.
  const s = play(litBase(['studio', HOME, { metal: 20 }], ['extractor', { q: 1, r: 0 }], ['extractor', { q: 0, r: 1 }], ['smelter', { q: 1, r: -1 }, { scrap: 20 }]), research('logistic-channel'));
  const last = { ...s, research: { ...s.research, progress: { 'logistic-channel': 40 * UNIT - 1 } } };
  const done = run(last, 2);
  expect(done.techs).toContain('logistic-channel');
  expect(units(done, 1, 'metal')).toBeCloseTo(20, 4);
});
