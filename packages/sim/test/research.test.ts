import { expect, test } from 'vitest';
import {
  applyCommand, claimFrontier, clearances, deserialize, distance, distanceBudget, goodsTotals, IMPROVEMENTS, ORIGIN, RESEARCH,
  serialize, STRUCTURES, structureById, structureDef, techDef, tick, UNIT, workDef,
} from '../src/index.ts';
import type { Command, SimState, TechId } from '../src/index.ts';
import { banked, base, link, lit, litBase, opened, play, reasonFor, run, units } from './helpers.ts';

// The pace of the slice: steep claims and research that eases waste (D51)

const MINUTE = 600;
const HOME = { q: 0, r: 0 };
const research = (tech: TechId): Command => ({ type: 'research', tech });
const knows = (state: SimState, ...techs: TechId[]): SimState => ({ ...state, techs });

test('research is paid once from the bank, and refused when it is short, known or not for sale', () => {
  const s = banked(base(['yard', HOME, { scrap: 200, metal: 200 }]), 300);
  const done = play(s, research('better-processing'));
  expect(done.techs).toEqual(['better-processing']);
  expect(done.expansion.bankedEu).toBe(0);
  expect(done.structures).toEqual(s.structures);
  expect(reasonFor(done, research('better-processing'))).toBe('Better Processing is known already');
  expect(applyCommand(done, research('better-venting'))).toEqual({ ok: false, reason: 'Costs 600 EU. Missing: 600 EU', short: true });
  expect(reasonFor(banked(s, 299), research('better-processing'))).toBe('Costs 300 EU. Missing: 1 EU');
  for (const tech of ['power-network', 'electricity'] as const) expect(reasonFor(s, research(tech))).toMatch(/cannot be researched/);
});

test('every unlock stands alone, and claims never bring one', () => {
  expect(RESEARCH.map((t) => techDef(t).eu)).toEqual([300, 600, 1200]);
  for (const tech of RESEARCH) {
    expect(play(banked(base(), 5000), research(tech)).techs).toEqual([tech]);
    expect(techDef(tech).claims).toBeUndefined();
    expect(IMPROVEMENTS.some((i) => i.tech === tech)).toBe(true);
  }
});

test('what is known changes the rates, in whole numbers, and nothing else about a building', () => {
  const all = [...RESEARCH];
  expect(workDef('processor', ['better-processing']).recipe).toEqual({ consumes: { slag: 200 }, produces: {} });
  expect(workDef('recycler', ['high-flow-recycling'])).toMatchObject({
    recipe: { consumes: { slag: 1000, water: 2000 }, produces: { scrap: 500 } }, power: { uses: 1000 },
  });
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

test('each unlock lifts a Grinder with one Processor, and together they still leave work for a Recycler', () => {
  const speeds = [grinderSpeed(), grinderSpeed('better-processing'), grinderSpeed('better-processing', 'better-venting')];
  expect(speeds[0]).toBeGreaterThan(0.4);
  expect(speeds[0]).toBeLessThan(0.55);
  expect(speeds[1]).toBeGreaterThan(0.7);
  expect(speeds[2]).toBeGreaterThan(0.85);
  expect(speeds[2]).toBeLessThan(1);
});

test('totals and the time to clear waste count with research', () => {
  const s = run(litBase(['processor', HOME, { slag: 20 }]), 10);
  const better = run(knows(litBase(['processor', HOME, { slag: 20 }]), 'better-processing', 'better-venting'), 10);
  expect(goodsTotals(s)).toEqual([{ resource: 'slag', made: 0, used: 50 }]);
  expect(goodsTotals(better)).toEqual([{ resource: 'slag', made: 0, used: 200 }]);
  expect(units(better, 1, 'slag')).toBeCloseTo(20 - 0.35, 5);
  const eta = (state: SimState) => clearances(state, structureById(state, 1)!)[0]!.etaMs!;
  expect(eta(better)).toBeLessThan(eta(s) / 2);
});

test('research is saved, and the game plays on the same', () => {
  const s = play(banked(lit(opened(3), { q: 1, r: -1 }), 2000), ...RESEARCH.map(research).slice(0, 2));
  const loaded = deserialize(serialize(s, 3)).state;
  expect(loaded).toEqual(s);
  expect(run(loaded, 100)).toEqual(run(s, 100));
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
