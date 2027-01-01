import { expect, test } from 'vitest';
import {
  addMites, FIXED_STEP_MS, miteCount, newHopper, newTrack, removeMites, throughputOf, tickTrack, TILE, trackEnd, type MiteTrack,
} from '../src/index.ts';

const MINUTE = 60_000 / FIXED_STEP_MS;
const hexes = (length: number) => Array.from({ length }, (_, q) => ({ q, r: 0 }));
const trackWith = (length: number, mites: number, changes: Partial<MiteTrack> = {}): MiteTrack =>
  addMites({ ...newTrack(1, hexes(length), newHopper(1_000_000, 1_000_000), newHopper(0, 1_000_000)), ...changes }, mites);
const run = (track: MiteTrack, ticks: number, each = (_: MiteTrack) => {}): MiteTrack => {
  for (let i = 0; i < ticks; i++) {
    track = tickTrack(track, FIXED_STEP_MS);
    each(track);
  }
  return track;
};
/** Items in a minute, once every mite is on its way. */
const perMinute = (track: MiteTrack): number => {
  const warm = run(track, 5 * MINUTE);
  return (run(warm, 10 * MINUTE).to.stock - warm.to.stock) / 10;
};
const itemsIn = ({ from, to, out, back }: MiteTrack) => from.stock + to.stock + [...out, ...back].reduce((sum, m) => sum + m.load, 0);

test('on 6 tiles one mite with a Saddlebag brings 10 items a minute, and five bring 50', () => {
  expect(perMinute(trackWith(6, 1))).toBe(10);
  expect(perMinute(trackWith(6, 5))).toBe(50);
});

test('a hopper serves one mite a second, so more mites than that only wait', () => {
  expect(perMinute(trackWith(6, 12))).toBe(120);
  expect(perMinute(trackWith(6, 40))).toBe(120);
  expect(perMinute(trackWith(6, 40, { harness: 'pannier' }))).toBe(300);
});

test.each([[1, 1, {}], [6, 3, { feed: 'peat' }], [6, 3, { feed: 'none' }], [20, 9, { harness: 'pannier' }], [4, 99, {}]] as const)(
  'what %i tiles with %i mites should bring is what they bring (%o)', (length, mites, changes) => {
    const track = trackWith(length, mites, changes);
    expect(Math.abs(perMinute(track) - throughputOf(track))).toBeLessThan(1);
  });

test('mites wait at an empty hopper and at a full one, and go on by themselves', () => {
  const dry = run(trackWith(6, 4, { from: newHopper(0, 100) }), 100);
  expect(dry.back.every((m) => m.at === trackEnd(dry))).toBe(true);
  expect(run({ ...dry, from: { ...dry.from, stock: 2 } }, 100).to.stock).toBe(2);

  const full = run(trackWith(6, 4, { to: newHopper(0, 4) }), 600);
  expect([full.to.stock, full.out.length, full.back.length]).toEqual([4, 4, 0]);
  expect(run({ ...full, to: { ...full.to, stock: 0 } }, 100).to.stock).toBe(4);
});

test('a mite takes what is there when the hopper holds less than it can carry', () => {
  expect(run(trackWith(6, 1, { from: newHopper(1, 100), harness: 'pannier' }), 100).to.stock).toBe(1);
});

test('no item and no mite is ever lost or made up, and every number stays whole', () => {
  const start = trackWith(7, 30, { feed: 'none', from: newHopper(500, 500), to: newHopper(0, 300) });
  run(start, 10_000, (track) => {
    expect(itemsIn(track)).toBe(500);
    expect(miteCount(track)).toBe(30);
    for (const { at } of [...track.out, ...track.back]) expect(Number.isSafeInteger(at)).toBe(true);
  });
});

test('whoever is in front stays there', () => {
  run(trackWith(9, 25), 2000, ({ out, back }) => {
    for (const mites of [out, back]) expect(mites.map((m) => m.at)).toEqual(mites.map((m) => m.at).sort((a, b) => b - a));
  });
});

test('mites can join and leave at any time', () => {
  const busy = run(trackWith(6, 12), 333);
  const more = addMites(busy, 5);
  expect(miteCount(more)).toBe(17);
  expect(more.back.map((m) => m.at)).toEqual(more.back.map((m) => m.at).sort((a, b) => b - a));
  const fewer = removeMites(busy, 10);
  expect(miteCount(fewer)).toBe(2);
  expect(itemsIn(fewer)).toBe(itemsIn(busy));
  expect(miteCount(removeMites(busy, 50))).toBe(0);
});

test('the same start gives the same end, also after it was saved in between', () => {
  const start = trackWith(5, 8);
  const half = JSON.parse(JSON.stringify(run(start, 1234))) as MiteTrack;
  expect(run(half, 1000)).toEqual(run(start, 2234));
  expect(start.back[0]).toEqual({ at: 5 * TILE, load: 0 });
});
