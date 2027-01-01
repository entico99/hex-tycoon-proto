import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { banked, base, link, lit, opened, play, run, settle, small, seamed, withSource, outTo } from './helpers.ts';
import {
  createInitialState, generateDeposits, generateMap, LAND_RADIUS, ORIGIN, START,
  credit,
  deserialize,
  funds,
  buildingAt,
  hexesOf,
  isClaimed,
  isSeen,
  lineProblem,
  linesOf,
  loadGame,
  OutdatedError,
  migrate,
  newStructure,
  NO_DEPOSIT,
  OLDEST_PLAYABLE,
  SAVE_VERSION,
  SaveError,
  serialize,
  structureById,
  sumAmounts,
  terrainAt,
  UNIT,
  wrongEnd,
} from '../src/index.ts';
import type { Amounts, SimState } from '../src/index.ts';

const stocked = (state: SimState, units: number): SimState => ({
  ...state,
  structures: state.structures.map((s, i) => (
    i === 0 ? { ...s, stock: { ...s.stock, scrap: units * UNIT, metal: units * UNIT } } : s
  )),
});

/** A game without what versions 24 to 26 note, sources, unlinked pairs and what moved, to compare it with older saves. */
const bare = ({ unlinked: _, ...state }: SimState, before: OldState) => {
  // Version 25 also turns Grinders and Extractors, which has a test of its own (D62).
  const was = <T extends { id: number }>(x: T): T => {
    const old = [...before.structures, ...before.jobs, ...before.bots.map((b: OldState) => b.job)].find((o: OldState) => o?.id === x.id);
    return old && 'facing' in old ? { ...x, facing: old.facing } : x;
  };
  return {
    ...state, structures: state.structures.map((x) => ({ ...was(x), source: undefined })), jobs: state.jobs.map(was),
    bots: state.bots.map((b) => ({ ...b, job: b.job && was(b.job) })),
    corridors: state.corridors.map((c) => ({ ...c, moved: undefined })),
  };
};

/** Mid-step, with a corridor, an active job and most kinds of waiting ones, so every part of the state is in the save. */
const busy = () =>
  run(
    play(
      settle(
        play(
          { ...stocked(opened(7), 100), techs: ['logistic-channel'] },
          { type: 'build', kind: 'extractor', hex: { q: 1, r: -1 }, facing: outTo(3) },
          { type: 'link', from: 2, to: 1 },
          { type: 'build', kind: 'processor', hex: { q: 0, r: 1 } },
        ),
      ),
      { type: 'build', kind: 'smelter', hex: { q: -1, r: 0 } },
      { type: 'scout', hex: { q: 3, r: 0 } },
      { type: 'link', from: 1, to: 5, staged: true },
      { type: 'upgrade', corridor: 3, staged: true },
      { type: 'relocate', structure: 4, hex: { q: -1, r: 1 }, staged: true },
      { type: 'retool' },
    ),
    3,
  );
const good = () => JSON.parse(serialize(busy(), 7));
const broken = (change: (state: any) => void) => {
  const save = good();
  change(save.state);
  return JSON.stringify(save);
};

test('round trip', () => {
  const state = busy();
  expect(state.bots[0]!.next).not.toBeNull();
  expect(state.bots[0]!.job).not.toBeNull();
  expect(state.corridors).toHaveLength(1);
  const loaded = deserialize(serialize(state, 7));
  expect(loaded).toEqual({ format: 'hex-tycoon-save', version: SAVE_VERSION, seed: 7, state });
  expect(run(loaded.state, 300)).toEqual(run(state, 300));
});

test.each([
  ['not JSON', '{oops'],
  ['null', 'null'],
  ['another format', '{"format":"other"}'],
  ['no version', JSON.stringify({ ...good(), version: undefined })],
  ['a newer version', JSON.stringify({ ...good(), version: SAVE_VERSION + 1 })],
  ['no state', JSON.stringify({ ...good(), state: null })],
  ['a bad seed', JSON.stringify({ ...good(), seed: 1.5 })],
  ['a bad chunk', broken((s) => (s.map.chunks = [{}]))],
  ['unknown terrain', broken((s) => (s.map.chunks[0].terrain = '?'.repeat(64)))],
  ['short fog data', broken((s) => (s.map.chunks[0].seen = '1'))],
  ['an unknown structure', broken((s) => (s.structures[0].kind = 'turret'))],
  ['a missing stock entry', broken((s) => delete s.structures[0].stock.scrap)],
  ['a fractional amount', broken((s) => (s.structures[0].stock.scrap = 0.5))],
  ['a structure off the map', broken((s) => (s.structures[0].hex = { q: 99, r: 0 }))],
  ['a corridor to nowhere', broken((s) => (s.corridors[0].to = 99))],
  ['a corridor of pieces that are not there', broken((s) => (s.corridors[0].pieces = [77]))],
  ['a piece with one side', broken((s) => (s.pieces = [{ id: 0, hex: { q: 0, r: 0 }, in: 1, out: 1, channel: 'solids', tier: 0 }]))],
  ['no pieces', broken((s) => delete s.pieces)],
  ['a bad tier', broken((s) => (s.corridors[0].tier = 9))],
  ['an unknown deposit', broken((s) => (s.map.chunks[0].deposits = '?'.repeat(64)))],
  ['an unknown technology', broken((s) => (s.techs = ['magic']))],
  ['no purchase price', broken((s) => delete s.structures[1].paid)],
  ['a repeated id', broken((s) => (s.corridors[0].id = 1))],
  ['a job of an unknown type', broken((s) => (s.jobs[0].type = 'raid'))],
  ['a job without its kind', broken((s) => delete s.bots[0].job.kind)],
  ['a planned corridor to nowhere', broken((s) => (s.jobs[2].to = 99))],
  ['an upgrade of nothing', broken((s) => (s.jobs[3].corridor = 1))],
  ['a bot off the map', broken((s) => (s.bots[0].hex = null))],
  ['a pace of zero', broken((s) => (s.bots[0].maxStepTicks = 0))],
  ['a bank that is no number', broken((s) => delete s.expansion.bankedEu)],
  ['a filter for nothing', broken((s) => (s.structures[0].refuses = ['magic']))],
  ['a yard that stores waste', broken((s) => (s.structures[0].stores = 'slag'))],
  ['a good set for an extractor', broken((s) => (s.structures[1].stores = 'scrap'))],
  ['no cut flag', broken((s) => delete s.structures[0].cutOff)],
  ['no ecology', broken((s) => delete s.ecology)],
  ['ecology above its limit', broken((s) => (s.ecology[0][0] = 100_001))],
  ['ecology for too few hexes', broken((s) => s.ecology[0].pop())],
  ['a job that lost its load', broken((s) => delete s.bots[0].job.carried)],
  ['a job with goods from nowhere', broken((s) => (s.bots[0].job.sources = [{ from: 99, resource: 'scrap', amount: 1 }]))],
  ['a job with a source of nothing', broken((s) => (s.bots[0].job.sources = [{ from: 1, resource: 'magic', amount: 1 }]))],
  ['a bot without its backpack', broken((s) => delete s.bots[0].cargo)],
  ['no pickup switches', broken((s) => delete s.pickup)],
  ['an unknown pickup switch', broken((s) => (s.pickup = { yard: 'maybe' }))],
  ['a job without its EU', broken((s) => delete s.jobs[0].paidEu)],
  ['no bots', broken((s) => (s.bots = []))],
  ['more bots than the fleet allows', broken((s) => (s.bots = Array(9).fill(s.bots[0])))],
  ['unknown tools', broken((s) => (s.tooling = 9))],
  ['a negative claim index', broken((s) => (s.expansion.claims = -1))],
  ['a corridor of an unknown tier', broken((s) => (s.corridors[0].tier = 9))],
])('rejects %s', (_name, json) => {
  expect(() => deserialize(json)).toThrow(SaveError);
});

test('migrations run in order, one version at a time', () => {
  const steps = {
    1: (s: Record<string, unknown>) => ({ ...s, log: ['1to2'] }),
    2: (s: Record<string, unknown>) => ({ ...s, log: [...(s['log'] as string[]), '2to3'] }),
  };
  expect(migrate({ version: 1 }, steps, 3)).toEqual({ version: 3, log: ['1to2', '2to3'] });
  expect(migrate({ version: 3 }, steps, 3)).toEqual({ version: 3 });
});

test('a missing migration is an error', () => {
  expect(() => migrate({ version: 1 }, {}, 2)).toThrow(SaveError);
});

test('a Phase 0 save gets a region from its seed and keeps its clock', () => {
  const old =
    '{"format":"hex-tycoon-save","version":1,"seed":7,"state":{"tick":42,"elapsedMs":4200,' +
    '"probe":123,"map":{"chunkSize":8,"chunks":[{"cq":0,"cr":0}]}}}';
  expect(deserialize(old).state).toEqual({ ...createInitialState(7), tick: 42, elapsedMs: 4200 });
});

type OldState = any;
/** What storage holds, also in a save from before backpacks could hold goods without a job. */
const heldBefore = (state: OldState) => funds({ ...state, bots: [] });
/** Everything that version 16 no longer has a price for (D41), with what was paid back in storage. */
const paidBack = (old: OldState): OldState => {
  const owed: Amounts[] = old.corridors.map((c: { paid: Amounts }) => c.paid);
  const freed = (job: OldState) => {
    if (!['link', 'upgrade', 'relocate'].includes(job?.type)) return job;
    owed.push(job.paid);
    return { ...job, paid: {}, sources: [], carried: {}, delivered: {} };
  };
  const corridors = old.corridors.map(({ paid: _, ...c }: OldState) => c);
  const state = { ...old, corridors, jobs: old.jobs.map(freed), bots: old.bots.map((b: OldState) => ({ ...b, job: freed(b.job) })) };
  return credit(state, sumAmounts(...owed));
};

/** What version 17 adds: pieces, with ids of their own (D42). "laid" says which hexes each long corridor takes. */
const withPieces = (old: OldState, state: SimState, laid: Record<number, string> = {}): OldState => {
  const hexes = Object.fromEntries(state.corridors.filter((c) => c.pieces.length > 0).map((c) => (
    [c.id, c.pieces.map((id) => state.pieces.find((p) => p.id === id)!.hex).map(({ q, r }) => `${q},${r}`).join(' ')])));
  expect(hexes).toEqual(laid);
  const pieces = (id: number) => state.corridors.find((c) => c.id === id)?.pieces ?? [];
  return {
    ...old, nextId: old.nextId + state.pieces.length, pieces: state.pieces,
    corridors: old.corridors.map((c: { id: number }) => ({ ...c, pieces: pieces(c.id) })),
  };
};

/** What versions 11 and 18 add to a job. One under way before version 11 has all of its goods at the site. */
const withLoad = (job: OldState, isAtSite = false) => ({ ...job, sources: [], carried: {}, delivered: isAtSite ? job.paid : {} });

/** From version 22. */
const NO_RESEARCH = { active: null, progress: {} };

const fixture = (version: number) => {
  const json = readFileSync(join(import.meta.dirname, `fixtures/save-v${version}.json`), 'utf8');
  const { state: old, seed } = JSON.parse(json);
  // Water came with version 13, and only to land that was still in the fog.
  const fresh = generateMap(seed, 8, old.map.chunks).chunks;
  const flood = (chunk: { terrain: string; seen: string }, c: number) => ({
    ...chunk,
    terrain: [...chunk.terrain].map((x, i) => (chunk.seen[i] === '0' && fresh[c]!.terrain[i] === 'w' ? 'w' : x)).join(''),
  });
  // Sides came with version 14, all on Auto, and the speed a building wants with version 15.
  const turned = (x: { kind?: string } | null) => (x?.kind ? { ...x, facing: 0 } : x);
  return {
    json,
    old: {
      pickup: {}, // from version 18
      research: NO_RESEARCH,
      ...old,
      map: { ...old.map, chunks: old.map.chunks.map(flood) },
      structures: old.structures.map((x: { kind: string; speed?: number }) => ({
        ...turned(x), wants: x.speed, forced: ['yard', 'hub'].includes(x.kind) ? Array(6).fill(null) : [],
      })),
      ...(old.jobs ? { jobs: old.jobs.map(turned), bots: old.bots.map((b: { job: object | null }) => ({ ...b, job: turned(b.job), cargo: {} })) } : {}),
    },
  };
};

test('a version 2 save gets deposits, but never under land that was already seen', () => {
  const { json, old } = fixture(2);
  const { state, seed } = deserialize(json);
  expect(state.techs).toEqual([]);
  expect(state.structures.map((s) => s.paid)).toEqual([{}, {}, { scrap: 30 * UNIT }]);
  expect(state).toMatchObject({ tick: old.tick, nextId: old.nextId + 1 });
  expect(state.pieces).toMatchObject([{ hex: { q: 0, r: 0 }, in: 0, out: 3 }]); // the long corridor (D42)
  const fresh = generateDeposits(seed, { chunkSize: 8, chunks: old.map.chunks }, ORIGIN, { radius: LAND_RADIUS, rift: START.rift });
  state.map.chunks.forEach((chunk, c) => {
    expect(chunk).toMatchObject(old.map.chunks[c]);
    [...chunk.deposits].forEach((code, i) => {
      expect(code).toBe(chunk.seen[i] === '0' ? fresh[c]![i] : NO_DEPOSIT);
    });
  });
});

/** Since version 19 a base that used power gets the price of a Crystal Focus, in Components (D48). */
const FOCUS_PRICE = 15;
const credited = <S>(state: S): S => credit(state as SimState, { metal: FOCUS_PRICE * UNIT }) as S;
const withFocus = ([scrap, metal]: number[]) => [scrap!, metal! + FOCUS_PRICE * UNIT];

test('a version 3 save turns its tasks into a plan and returns the money', () => {
  const { json, old } = fixture(3);
  const { state } = deserialize(json);
  expect(state.map).toEqual(old.map);
  expect(state.bots).toEqual([
    { hex: { q: 2, r: 0 }, next: { q: 2, r: -1 }, stepTicks: 0, maxStepTicks: null, spareMs: 0, job: null, cargo: {} },
  ]);
  expect(state.jobs.map((j) => [j.id, j.type, j.staged])).toEqual([
    [10, 'claim', true], [12, 'build', true],
  ]);
  expect(state.structures[0]!.stock.metal).toBe(old.structures[1].stock.metal + (17 + FOCUS_PRICE) * UNIT);
  // That includes what the corridors cost (D41).
  expect(JSON.stringify(state.corridors)).not.toContain('paid');
  expect(state.expansion).toEqual({ claims: 1, bankedEu: 0 });
});

test('a version 4 save loses its beacons and gets back what they cost', () => {
  const { json, old } = fixture(4);
  expect(old.expansion).toEqual({ claims: 1, beacons: 1 });
  const { state } = deserialize(json);
  expect(state.structures.map((s) => s.kind)).toEqual(['yard', 'extractor']);
  // 30 for the beacon that stood and 20 for the one being built.
  expect(state.structures[0]!.stock.metal).toBe(old.structures[1].stock.metal + (50 + FOCUS_PRICE) * UNIT);
  expect(state.bots[0]!.job).toBeNull();
  expect(state.jobs).toEqual([withLoad({ ...old.jobs[0], paidEu: 0, staged: true })]); // the claim stays
  expect(state.expansion).toEqual({ claims: 1, bankedEu: 0 });
  expect(state.map).toEqual(old.map);
  expect(JSON.stringify(state)).not.toContain('beacon');
});

test('a version 5 save drops scouts, which now have a range, and keeps the rest', () => {
  const { json, old } = fixture(5);
  expect(old.jobs.map((j: { type: string }) => j.type)).toEqual(['scout', 'claim']);
  const { state } = deserialize(json);
  expect(bare(state, old)).toEqual(credited({
    ...withPieces(old, state),
    ecology: small(7).ecology,
    structures: old.structures.map((x: { kind: string }) => ({
      ...x, refuses: [], stores: x.kind === 'yard' ? 'scrap' : null, cutOff: false,
    })),
    jobs: [withLoad({ ...old.jobs[1], paidEu: 0, staged: true })],
    bots: [{ ...old.bots[0], maxStepTicks: null, job: withLoad({ ...old.bots[0].job, paidEu: 0 }, true) }],
    expansion: { ...old.expansion, bankedEu: 0 },
  }));
  const scouting = JSON.parse(json);
  scouting.state.bots[0].job = { ...old.jobs[0], remainingTicks: 5 };
  expect(deserialize(JSON.stringify(scouting)).state.bots[0]!.job).toBeNull();
});

test('a version 6 save starts with an empty bank, and a claim that was paid in goods stays paid', () => {
  const { json, old } = fixture(6);
  const { state } = deserialize(json);
  const { job } = state.bots[0]!;
  expect(state.expansion).toEqual({ claims: 1, bankedEu: 0 });
  expect(state.structures.map((s) => s.stock)).toEqual(credited(paidBack(old)).structures.map((s: { stock: object }) => s.stock));
  expect(job).toEqual(withLoad({ ...old.bots[0].job, paidEu: 0 }, true));
  const back = play(state, { type: 'cancel', job: job!.id });
  expect(back.structures[0]!.stock.metal).toBe(old.structures[0].stock.metal + (15 + FOCUS_PRICE) * UNIT);
  expect(back.expansion.bankedEu).toBe(0);
});

test('a version 7 save: a mixed yard keeps its goods but settles on scrap, and long corridors go round buildings', () => {
  const { json, old } = fixture(7);
  expect(old.corridors).toHaveLength(5);
  const { state } = deserialize(json);
  expect(state.structures.map((s) => s.stores)).toEqual(['scrap', null, null, null, 'scrap']);
  expect(state.structures[0]!.stock.metal).toBe(old.structures[0].stock.metal + FOCUS_PRICE * UNIT);
  // The depot stands between extractor and smelter and passes nothing on.
  expect(state.structures.map((s) => s.cutOff)).toEqual([false, true, true, false, true]);
  // The Extractor also had more than its one way out can serve (D62).
  expect(state.corridors.map((c) => c.id)).toEqual(old.corridors.slice(1, 4).map((c: { id: number }) => c.id));
  expect(state.jobs.some((j) => j.type === 'upgrade')).toBe(false); // it was for that corridor
  const later = run(lit(state), 20);
  expect(later.corridors.find((c) => c.from === 3)).toMatchObject({ status: 'filtered', flow: 0 });
});

test('a version 8 save starts with neutral land and keeps everything else', () => {
  const { json, old } = fixture(8);
  const { state } = deserialize(json);
  expect(bare(state, old)).toEqual(credited({
    ...withPieces(paidBack(old), state, { 4: '0,0' }), ecology: small(7).ecology,
    jobs: old.jobs.map((j: object) => withLoad({ ...j, staged: true })),
    bots: old.bots.map((b: { job: object | null }) => ({ ...b, job: b.job && withLoad(b.job) })),
  }));
  expect(state.corridors.length).toBeGreaterThan(0);
});

test('a version 9 save keeps what the bot was paid for, and jobs that waited for their price become a plan', () => {
  const { json, old } = fixture(9);
  expect(old.jobs.map((j: { type: string; staged: boolean }) => [j.type, j.staged])).toEqual([
    ['claim', false], ['upgrade', false], ['build', true],
  ]);
  const { state } = deserialize(json);
  expect(bare(state, old)).toEqual(credited({
    ...withPieces(paidBack(old), state, { 4: '0,0' }), jobs: old.jobs.map((j: object) => withLoad({ ...j, staged: true })),
    bots: [{ ...old.bots[0], job: withLoad(old.bots[0].job, true) }],
    techs: ['power-network', 'logistic-channel'], // a pylon and an upgrade were planned
  }));
  expect(state.bots[0]!.job).toMatchObject({ type: 'build', paid: { scrap: 20 * UNIT } });
  // Nothing in the plan starts, or costs anything, by itself.
  const later = settle(lit(state));
  expect(later.jobs).toEqual(state.jobs);
  expect(later.structures.some((x) => x.kind === 'depot')).toBe(true);
  // The Grinder's switch is off, so this is paid from storage alone (D45), which has the Components of D48.
  const eu = play(banked(later, 75), { type: 'pickup', kind: 'smelter', mode: 'block' });
  const started = play(eu, { type: 'release' });
  expect(started.jobs.map((j) => [j.type, j.staged])).toEqual([['claim', false], ['upgrade', false], ['build', false]]);
  expect(started.expansion.bankedEu).toBe(0);
});

test('a version 10 save: a job under way has its materials at the site, one in the queue fetches them', () => {
  const { json, old } = fixture(10);
  const { state } = deserialize(json);
  expect(bare(state, old)).toEqual(credited({
    ...withPieces(paidBack(old), state, { 4: '0,0' }), jobs: old.jobs.map((j: object) => withLoad(j)),
    bots: [{ ...old.bots[0], job: withLoad(old.bots[0].job, true) }],
  }));
  expect(state.jobs.map((j) => j.staged)).toEqual([false, true]);
  // The bot stood at the site. It works on instead of walking off to a yard.
  expect(run(state, 5).bots[0]).toMatchObject({ hex: state.bots[0]!.hex, job: { remainingTicks: state.bots[0]!.job!.remainingTicks - 5 } });
});

test('a version 11 save: burners become Crystal Focuses, and their fuel and corridors go back to storage', () => {
  const { json, old } = fixture(11);
  const { state } = deserialize(json);
  expect(old.structures.map((s: { kind: string }) => s.kind)).toEqual(['yard', 'extractor', 'burner', 'pylon', 'pump', 'processor']);
  const total = (s: SimState) => heldBefore({ ...s, structures: s.structures.filter((x) => x.kind === 'yard') }) as { scrap: number; metal: number };
  // 20 of fuel, 1 for each corridor and each link on order. Then two upgrades, one of them under way.
  // Another 20 for a burner on order: a Focus stands only on a seam now, so the order is dropped (D58).
  expect(total(state).scrap - total(old).scrap).toBe(43 * UNIT);
  expect(total(state).metal - total(old).metal).toBe((3 + FOCUS_PRICE) * UNIT);
  // What was paid for the burner itself stays on it, so removing it gives that back.
  expect(state.structures[2]).toEqual({ ...old.structures[2], kind: 'focus', source: null, stock: {}, status: state.structures[2]!.status });
  expect(funds(play(state, { type: 'remove', structure: 3 })).scrap! - total(state).scrap).toBe(20 * UNIT);
  // The Focus took the way of one long corridor, and the dropped order leaves room for the other (D42).
  expect(state.corridors.map((c) => [c.id, c.pieces.length])).toEqual([[9, 1]]);
  expect(state.bots[0]!.job).toBeNull();
  expect(state.jobs.map((j) => j.type)).toEqual(['upgrade', 'claim']);
  expect(state.techs).toEqual(['power-network', 'logistic-channel']); // an upgrade was ordered
  const later = settle(state);
  expect(later.structures.filter((s) => s.kind === 'focus')).toHaveLength(1);
});

test('an older save knows the Power Network after 5 claims, and not before', () => {
  const { json } = fixture(10);
  const withClaims = (claims: number) => {
    const save = JSON.parse(json);
    save.state.expansion.claims = claims;
    return deserialize(JSON.stringify(save)).state.techs;
  };
  expect([withClaims(4), withClaims(5)]).toEqual([[], ['power-network']]);
});

test('a version 12 save: water appears only in the fog, pumps run on, and pump orders without water come back', () => {
  const { json, old } = fixture(12);
  const before = JSON.parse(json).state;
  const { state } = deserialize(json);
  const water = hexesOf(state.map).filter((h) => terrainAt(state.map, h)!.id === 'water');
  expect(water.length).toBeGreaterThan(20);
  expect(water.some((h) => isSeen(state.map, h))).toBe(false);
  expect(before.map.chunks.map((c: { terrain: string }) => c.terrain).join('')).not.toContain('w');
  // The pump stands on dry land and keeps the wetland going.
  const later = run(lit(state), 200);
  expect(later.structures.map((s) => [s.kind, s.speed > 0])).toEqual([['yard', false], ['pump', true], ['wetland', true], ['recycler', false], ['focus', true]]);
  // One pump was ordered and one was planned. The rest of the queue stays.
  expect(before.jobs.map((j: { type: string }) => j.type)).toEqual(['build', 'build', 'claim']);
  expect(state.jobs.map((j) => j.type)).toEqual(['claim']);
  expect(funds(state).metal! - heldBefore(before).metal!).toBe((10 + FOCUS_PRICE) * UNIT);
  const { job, ...bot } = old.bots[0];
  expect(state.bots).toEqual([{ ...bot, job: { ...withLoad(job), sources: [{ from: 1, resource: 'metal', amount: 20 * UNIT }] } }]);
});

/** Everything of value in a game, in storage or paid for something: micro-units of Scrap and Components. */
const worth = ({ structures, corridors, jobs, bots }: OldState) => {
  const all = [
    ...structures.flatMap((s: OldState) => [s.paid, s.stock]),
    ...[...corridors, ...jobs, ...bots.flatMap((b: OldState) => (b.job ? [b.job] : []))].map((x) => x.paid ?? {}),
  ];
  return (['scrap', 'metal'] as const).map((good) => all.reduce((sum, a) => sum + (a[good] ?? 0), 0));
};

test('a version 18 save: the core is gone, and its base gets the Components for a Crystal Focus, once (D48)', () => {
  const { json } = fixture(18);
  const before = JSON.parse(json).state;
  const { state, seed } = deserialize(json);
  expect(worth(state)).toEqual(withFocus(worth(before)));
  expect(deserialize(serialize(state, seed)).state).toEqual(state);
  // It stands still until the Focus is there, and then runs as before.
  const dark = settle(state, seed);
  expect(dark.structures.filter((x) => x.kind === 'extractor').map((x) => x.status)).toEqual(['off-grid']);
  const running = run(settle(play(seamed(dark, { q: -1, r: 1 }), { type: 'build', kind: 'focus', hex: { q: -1, r: 1 } }), seed), 5, seed);
  expect(running.structures.find((x) => x.kind === 'extractor')).toMatchObject({ speed: 1000 });
  // A game that had no use for power gets nothing.
  const fresh = JSON.parse(serialize(opened(7), 7));
  expect(funds(deserialize(JSON.stringify({ ...fresh, version: 18 })).state)).toEqual(funds(opened(7)));
});

test('a version 19 save keeps what the robot holds, and it stays there from now on (D50)', () => {
  const { json } = fixture(19);
  const before = JSON.parse(json).state;
  const { state, seed } = deserialize(json);
  expect(before.bots[0].cargo).toEqual({ metal: 5 * UNIT });
  expect(bare(state, before)).toEqual({ ...before, research: NO_RESEARCH });
  expect(deserialize(serialize(state, seed)).state).toEqual(state);
});

test('a version 13 save: buildings turn to fit their corridors, and what cannot fit is paid back once', () => {
  const { json } = fixture(13);
  const before = JSON.parse(json).state as SimState;
  const { state, seed } = deserialize(json);
  // The first Grinder keeps its whole loop with the depot. The second one gave out on three sides that no
  // rotation covers, so one corridor goes, with its upgrade. The Extractor gave to two buildings, and has one way
  // out (D62)..
  const gone = before.corridors.filter((c) => !state.corridors.some((x) => x.id === c.id));
  expect(gone).toHaveLength(3);
  expect(state.structures.filter((s) => s.cutOff).map((s) => s.id).sort()).toEqual([...new Set(gone.flatMap((c) => [c.from, c.to]))].sort());
  for (const c of state.corridors) {
    expect(wrongEnd(structureById(state, c.from)!, structureById(state, c.to)!, state.corridors)).toBeUndefined();
  }
  // One of three ordered corridors does not fit the Grinder that is still being built.
  const links = (s: SimState) => s.jobs.filter((j) => j.type === 'link').length;
  expect([links(before), links(state)]).toEqual([3, 2]);
  // Nothing is lost, and nothing is paid twice.
  expect(worth(state)).toEqual(withFocus(worth(before)));
  // Loading the old save again, or the new one, gives the same game.
  expect(deserialize(json).state).toEqual(state);
  const again = deserialize(serialize(state, seed)).state;
  expect(again).toEqual(state);
  expect(worth(deserialize(serialize(again, seed)).state)).toEqual(withFocus(worth(before)));
});

test('a version 14 save: nothing is lost, and the Grinder now shares the power (D40)', () => {
  const { json, old } = fixture(14);
  const before = JSON.parse(json).state as SimState;
  const { state } = deserialize(json);
  // It has its water already, so its land stays as it was saved.
  expect(bare(state, old)).toEqual(credited({ ...withPieces(paidBack(old), state), map: before.map, jobs: old.jobs.map((j: OldState) => withLoad(j)) }));
  const speeds = (s: SimState) => s.structures.slice(0, 4).map((x) => [x.kind, x.status, x.speed]);
  // The jammed Grinder asks for 0.3 on top of the 3.0 that was needed.
  expect(speeds(run(lit(state), 1))).toEqual(speeds(before).map(([kind, status, speed]) => [kind, status, speed === 660 ? 600 : speed]));
  expect(run(lit(state), 1).structures.map((s) => s.wants).slice(0, 4)).toEqual([0, 1000, 1000, 1000]);
  const broken = JSON.parse(serialize(state, 7));
  broken.state.structures[1].wants = -1;
  expect(() => deserialize(JSON.stringify(broken))).toThrow(SaveError);
});

test('a version 15 save: corridors, upgrades, links and moves are paid back once, and go on for free', () => {
  const { json } = fixture(15);
  const before = JSON.parse(json).state;
  // The robot was bringing Scrap for a move, with a link side by side and an upgrade in the queue.
  expect(before.bots[0].job).toMatchObject({ type: 'relocate', carried: UNIT });
  expect(before.jobs.map((j: OldState) => [j.type, j.staged])).toEqual([['link', false], ['upgrade', false], ['claim', true]]);
  const { state, seed } = deserialize(json);
  expect(worth(state)).toEqual(withFocus(worth(before)));
  // 1 and 2 for two corridors, 1 for the move and 1 for the link. Then two upgrades.
  expect(funds(state).scrap! - heldBefore(before).scrap!).toBe(5 * UNIT);
  expect(funds(state).metal! - heldBefore(before).metal!).toBe((4 + FOCUS_PRICE) * UNIT);
  // The two buildings side by side are linked now. Of the two long corridors, the older one got the only
  // free hex between them (D42).
  expect(state.corridors.map((c) => [c.id, c.pieces.length])).toEqual([[7, 0], [8, 1], [12, 0]]);
  expect(state.structures.filter((x) => x.cutOff).map((x) => x.id)).toEqual([1, 6]);
  expect(state.jobs.map((j) => j.type)).toEqual(['upgrade', 'claim']);
  for (const job of [state.bots[0]!.job!, ...state.jobs]) expect(job).toMatchObject({ paid: {}, sources: [], carried: {}, delivered: {} });
  // The new save says nothing of it, so nothing is paid twice.
  const again = serialize(state, seed);
  expect(again).not.toContain('owed');
  expect(deserialize(again).state).toEqual(state);
  const done = settle(state, seed);
  expect(done.corridors.map((c) => c.tier).sort()).toEqual([0, 0, 2]);
  expect(done.jobs).toMatchObject([{ type: 'claim', staged: true }]);
});

test('a version 16 save: long links become lines of pieces, and those without a way are cut (D42)', () => {
  const { json } = fixture(16);
  const before = JSON.parse(json).state;
  expect(before.corridors.map((c: OldState) => [c.id, c.from, c.to, c.tier])).toEqual([[9, 2, 1, 0], [10, 3, 4, 1], [11, 7, 6, 0]]);
  const { state, seed } = deserialize(json);
  // The third one crossed land that is not claimed. An ordered one was not built yet.
  expect(state.corridors.map((c) => [c.id, c.from, c.to, c.tier])).toEqual([[9, 2, 1, 0], [10, 3, 4, 1]]);
  expect(state.structures.filter((x) => x.cutOff).map((x) => x.id)).toEqual([1, 6, 7, 8]);
  expect(linesOf(state).map((l) => [l.from, l.to, lineProblem(state, l)])).toEqual([[2, 1, undefined], [3, 4, undefined]]);
  expect(state.corridors.map((c) => c.pieces.length)).toEqual([1, 4]);
  for (const { hex, tier } of state.pieces) {
    expect(isClaimed(state.map, hex)).toBe(true);
    expect(terrainAt(state.map, hex)!.id).not.toBe('water');
    expect(buildingAt(state, hex)).toBeUndefined();
    expect([0, 1]).toContain(tier);
  }
  // The upgrade under way goes on, and a Crystal Focus is never without a grid any more.
  expect(state.bots[0]!.job).toMatchObject({ type: 'upgrade', corridor: 9 });
  expect(json).toContain('not-connected');
  expect(state.structures.at(-1)).toMatchObject({ kind: 'focus', status: 'idle' });
  // The same on every load, and nothing is lost or paid back.
  expect(deserialize(json).state).toEqual(state);
  expect(deserialize(serialize(state, seed)).state).toEqual(state);
  expect(worth(state)).toEqual(withFocus(worth(before)));
  expect(run(lit(state), 50).corridors[0]!.flow).toBeGreaterThan(0);
  expect(settle(state, seed).corridors[0]!.tier).toBe(1);
});

test('a version 17 save: goods for jobs wait at a building, and what the bot carried stays with it (D45)', () => {
  const { json } = fixture(17);
  const before = JSON.parse(json).state;
  // The robot was on the second trip for a Grinder, with three orders that are paid and one plan.
  expect(before.bots[0].job).toMatchObject({ paid: { scrap: 30 * UNIT }, delivered: 20 * UNIT, carried: 10 * UNIT });
  const { state, seed } = deserialize(json);
  expect(state.bots[0]).toMatchObject({ cargo: {}, job: { sources: [], delivered: { scrap: 20 * UNIT }, carried: { scrap: 10 * UNIT } } });
  const yard = state.structures.find((x) => x.stores === 'metal')!.id;
  expect(state.jobs.map((j) => j.sources)).toEqual([
    [{ from: yard, resource: 'metal', amount: 25 * UNIT }], [{ from: yard, resource: 'metal', amount: 40 * UNIT }], [], [],
  ]);
  expect(state.pickup).toEqual({});
  expect(worth(state)).toEqual(withFocus(worth(before)));
  expect(deserialize(serialize(state, seed)).state).toEqual(state);
  // One that waited for its first trip in the backpack counts goods from the start of its price, too.
  const fetching = JSON.parse(json);
  Object.assign(fetching.state.bots[0].job, { delivered: 0, carried: 0 });
  expect(deserialize(JSON.stringify(fetching)).state.bots[0]!.job!.sources).toEqual([{ from: 1, resource: 'scrap', amount: 30 * UNIT }]);
  const done = settle(state, seed);
  expect(done.tooling).toBe(1);
  expect(done.structures.map((x) => x.kind)).toEqual(['yard', 'extractor', 'yard', 'smelter', 'hub']);
});

test('a version 20 save: the old waste research becomes Waste Relief, and upgraded corridors bring the Logistic Channel', () => {
  const { json } = fixture(20);
  const before = JSON.parse(json).state;
  expect(before.techs).toEqual(['better-processing', 'high-flow-recycling']);
  expect(before.corridors.map((c: OldState) => c.tier)).toEqual([1, 0]);
  const { state, seed } = deserialize(json);
  expect(state.techs).toEqual(['waste-relief', 'logistic-channel']);
  expect(state.expansion).toEqual({ ...before.expansion, bankedEu: before.expansion.bankedEu + 1200 * UNIT });
  expect({ ...bare(state, before), techs: 0, expansion: 0 }).toEqual({ ...before, techs: 0, expansion: 0, research: NO_RESEARCH });
  expect(deserialize(serialize(state, seed)).state).toEqual(state); // the refund comes once
  expect(settle(state, seed).corridors.map((c) => c.tier)).toEqual([1, 1]);

  /** The same save with other research, and with or without anything upgraded. */
  const loaded = (techs: string[], change: (s: any) => void = () => {}) => {
    const save = JSON.parse(json);
    save.state.techs = techs;
    save.state.corridors.forEach((c: OldState) => (c.tier = 0));
    save.state.jobs = [];
    change(save.state);
    return deserialize(JSON.stringify(save)).state;
  };
  expect(loaded([]).techs).toEqual([]);
  expect(loaded(['power-network', 'better-venting']).techs).toEqual(['power-network', 'waste-relief']);
  expect(loaded(['better-processing', 'better-venting']).techs).toEqual(['waste-relief']);
  expect(loaded(['better-processing', 'better-venting']).expansion).toEqual(before.expansion);
  expect(loaded([], (s) => (s.corridors[1].tier = 2)).techs).toEqual(['logistic-channel']);
  expect(loaded([], (s) => (s.jobs = before.jobs)).techs).toEqual(['logistic-channel']);
  expect(state.structures.some((x) => x.kind === 'studio')).toBe(false);
});

test('a version 24 save: no pair counts as unlinked yet (D61)', () => {
  const save = JSON.parse(serialize(opened(7), 7));
  const { unlinked, ...state } = save.state;
  expect(unlinked).toEqual([]);
  expect(deserialize(JSON.stringify({ ...save, version: 24, state })).state).toEqual(save.state);
  const broken = JSON.stringify({ ...save, state: { ...state, unlinked: [[1, 99]] } });
  expect(() => deserialize(broken)).toThrow(SaveError);
});

test('a version 24 save: every Grinder keeps the ways of its sides, and every Extractor gives out where it did (D62)', () => {
  const s = settle(play(link(base(['yard', { q: 0, r: -1 }], ['smelter', { q: 0, r: 0 }], ['extractor', { q: 1, r: -1 }], ['yard', { q: 1, r: 1 }, { scrap: 9 }]), 3, 2),
    { type: 'lay', hex: { q: 0, r: 1 }, in: 0, out: 2, channel: 'solids' }));
  expect(s.corridors.map((c) => [c.from, c.to, c.pieces.length])).toEqual([[3, 2, 0]]);
  const save = JSON.parse(serialize(s, 7));
  const { unlinked: _, ...state } = save.state;
  // Before, the first side of an unturned Grinder was IN, and an Extractor had no way to stand.
  const old = { ...state, structures: state.structures.map((x: OldState) => ({ ...x, facing: x.kind === 'smelter' ? (x.facing + 1) % 6 : 0 })) };
  expect(deserialize(JSON.stringify({ ...save, version: 24, state: old })).state).toEqual(s);
});

test('a version 21 save: what was bought stays known, EU and all, and the Studio starts to need Components', () => {
  const { json } = fixture(21);
  const before = JSON.parse(json).state;
  const studio = before.structures.find((x: OldState) => x.kind === 'studio');
  expect([before.techs, studio.stock]).toEqual([['waste-relief'], {}]);
  const { state, seed } = deserialize(json);
  expect(bare(state, before)).toEqual({
    ...before, research: NO_RESEARCH,
    structures: before.structures.map((x: OldState) => (x === studio ? { ...x, stock: { metal: 0 } } : x)),
  });
  const picked = play(settle(state, seed), { type: 'research', tech: 'logistic-channel' });
  expect(run(picked, 1).structures.find((x) => x.id === studio.id)!.status).toBe('short-input');
});

test('a game from before the large regions still loads, but cannot be played on (D68)', () => {
  expect(OLDEST_PLAYABLE).toBe(29);
  expect(() => loadGame(fixture(22).json)).toThrow('before the large map');
  const now = serialize(createInitialState(7), 7);
  // Also one with a building that is gone.
  const gone = JSON.parse(serialize(opened(7), 7));
  gone.version = 28;
  gone.state.structures[0].kind = 'basalt';
  expect(() => loadGame(JSON.stringify(gone))).toThrow(OutdatedError);
  expect(loadGame(now)).toEqual(deserialize(now));
});

test('a tap in a save needs its source', () => {
  const s = withSource(opened(7), { q: 0, r: 1 }, 'shelf');
  const tap = { ...newStructure(2, 'clamp', { q: 0, r: 1 }), source: 'shelf' as const };
  const saved = (source: string | null) => serialize({ ...s, nextId: 3, structures: [...s.structures, { ...tap, source } as typeof tap] }, 7);
  expect(deserialize(saved('shelf')).state.structures.at(-1)).toEqual(tap);
  for (const source of ['fumarole', null, 'gold']) expect(() => deserialize(saved(source))).toThrow(SaveError);
});

test('research in a save is checked', () => {
  const load = (research: unknown) => deserialize(JSON.stringify({ ...good(), state: { ...good().state, research } }));
  expect(load({ active: 'waste-relief', progress: { 'waste-relief': 5 } }).state.research.active).toBe('waste-relief');
  for (const research of [
    undefined, null, { active: null }, { active: 'power-network', progress: {} }, { active: 'nothing', progress: {} },
    { active: 'logistic-channel', progress: {} }, // known already
    { active: null, progress: { 'waste-relief': -1 } }, { active: null, progress: { 'waste-relief': 60 * UNIT } },
  ]) expect(() => load(research), JSON.stringify(research)).toThrow(SaveError);
});

test('older saves that also lose crossing corridors are paid back once', () => {
  for (const version of [7, 8, 9, 10, 12, 13]) {
    const { json } = fixture(version);
    const { state, seed } = deserialize(json);
    expect(worth(deserialize(serialize(state, seed)).state), `version ${version}`).toEqual(worth(state));
    if (version !== 12) expect(worth(state), `version ${version}`).toEqual(withFocus(worth(JSON.parse(json).state)));
  }
});

test('sides and rotations are checked when a save is loaded', () => {
  for (const change of [{ facing: 6 }, { facing: null }, { forced: [] }, { forced: Array(6).fill('up') }]) {
    const save = JSON.parse(serialize(opened(7), 7));
    Object.assign(save.state.structures[0], change);
    expect(() => deserialize(JSON.stringify(save))).toThrow(SaveError);
  }
});

test.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21])('a version %s save plays on, and saves again', (version) => {
  const { state, seed } = deserialize(fixture(version).json);
  const ready = settle(stocked(banked(state, 1000), 500), seed);
  const later = ready.jobs.length > 0 ? settle(play(ready, { type: 'release' }), seed) : ready;
  expect(later.jobs).toEqual([]);
  expect(later.expansion.claims).toBeGreaterThan(state.expansion.claims);
  expect(deserialize(serialize(later, seed)).state).toEqual(later);
});

test.each([
  ['Phase 0', '{"format":"hex-tycoon-save","version":1,"seed":7,"state":null}'],
  ['version 2', '{"format":"hex-tycoon-save","version":2,"seed":7,"state":{"map":{}}}'],
  ['version 3', '{"format":"hex-tycoon-save","version":3,"seed":7,"state":{"bot":{}}}'],
  ['version 10', '{"format":"hex-tycoon-save","version":10,"seed":7,"state":{"jobs":[],"bots":[{"job":{}}]}}'],
  ['version 9', '{"format":"hex-tycoon-save","version":9,"seed":7,"state":{"bots":[]}}'],
  ['version 8', '{"format":"hex-tycoon-save","version":8,"seed":7,"state":{"bots":[]}}'],
  ['version 7', '{"format":"hex-tycoon-save","version":7,"seed":7,"state":{"bots":[]}}'],
  ['version 6', '{"format":"hex-tycoon-save","version":6,"seed":7,"state":{"bots":[]}}'],
  ['version 5', '{"format":"hex-tycoon-save","version":5,"seed":7,"state":{"bots":[]}}'],
  ['version 4', '{"format":"hex-tycoon-save","version":4,"seed":7,"state":{"bots":[]}}'],
])('a damaged %s save is refused, not migrated', (_name, json) => {
  expect(() => deserialize(json)).toThrow(SaveError);
});
