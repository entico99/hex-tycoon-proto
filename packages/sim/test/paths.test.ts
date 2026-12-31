import { expect, test } from 'vitest';
import {
  applyCommand, buildingAt, claimHex, equals, funds, hexesOf, isClaimed, JOB_TRAVEL, neighbors,
  newStructure, NO_CLAIMED_PATH, openJobs, packedStructures, terrainAt, ticksLeft, UNIT, waitOf, goalOf, SOURCE_UNAVAILABLE,
} from '../src/index.ts';
import type { Axial, Command, SimState, StructureKind } from '../src/index.ts';
import { base, island, link, play, reasonFor, run, settle, opened, researched, outTo } from './helpers.ts';

const YARD = { q: 0, r: -1 };
const build = (kind: StructureKind, hex: Axial, staged = false) => ({ type: 'build', kind, hex, staged }) as const;
const claim = (q: number, r = 0) => ({ type: 'claim', hex: { q, r } }) as const;
const scout = (q: number, r = 0) => ({ type: 'scout', hex: { q, r } }) as const;

const lay = (hex: Axial) => ({ type: 'lay', hex, in: 3, out: 0, channel: 'solids' }) as const;

const own = (state: SimState, ...hexes: Axial[]): SimState => ({
  ...state, map: hexes.reduce((map, hex) => claimHex(map, hex, []), state.map),
});
const isDry = ({ map }: SimState, hex: Axial) => isClaimed(map, hex) && terrainAt(map, hex)!.id !== 'water';

/** Every hex the bot steps on until it is idle. */
function walk(state: SimState): { hexes: Axial[]; state: SimState } {
  const hexes = [state.bots[0]!.hex];
  for (let i = 0; i < 3000; i++) {
    state = run(state, 1);
    const [bot] = state.bots;
    if (!equals(bot!.hex, hexes.at(-1)!)) hexes.push(bot!.hex);
    if (!bot!.job && !bot!.next) return { hexes, state };
  }
  return expect.unreachable('the bot never came to rest');
}

/** Land behind a ring of water, claimed through one water tile. */
const across = () => own(island({ 2: 'w' }), { q: 2, r: 0 }, { q: 3, r: 0 }, { q: 4, r: 0 });
const BEHIND = { q: 3, r: 0 };

test('a bot that hauls goes round what is not claimed, although the straight way is shorter', () => {
  // An arm of claimed land that bends back towards the start.
  const arm = [{ q: 2, r: 0 }, { q: 3, r: -1 }, { q: 4, r: -2 }, { q: 4, r: -3 }, { q: 3, r: -3 }];
  const s = own(island({}), ...arm);
  const { hexes, state } = walk(play(s, build('yard', { q: 3, r: -3 })));
  expect(buildingAt(state, { q: 3, r: -3 })?.kind).toBe('yard');
  expect(hexes.every((hex) => isDry(s, hex))).toBe(true);
  expect(hexes).toContainEqual({ q: 4, r: -2 });
});

test('a bot that hauls goes round claimed water', () => {
  const water = { q: 2, r: 0 };
  const s = own(island({}), { q: 2, r: -1 }, { q: 3, r: -1 }, { q: 3, r: 0 }, water);
  const cells = s.map.chunks.map((c) => (c.cq === 0 && c.cr === 0 ? { ...c, terrain: `aaw${c.terrain.slice(3)}` } : c));
  const wet = { ...s, map: { ...s.map, chunks: cells }, bots: [{ ...s.bots[0]!, hex: { q: 1, r: 0 } }] };
  expect(terrainAt(wet.map, water)!.id).toBe('water');
  const { hexes, state } = walk(play(wet, build('processor', BEHIND)));
  expect(buildingAt(state, BEHIND)?.kind).toBe('processor');
  expect(hexes).not.toContainEqual(water);
  expect(hexes.every((hex) => isDry(wet, hex))).toBe(true);
});

test('hauling and building lift no fog, scouting still does', () => {
  const s = own(island({}), { q: 2, r: 0 }, { q: 3, r: 0 }, { q: 4, r: 0 });
  const only = (seen: boolean) => s.map.chunks.map((c) => ({ ...c, seen: seen ? c.claimed : c.seen }));
  // As if nobody had looked past the border.
  const dark = { ...s, map: { ...s.map, chunks: only(true) } };
  const end = { q: 4, r: 0 };
  const done = settle(play(dark, build('yard', end)));
  expect(buildingAt(done, end)?.kind).toBe('yard');
  expect(done.map).toEqual(dark.map);
  expect(settle(play(dark, scout(4))).map).not.toEqual(dark.map);
});

test('no order is taken, and nothing paid, where only water joins the land to storage', () => {
  const s = across();
  for (const kind of ['yard', 'processor'] as const) {
    expect(reasonFor(s, build(kind, BEHIND))).toBe(NO_CLAIMED_PATH);
    expect(reasonFor(s, build(kind, BEHIND, true))).toBe(NO_CLAIMED_PATH);
  }
  expect(reasonFor(s, { type: 'relocate', structure: 1, hex: BEHIND })).toBe(NO_CLAIMED_PATH);
  // Expansion goes on from there.
  expect(isClaimed(settle(play(s, claim(5))).map, { q: 5, r: 0 })).toBe(true);
});

/** The same order, on land that water parts from storage. A yard has its price set aside, and a piece is free. */
function stuck(order: Command = build('yard', BEHIND)): SimState {
  const s = across();
  const dry = s.map.chunks.map((c) => ({ ...c, terrain: c.terrain.replaceAll('w', 'a') }));
  const ordered = play({ ...s, map: { ...s.map, chunks: dry } }, order);
  return { ...ordered, map: s.map };
}

test.each([
  ['piece', lay(BEHIND), 'No claimed path'], ['yard', build('yard', BEHIND), 'Source unavailable'],
] as const)('a %s in the queue that cannot be reached says so, holds up nothing, and can be cancelled', (_, order, reason) => {
  const s = stuck(order);
  const blocked = { type: 'blocked', reason };
  expect(waitOf(s, s.jobs[0]!)).toEqual(blocked);
  const later = settle(play(s, build('processor', { q: 1, r: 0 })));
  expect(buildingAt(later, { q: 1, r: 0 })?.kind).toBe('processor');
  expect(later.jobs).toHaveLength(1);
  expect(waitOf(later, later.jobs[0]!)).toEqual(blocked);
  expect(funds(play(later, { type: 'cancel', job: later.jobs[0]!.id })).scrap).toBe(200 * UNIT);
});

test('a job starts by itself once claims join its land to storage', () => {
  const s = stuck();
  // One tile of the ring is land after all.
  const gap = s.map.chunks.map((c) => (c.cq === 0 && c.cr === 0 ? { ...c, terrain: `${c.terrain.slice(0, 9)}a${c.terrain.slice(10)}` } : c));
  const open = { ...s, map: { ...s.map, chunks: gap } };
  expect(waitOf(open, open.jobs[0]!)).toMatchObject({ type: 'blocked' });
  const ordered = play(open, claim(1, 1), claim(2, 1));
  expect(waitOf(ordered, ordered.jobs[0]!)).toEqual({ type: 'earlier-job' });
  // An order may count on claims before it, too.
  play(ordered, build('processor', { q: 4, r: 0 }));
  expect(buildingAt(settle(ordered), BEHIND)?.kind).toBe('yard');
});

test('a building that cannot be brought to its new place works on', () => {
  const s = across();
  const move = { ...openJobs(play(s, { type: 'relocate', structure: 1, hex: { q: 1, r: 0 } }))[0]!, hex: BEHIND };
  const waiting = { ...s, jobs: [move as typeof s.jobs[number]] };
  expect(waitOf(waiting, waiting.jobs[0]!)).toMatchObject({ type: 'blocked' });
  expect(packedStructures(waiting).size).toBe(0);
});

test('goods come from storage that a claimed path joins to the site, not from nearer storage over water', () => {
  const s = across();
  const two = { ...s, nextId: 3, structures: [...s.structures, newStructure(2, 'yard', BEHIND, { scrap: 100 })] };
  const near = play(two, build('yard', { q: 1, r: 0 }));
  expect(goalOf(near, near.jobs[0]!)).toEqual(YARD);
  const there = play(two, build('yard', { q: 4, r: 0 }));
  expect(goalOf(there, there.jobs[0]!)).toEqual(BEHIND);
  // When that storage goes, the job goes back to the queue, still paid.
  const active = run(there, 8);
  expect(active.bots[0]!.job).not.toBeNull();
  expect(ticksLeft(active, active.bots[0]!)).toBeGreaterThan(0);
  const gone = run(play(active, { type: 'remove', structure: 2 }), 20);
  expect(gone.bots[0]!.job).toBeNull();
  expect(waitOf(gone, gone.jobs[0]!)).toEqual({ type: 'blocked', reason: SOURCE_UNAVAILABLE });
  expect(funds(play(gone, { type: 'cancel', job: gone.jobs[0]!.id })).scrap).toBe(300 * UNIT);
});

test('a piece or an upgrade needs a claimed path, and buildings side by side need none', () => {
  const s = own(across(), { q: 4, r: -1 });
  const far = {
    ...s, nextId: 4,
    structures: [...s.structures, { ...newStructure(2, 'extractor', BEHIND), facing: outTo(0) }, newStructure(3, 'yard', { q: 4, r: 0 })],
  };
  expect(play(far, { type: 'link', from: 2, to: 3 }).corridors).toHaveLength(1);
  const alone = { ...far, structures: far.structures.filter((x) => x.id !== 3) };
  expect(reasonFor(alone, { type: 'lay', hex: { q: 4, r: -1 }, in: 3, out: 0, channel: 'solids' })).toBe(NO_CLAIMED_PATH);
  expect(reasonFor(researched(link(alone, 2, 1), 'logistic-channel'), { type: 'upgrade', corridor: 4 })).toBe(NO_CLAIMED_PATH);
});

test('after scouting or a claim, the bot goes back to its land the short way and stays on it', () => {
  // Out in the open.
  const scouted = settle(play(island({}), scout(3)));
  expect(scouted.bots[0]!.hex).toEqual({ q: 3, r: 0 });
  const back = walk(play(scouted, lay({ q: -1, r: 0 })));
  expect(back.hexes.map((hex) => isDry(back.state, hex))).toEqual([false, false, true, true, true]);
  expect(back.state.map).toEqual(scouted.map);
  // On a water tile, and on land behind water.
  const wet = settle(play(island({ 2: 'w' }), claim(2)));
  const ashore = walk(play(wet, lay({ q: -1, r: 0 })));
  expect(ashore.hexes.map((hex) => isDry(wet, hex))).toEqual([false, true, true, true]);
  const over = settle(play(wet, claim(3)));
  expect(over.bots[0]!.hex).toEqual(BEHIND);
  const home = walk(play(over, build('yard', { q: -1, r: 0 })));
  expect(buildingAt(home.state, { q: -1, r: 0 })?.kind).toBe('yard');
  expect(home.hexes.every((hex) => isClaimed(over.map, hex))).toBe(true);
});

test('in any region, a bot on its land never leaves it to haul or build', () => {
  for (let seed = 0; seed < 25; seed++) {
    let s: SimState = { ...opened(seed), expansion: { claims: 0, bankedEu: 1e10 } };
    s = { ...s, structures: s.structures.map((x) => ({ ...x, stock: { ...x.stock, scrap: 1e9 } })) };
    for (let round = 0; round < 8; round++) {
      const front = hexesOf(s.map).filter((h) => !isClaimed(s.map, h) && neighbors(h).some((n) => isClaimed(s.map, n)));
      for (const hex of front.filter((_, i) => i % 3 === round % 3)) {
        s = { ...s, map: claimHex(s.map, hex, []) };
      }
    }
    const sites = hexesOf(s.map).filter((h) => isDry(s, h) && !buildingAt(s, h)).filter((_, i) => i % 40 === seed);
    for (const hex of sites) {
      const result = applyCommand(s, build('yard', hex));
      if (result.ok) s = result.state;
      else expect(result.reason).toBe(NO_CLAIMED_PATH);
    }
    for (let i = 0; i < 1500 && openJobs(s).length > 0; i++) {
      const { next, job } = s.bots[0]!;
      if (next && job && JOB_TRAVEL[job.type] === 'haul') expect(isDry(s, next), `seed ${seed}`).toBe(true);
      s = run(s, 1, seed);
    }
    expect(openJobs(s)).toEqual([]);
  }
});

test('a fresh base still builds and expands from nothing', () => {
  const gathered = settle(play(base(['yard', YARD]), { type: 'gather', hex: { q: 1, r: -1 } }));
  const s = settle(play(gathered, { ...build('extractor', { q: 1, r: -1 }), facing: outTo(3) }, { type: 'link', from: gathered.nextId, to: 1 }));
  expect(s.corridors).toHaveLength(1);
});
