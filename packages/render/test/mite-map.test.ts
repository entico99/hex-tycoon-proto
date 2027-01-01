import { addMites, newHopper, newTrack, tickTrack, trackEnd, type MiteTrack } from '@hex/sim';
import { expect, test } from 'vitest';
import { hoppersOf, shownAt, shownBefore } from '../src/mite-map.ts';

const hexes = Array.from({ length: 6 }, (_, q) => ({ q, r: 0 }));

test('a hopper stands at each end, straight on', () => {
  expect(hoppersOf(hexes)).toEqual([{ q: -1, r: 0 }, { q: 6, r: 0 }]);
  expect(hoppersOf([{ q: 0, r: 0 }])).toEqual([{ q: -1, r: 0 }, { q: 1, r: 0 }]);
});

test('mites that wait are shown in a queue, and never before the start of the track', () => {
  const at = trackEnd({ hexes });
  const gap = at / 10;
  expect([0, 1, 2, 30].map((place) => shownAt({ at, load: 0 }, place, at, gap))).toEqual([at, at - gap, at - 2 * gap, 0]);
  expect(shownAt({ at: 5, load: 0 }, 3, at, gap)).toBe(5);
});

test('from one step to the next no mite jumps, also when those in front were served', () => {
  let track: MiteTrack = addMites(newTrack(1, hexes, newHopper(9999, 9999), newHopper(0, 9999)), 25);
  const end = trackEnd(track);
  const gap = end / 30;
  for (let i = 0; i < 900; i++) {
    const before = track;
    track = tickTrack(track, 100);
    for (const [now, was, gone] of [
      [track.out, before.out, track.to.served - before.to.served],
      [track.back, before.back, track.from.served - before.from.served],
    ] as const) {
      now.forEach((mite, place) => {
        const moved = shownAt(mite, place, end, gap) - shownBefore(was, place, gone, end, gap);
        expect(moved).toBeGreaterThanOrEqual(0);
        expect(moved).toBeLessThanOrEqual(Math.max(gap, 100_000) + 1);
      });
    }
  }
});
