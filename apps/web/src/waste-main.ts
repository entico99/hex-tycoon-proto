import './style.css';
import './waste-main.css';
import { createWasteMap } from '@hex/render';
import { equals, FIXED_STEP_MS, wasteland as w, type Axial } from '@hex/sim';
import { startLoop } from './loop.ts';
import { setHtml } from './morph.ts';
import { WASTE_ART } from './waste-art.ts';
import { buildPanel, buildProblem, goalPanel, rockyPanel, tilePanel, type Act, type View } from './waste-panel.ts';

/** The new game in the wasteland (D72), at /wasteland.html, beside the old one until it can replace it. */

const SAVE_KEY = 'hex-wasteland.auto';
const SAVE_MS = 5000;
const TOAST_MS = 4500;
const PAN = 60;

const part = (id: string) => document.querySelector<HTMLElement>(`#${id}`)!;
const toast = part('toast');

const newSeed = () => Math.floor(Math.random() * 2 ** 31);
function restore(): w.State {
  try {
    return w.load(localStorage.getItem(SAVE_KEY) ?? '') ?? w.newGame(newSeed());
  } catch {
    return w.newGame(newSeed()); // storage is blocked
  }
}
function save() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch { /* The game goes on without saves. */ }
}

const NO_VIEW: View = { chosen: null, picked: null, placing: null, isRestarting: false };
let state = restore();
let view = NO_VIEW;
let hover: Axial | null = null;

const map = createWasteMap(part('field'), WASTE_ART, {
  onTap(hex) {
    if (view.placing) return place(hex);
    view = { ...view, chosen: hex };
    refresh();
  },
  onHover(hex) {
    if (hover === hex || (hover && hex && equals(hover, hex))) return;
    hover = hex;
    mark();
  },
  onRightClick(hex) {
    if (view.placing) view = { ...view, placing: null };
    else run({ type: 'walk', hex });
    refresh();
  },
});

let toastTimer = 0;
function say(text: string) {
  toast.textContent = text;
  toast.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('on'), TOAST_MS);
}

function run(order: w.Order): boolean {
  const outcome = w.order(state, order);
  if (outcome.ok) state = outcome.state;
  else say(outcome.reason);
  return outcome.ok;
}

function place(hex: Axial) {
  if (view.placing && run({ type: 'build', kind: view.placing, hex })) view = { ...view, chosen: hex, placing: null };
  refresh();
}

function act(asked: Act) {
  if (asked.type !== 'restart') view = { ...view, isRestarting: false };
  switch (asked.type) {
    case 'pick': view = { ...view, picked: view.picked === asked.good ? null : asked.good }; break;
    case 'place': {
      const problem = buildProblem(state, asked.kind);
      if (problem) say(problem);
      view = { ...view, placing: problem || view.placing === asked.kind ? null : asked.kind };
      break;
    }
    case 'ask-restart': view = { ...view, isRestarting: true }; break;
    case 'restart':
      state = w.newGame(newSeed());
      view = NO_VIEW;
      map.recenter();
      save();
      break;
    default: run(asked);
  }
  refresh();
}

document.addEventListener('click', (e) => {
  const json = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset['act'];
  if (json) act(JSON.parse(json) as Act);
});

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const pans: Readonly<Record<string, readonly [number, number]>> = {
    KeyW: [0, PAN], KeyA: [PAN, 0], KeyS: [0, -PAN], KeyD: [-PAN, 0], ArrowUp: [0, PAN], ArrowLeft: [PAN, 0], ArrowDown: [0, -PAN], ArrowRight: [-PAN, 0],
  };
  const way = pans[e.code];
  const kind = /^Digit[1-9]$/.test(e.code) ? w.BUILDINGS[Number(e.code.slice(5)) - 1]?.id : undefined;
  if (way) map.panBy(...way);
  else if (kind) act({ type: 'place', kind });
  else if (e.code === 'Escape') {
    view = view.placing ? { ...view, placing: null } : NO_VIEW;
    refresh();
  }
});

function mark() {
  const { placing, chosen } = view;
  map.mark({
    chosen, hover,
    ghost: placing && hover ? { kind: placing, hex: hover, isGood: w.order(state, { type: 'build', kind: placing, hex: hover }).ok } : null,
  });
}

const shown = new Map<string, string>();
function show(id: string, html: string) {
  if (shown.get(id) === html) return;
  shown.set(id, html);
  setHtml(part(id), html);
}

function refresh() {
  map.show(state);
  mark();
  show('goal', goalPanel(state));
  show('rocky', rockyPanel(state, view));
  show('tile', tilePanel(state, view));
  show('build', buildPanel(state, view));
}
refresh();

startLoop(FIXED_STEP_MS, (steps) => {
  const before = state.notice;
  for (let i = 0; i < steps; i++) state = w.tick(state, FIXED_STEP_MS);
  if (state.notice && state.notice !== before) say(state.notice.text);
  refresh();
});
setInterval(save, SAVE_MS);
addEventListener('pagehide', save);
