import { expect, test } from 'vitest';
import {
  applyCommand, buildingAt, claimFrontier, CORRIDOR_TIERS, clearances, deserialize, distance, distanceBudget, goodsTotals, IMPROVEMENTS, ORIGIN, RESEARCH,
  serialize, STRUCTURES, structureById, structureDef, newStructure, techDef, tick, UNIT, workDef,
} from '../src/index.ts';
import type { Axial, Command, SimState, TechId } from '../src/index.ts';
import { banked, base, link, lit, litBase, opened, play, reasonFor, researched, run, settle, units } from './helpers.ts';

// The pace of the slice (D51) and the Research Studio (D53)

const MINUTE = 600;
const HOME = { q: 0, r: 0 };
const research = (tech: TechId): Command => ({ type: 'research', tech });
const withStudio = (s: SimState): SimState => ({ ...s, structures: [...s.structures, newStructure(800, 'studio', HOME)] });
const knows = (state: SimState, ...techs: TechId[]): SimState => ({ ...state, techs });

test('research is paid once from the bank, and refused without a Studio, when it is short, known or not for sale', () => {
  const s = banked(base(['yard', HOME, { scrap: 200, metal: 200 }], ['studio', { q: 1, r: 0 }]), 600);
  const done = play(s, research('waste-relief'));
  expect(done.techs).toEqual(['waste-relief']);
  expect(done.expansion.bankedEu).toBe(0);
  expect(done.structures).toEqual(s.structures);
  expect(reasonFor(done, research('waste-relief'))).toBe('Waste Relief is known already');
  expect(applyCommand(done, research('logistic-channel'))).toEqual({ ok: false, reason: 'Costs 400 EU. Missing: 400 EU', short: true });
  expect(reasonFor(banked(s, 599), research('waste-relief'))).toBe('Costs 600 EU. Missing: 1 EU');
  expect(reasonFor(play(s, { type: 'remove', structure: 2 }), research('waste-relief'))).toBe('Build a Research Studio first');
  expect(reasonFor(play(play(s, { type: 'remove', structure: 2 }), { type: 'build', kind: 'studio', hex: { q: 1, r: 0 } }), research('waste-relief')), 'a Studio on order')
    .toBe('Build a Research Studio first');
  for (const tech of ['power-network', 'electricity'] as const) expect(reasonFor(s, research(tech))).toMatch(/cannot be researched/);
});

test('moving or removing the Studio keeps what is known', () => {
  const s = play(banked(base(['yard', HOME, { metal: 20 }], ['studio', { q: 1, r: 0 }]), 2000), ...RESEARCH.map(research));
  const moved = settle(play(s, { type: 'relocate', structure: 2, hex: { q: 0, r: 1 } }));
  expect(moved.techs).toEqual(RESEARCH);
  const gone = play(moved, { type: 'remove', structure: 2 });
  expect(gone.techs).toEqual(RESEARCH);
  expect(workDef('processor', gone.techs)).not.toBe(structureDef('processor'));
});

test('every unlock stands alone, and claims never bring one', () => {
  expect(RESEARCH.map((t) => techDef(t).eu)).toEqual([400, 600, 800]);
  for (const tech of RESEARCH) {
    expect(play(banked(base(['studio', HOME]), 5000), research(tech)).techs).toEqual([tech]);
    expect(techDef(tech).claims).toBeUndefined();
    const opens = [...STRUCTURES.map((s) => structureDef(s.id)), ...CORRIDOR_TIERS, ...IMPROVEMENTS].some((x) => x.tech === tech);
    expect(opens, tech).toBe(true);
  }
});

test('what is known changes the rates, in whole numbers, and nothing else about a building', () => {
  const all = [...RESEARCH];
  expect(workDef('processor', ['waste-relief']).recipe).toEqual({ consumes: { slag: 200 }, produces: {} });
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

/** A Grinder that never lacks Scrap or room, with one Waste Processor, after it has long settled. */
function grinderSpeed(...techs: TechId[]): number {
  let s = knows(link(link(litBase(['smelter', HOME, { scrap: 20 }], ['processor', { q: -1, r: 1 }], ['depot', { q: -1, r: 0 }]), 1, 3), 1, 2), ...techs);
  s = { ...s, corridors: s.corridors.map((c) => (c.to === 2 ? { ...c, channel: 'waste' as const } : c)) };
  let sum = 0;
  for (let i = 0; i < 32 * MINUTE; i++) {
    s = tick({ ...s, structures: s.structures.map((x) => (x.id === 1 ? { ...x, stock: { ...x.stock, scrap: 20 * UNIT } } : x)) }, 100, 7);
    if (i >= 30 * MINUTE) sum += structureById(s, 1)!.speed;
  }
  return sum / (2 * MINUTE) / 1000;
}

test('Waste Relief lifts a Grinder with one Processor, and still leaves work for a Recycler', () => {
  const speeds = [grinderSpeed(), grinderSpeed('waste-relief')];
  expect(speeds[0]).toBeGreaterThan(0.4);
  expect(speeds[0]).toBeLessThan(0.55);
  expect(speeds[1]).toBeGreaterThan(0.85);
  expect(speeds[1]).toBeLessThan(1);
});

test('totals and the time to clear waste count with research', () => {
  const s = run(litBase(['processor', HOME, { slag: 20 }]), 10);
  const better = run(knows(litBase(['processor', HOME, { slag: 20 }]), 'waste-relief'), 10);
  expect(goodsTotals(s)).toEqual([{ resource: 'slag', made: 0, used: 50 }]);
  expect(goodsTotals(better)).toEqual([{ resource: 'slag', made: 0, used: 200 }]);
  expect(units(better, 1, 'slag')).toBeCloseTo(20 - 0.35, 5);
  const eta = (state: SimState) => clearances(state, structureById(state, 1)!)[0]!.etaMs!;
  expect(eta(better)).toBeLessThan(eta(s) / 2);
});

test('research is saved, and the game plays on the same', () => {
  const s = play(banked(lit(withStudio(opened(3)), { q: 1, r: -1 }), 2000), ...RESEARCH.map(research).slice(0, 2));
  const loaded = deserialize(serialize(s, 3)).state;
  expect(loaded).toEqual(s);
  expect(run(loaded, 100)).toEqual(run(s, 100));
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

test('a Basalt Extractor needs its technology and Basalt Rock, and then works like any other Extractor', () => {
  const ROCK = { q: 1, r: 0 };
  const s = rockAt(lit(base(['yard', { q: 0, r: -1 }, { metal: 40 }], ['smelter', HOME], ['yard', { q: 0, r: 1 }])), ROCK);
  const order = (hex: Axial, staged = false): Command => ({ type: 'build', kind: 'basalt', hex, staged });
  for (const staged of [false, true]) expect(reasonFor(s, order(ROCK, staged))).toBe('Research Basalt Extractor first');
  const open = researched(s, 'basalt-extractor');
  expect(reasonFor(open, order({ q: -1, r: 0 }))).toMatch(/^Cannot stand on (Ash Flat|Scrap Field)$/);
  expect(reasonFor(open, { type: 'build', kind: 'extractor', hex: ROCK })).toBe('Cannot stand on Basalt Rock');
  const built = settle(play(open, order(ROCK)));
  const { id, status } = buildingAt(built, ROCK)!;
  expect(status).toBe('running');
  expect(units(built, 1, 'metal')).toBe(25);

  // Straight into a Grinder, which takes no notice of where its Scrap is from.
  const fed = run(play(built, { type: 'link', from: id, to: 2 }), 300);
  expect(structureById(fed, 2)!.speed).toBeGreaterThan(0);
  expect(units(fed, 2, 'metal')).toBeGreaterThan(5);
  expect(reasonFor(fed, { type: 'link', from: id, to: 3 })).toMatch(/one/i);
  const stored = run(play(built, { type: 'link', from: id, to: 3 }), 300);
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

/** Far off, on the side where the region goes on. West and north of the start it ends 8 hexes out. */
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
    expect((before - s.expansion.bankedEu) / UNIT, `seed ${seed}`).toBeLessThanOrEqual(300);
  }
});
