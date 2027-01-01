import { expect, test } from 'vitest';
import {
  claimHex, depositAt, hexesOf, hexKey, isClaimed, isKnownLand,
  isSeen, neighbors, ORIGIN, reveal, survey, terrainAt, terrainByCode,
} from '../src/index.ts';
import type { Axial } from '../src/index.ts';
import { island, play, reasonFor, regions, run, settle } from './helpers.ts';

const claim = (q: number, r = 0) => ({ type: 'claim', hex: { q, r } }) as const;
const scout = (q: number, r = 0) => ({ type: 'scout', hex: { q, r } }) as const;

test('a lake shows as a whole from its shore, and can be claimed only along it (D34, D70)', () => {
  const s = island({ 2: 'w', 3: 'w', 4: 'w' });
  expect(survey(s.map, { q: 2, r: 0 })).toMatchObject({ kind: 'known', terrain: { id: 'water' } });
  const own = settle(play(s, claim(2)));
  expect(isClaimed(own.map, { q: 2, r: 0 })).toBe(true);
  for (const q of [2, 3, 4]) expect(isSeen(s.map, { q, r: 0 })).toBe(true);
  // The land on the other side stays in the fog.
  expect(isSeen(s.map, { q: 5, r: 0 })).toBe(false);
  expect(reasonFor(own, claim(3))).toBe('Only water along your own shore can be claimed');
  for (const state of [s, own]) {
    expect(reasonFor(state, scout(3))).toBe('Off the shore: bots explore only next to land they know');
  }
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

test('a corridor out to sea is refused, and on unexplored land without saying what the fog hides', () => {
  const s = settle(play(island({ 2: 'w', 3: 'w' }), claim(2)));
  const lay = (q: number) => ({ type: 'lay', hex: { q, r: 0 }, in: 3, out: 0, channel: 'solids' }) as const;
  expect(reasonFor(s, lay(2))).toBe('Corridors cannot cross Water');
  expect(reasonFor(s, lay(3))).toBe('Corridors cannot cross Water');
  expect(reasonFor(s, lay(6))).toBe('Not explored yet');
});

test('no water cuts land off, in any region', () => {
  for (const [name, start] of regions(150)) {
    let { map } = start;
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
    expect(cutOff.map(hexKey), name).toEqual([]);
  }
});

test('an older save keeps water it has claimed off the shore', () => {
  const s = settle(play(island({ 2: 'w', 3: 'w' }), claim(2)));
  const own = { ...s, map: claimHex(s.map, { q: 3, r: 0 }, []) };
  expect(terrainByCode('w')!.shoreOnly).toBe(true);
  expect(isClaimed(run(own, 50).map, { q: 3, r: 0 })).toBe(true);
});
