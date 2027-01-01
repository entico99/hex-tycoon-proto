import './style.css';
import './mite-test.css';
import { createMiteMap } from '@hex/render';
import { carryOf, FEEDS, FIXED_STEP_MS, HARNESSES, HOPPER_MS, miteCount, throughputOf } from '@hex/sim';
import { ART, MITE_ART } from './art.ts';
import { startLoop } from './loop.ts';
import { changeLine, crowdScene, deliveryOf, smallScene, stepScene, SUPPLIES, type Change, type Scene } from './mite-scene.ts';
import { showTimings } from './perf.ts';

/** The test page for real mites (D71), at /mites.html. It is not part of the game. */

const PANEL_WIDTH = 320;
const field = document.querySelector<HTMLElement>('#field')!;
const panel = document.querySelector<HTMLElement>('#panel')!;
const addTime = showTimings(document.body);
const number = new Intl.NumberFormat('en-GB');

let scene: Scene = smallScene();
let selected: number | null = 1;

const map = createMiteMap(field, { track: ART.channels[0]!, ...MITE_ART }, () => ({ from: 'Loads', to: 'Unloads' }), {
  onTap(track) {
    if (track !== null) select(track);
  },
  onFrame: (ms) => addTime('map', ms),
}, FIXED_STEP_MS);

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.textContent = text;
  if (className) made.className = className;
  return made;
}

/** Runs after every step and every click. */
const updates: (() => void)[] = [];

function choices(parent: HTMLElement, items: readonly { readonly label: string; readonly pick: () => void; readonly isOn?: () => boolean }[]) {
  const row = element('div', '', 'choices');
  for (const { label, pick, isOn } of items) {
    const button = element('button', label);
    button.type = 'button';
    button.addEventListener('click', () => {
      pick();
      update();
    });
    if (isOn) updates.push(() => button.setAttribute('aria-pressed', String(isOn())));
    row.append(button);
  }
  parent.append(row);
}

function numbers(parent: HTMLElement, rows: readonly (readonly [label: string, value: () => string])[]) {
  const grid = element('div', '', 'numbers');
  for (const [label, value] of rows) {
    const shown = element('b');
    updates.push(() => {
      const text = value();
      if (shown.textContent !== text) shown.textContent = text;
    });
    grid.append(element('span', label), shown);
  }
  parent.append(grid);
}

const lineOf = () => scene.lines.find((l) => l.track.id === selected);
const change = (by: Change) => {
  if (selected !== null) scene = changeLine(scene, selected, by);
};

function select(track: number) {
  selected = track;
  map.select(track);
  update();
}

const show = () => map.show({ tick: scene.tick, tracks: scene.lines.map((l) => l.track) });

let crowd: number | null = null;
function start(next: Scene, mites: number | null) {
  scene = next;
  crowd = mites;
  show();
  map.fit(PANEL_WIDTH);
  select(1);
}

function update() {
  for (const run of updates) run();
  show();
}

panel.append(element('h1', 'Mite test'));
panel.append(element('p', 'Each mite is real. Click a track to pick it, drag to move the map, and use the wheel to zoom.'));
choices(panel, [
  { label: '3 tracks', pick: () => start(smallScene(), null), isOn: () => crowd === null },
  ...[1000, 5000, 10_000].map((mites) => ({ label: `${number.format(mites)} mites`, pick: () => start(crowdScene(mites), mites), isOn: () => crowd === mites })),
]);
numbers(panel, [
  ['Mites in all', () => number.format(scene.lines.reduce((sum, l) => sum + miteCount(l.track), 0))],
]);

panel.append(element('h2', 'The track you picked'));
numbers(panel, [
  ['Length', () => `${lineOf()?.track.hexes.length ?? 0} tiles`],
  ['Mites', () => String(lineOf() ? miteCount(lineOf()!.track) : 0)],
  ['Should bring, items a minute', () => String(lineOf() ? Math.round(throughputOf(lineOf()!.track)) : 0)],
  ['Brings, as measured', () => {
    const line = lineOf();
    return String((line && deliveryOf(line, FIXED_STEP_MS)) ?? 'measuring');
  }],
  ['Most this harness allows', () => String(lineOf() ? (carryOf(lineOf()!.track.harness) * 60_000) / HOPPER_MS : 0)],
]);
choices(panel, [-5, -1, 1, 5, 20].map((mites) => ({ label: `${mites > 0 ? '+' : '−'}${Math.abs(mites)}`, pick: () => change({ mites }) })));
panel.append(element('h2', 'Harness'));
choices(panel, HARNESSES.map(({ id, label, load }) => ({ label: `${label} (${load})`, pick: () => change({ harness: id }), isOn: () => lineOf()?.track.harness === id })));
panel.append(element('h2', 'Mites eat'));
choices(panel, FEEDS.map(({ id, label, percent }) => ({ label: `${label} (${percent}%)`, pick: () => change({ feed: id }), isOn: () => lineOf()?.track.feed === id })));
panel.append(element('h2', 'First hopper'));
choices(panel, SUPPLIES.map(({ label, perMinute }) => ({ label, pick: () => change({ supply: perMinute }), isOn: () => lineOf()?.supply === perMinute })));
panel.append(element('h2', 'Last hopper'));
choices(panel, [false, true].map((isFull) => ({
  label: isFull ? 'Full' : 'Has room', pick: () => change({ isFull }), isOn: () => (lineOf()?.track.to.capacity === 0) === isFull,
})));

start(scene, null);
startLoop(FIXED_STEP_MS, (steps) => {
  const began = performance.now();
  for (let i = 0; i < steps; i++) scene = stepScene(scene, FIXED_STEP_MS);
  const stepped = performance.now();
  addTime('sim', (stepped - began) / steps);
  update();
  addTime('panel', performance.now() - stepped);
});
