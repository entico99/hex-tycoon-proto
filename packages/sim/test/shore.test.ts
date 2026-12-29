import { expect, test } from 'vitest';
import {
  claimHex, createInitialState, depositAt, distance, groundInTheWay, hexesOf, hexKey, isClaimed, isKnownLand,
  isSeen, neighbors, NO_DEPOSIT, ORIGIN, reveal, survey, terrainAt, terrainByCode,
} from '../src/index.ts';
import type { Axial, GameMap, SimState } from '../src/index.ts';
import { banked, base, play, reasonFor, run, settle } from './helpers.ts';

const claim = (q: number, r = 0) => ({ type: 'claim', hex: { q, r } }) as const;
const scout = (q: number, r = 0) => ({ type: 'scout', hex: { q, r } }) as const;

/** The opening on an island: rings of terrain around the start by distance, and ash beyond. */
function island(rings: Readonly<Record<number, string>>): SimState {
  const s = base(['yard', { q: 0, r: -1 }, { scrap: 200 }]);
  let map: GameMap = {
    ...s.map,
    chunks: s.map.chunks.map((c) => ({
      ...c, deposits: NO_DEPOSIT.repeat(64), seen: '0'.repeat(64), claimed: '0'.repeat(64),
      terrain: Array.from({ length: 64 }, (_, i) =>
        rings[distance(ORIGIN, { q: c.cq * 8 + (i % 8), r: c.cr * 8 + Math.floor(i / 8) })] ?? 'a').join(''),
    })),
  };
  for (const hex of [ORIGIN, ...neighbors(ORIGIN)]) map = claimHex(map, hex, []);
  return banked({ ...s, map: reveal(map, ORIGIN, 2, []) }, 5000);
}

test('water shows and can be claimed along the shore, and what lies further out stays in the fog', () => {
  const s = island({ 2: 'w', 3: 'w', 4: 'w' });
  expect(survey(s.map, { q: 2, r: 0 })).toMatchObject({ kind: 'known', terrain: { id: 'water' } });
  const own = settle(play(s, claim(2)));
  expect(isClaimed(own.map, { q: 2, r: 0 })).toBe(true);
  expect(isSeen(own.map, { q: 3, r: 0 })).toBe(false);
  expect(reasonFor(own, claim(3))).toBe('Not explored yet');
  for (const state of [s, own]) {
    expect(reasonFor(state, scout(3))).toBe('Off the shore: bots explore only next to land they know');
  }
  // The bot may go to the shore, and sees no further from there.
  const visited = settle(play(own, scout(2)));
  expect(isSeen(visited.map, { q: 3, r: 0 })).toBe(false);
});

test('water that an older save has seen can be claimed only from land, not from other water', () => {
  const s = island({ 2: 'w', 3: 'w' });
  const seen = settle(play(s, claim(2)));
  const chunks = seen.map.chunks.map((c) => (c.cq === 0 && c.cr === 0 ? { ...c, seen: '1111' + c.seen.slice(4) } : c));
  const older = { ...seen, map: { ...seen.map, chunks } };
  expect(survey(older.map, { q: 3, r: 0 }).kind).toBe('known');
  expect(reasonFor(older, claim(3))).toBe('Only water along your own shore can be claimed');
  expect(reasonFor(older, scout(3))).toMatch(/^Off the shore/);
});

test('water one tile wide is crossed by claiming it: the land behind it shows and can be claimed', () => {
  const own = settle(play(island({ 2: 'w' }), claim(2)));
  expect(isKnownLand(own.map, { q: 3, r: 0 })).toBe(true);
  const over = settle(play(own, claim(3)));
  expect(isClaimed(over.map, { q: 3, r: 0 })).toBe(true);
  // From there the next stretch of shore is open too.
  play(over, claim(2, 1));
});

test('a claim of water that counts on ordered land goes when that land is cancelled', () => {
  const s = island({ 2: 'a', 3: 'w' });
  const shown = { ...s, map: reveal(s.map, ORIGIN, 3, []) };
  const ordered = play(shown, claim(2), claim(3));
  expect(reasonFor(shown, claim(3))).toBe('Must touch your land');
  expect(play(ordered, { type: 'cancel', job: ordered.jobs[0]!.id }).jobs).toEqual([]);
  expect(isClaimed(settle(ordered).map, { q: 3, r: 0 })).toBe(true);
});

test('a corridor out to sea is refused without saying what the fog hides', () => {
  const s = settle(play(island({ 2: 'w', 3: 'w' }), claim(2)));
  const sites = base(['smelter', { q: 1, r: 0 }], ['yard', { q: 5, r: 0 }]).structures.map((x, i) => ({ ...x, id: 90 + i }));
  const far = { ...s, structures: [...s.structures, ...sites] };
  expect(groundInTheWay(far.map, { q: 2, r: 0 }, { q: 5, r: 0 })).toMatchObject({ ground: 'fog', hex: { q: 3, r: 0 } });
  expect(reasonFor(far, { type: 'link', from: 90, to: 91 })).toBe('Corridors cannot cross Water (2,0)');
});

test('no water cuts land off, in any region', () => {
  for (let seed = 0; seed < 150; seed++) {
    let { map } = createInitialState(seed);
    const open: Axial[] = hexesOf(map).filter((h) => isClaimed(map, h));
    // Claims whatever the rules allow, with what each claim shows.
    for (const from of open) {
      for (const hex of neighbors(from)) {
        if (isClaimed(map, hex) || survey(map, hex).kind !== 'known') continue;
        if (!isKnownLand(map, hex) && !neighbors(hex).some((n) => isClaimed(map, n) && isKnownLand(map, n))) continue;
        map = claimHex(map, hex, []);
        open.push(hex);
      }
    }
    const cutOff = hexesOf(map).filter((h) =>
      !terrainAt(map, h)!.shoreOnly && !depositAt(map, h) && !isClaimed(map, h));
    expect(cutOff.map(hexKey), `seed ${seed}`).toEqual([]);
  }
});

test('an older save keeps water it has claimed off the shore', () => {
  const s = settle(play(island({ 2: 'w', 3: 'w' }), claim(2)));
  const own = { ...s, map: claimHex(s.map, { q: 3, r: 0 }, []) };
  expect(terrainByCode('w')!.shoreOnly).toBe(true);
  expect(isClaimed(run(own, 50).map, { q: 3, r: 0 })).toBe(true);
});
