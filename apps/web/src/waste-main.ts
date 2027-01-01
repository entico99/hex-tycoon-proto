import './style.css';
import './waste-main.css';
import { createWasteMap } from '@hex/render';
import { equals, FIXED_STEP_MS, wasteland as w, type Axial } from '@hex/sim';
import { startLoop } from './loop.ts';
import { setHtml } from './morph.ts';
import { WASTE_ART } from './waste-art.ts';
import { buildPanel, buildProblem, goalPanel, isLine, rockyPanel, tilePanel, TOOL_KEYS, toolsOf, wayTo, type Act, type View } from './waste-panel.ts';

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

const NO_VIEW: View = { chosen: null, picked: null, placing: null, points: [], facing: 0, isRestarting: false };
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
    if (view.placing) view = { ...view, placing: null, points: [] };
    else run({ type: 'walk', hex });
    refresh();
  },
}, FIXED_STEP_MS);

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

const buildOrder = (kind: w.BuildingKind, hex: Axial): w.Order => ({ type: 'build', kind, hex, ...(w.buildingDef(kind).isLong ? { facing: view.facing } : {}) });

function place(hex: Axial) {
  if (view.placing && isLine(view.placing)) return placeLine(view.placing, hex);
  if (view.placing && run(buildOrder(view.placing, hex))) view = { ...view, chosen: hex, placing: null };
  refresh();
}

/** A track or an aqueduct goes from one building to another. Clicks between them are points that it passes. */
function placeLine(line: w.LineKind, hex: Axial) {
  const { points } = view;
  const isEnd = w.isLineEnd(state, hex, line);
  if (points.length === 0) {
    if (isEnd) view = { ...view, points: [hex] };
    else say(line === 'track' ? 'A track begins at a building. Click the one where mites load' : 'An aqueduct begins at a Brine Scoop-Wheel');
    return refresh();
  }
  if (equals(points[0]!, hex)) {
    view = { ...view, points: [] };
    return refresh();
  }
  const { from, to, hexes, under, problem } = wayTo(state, line, points, hex);
  if (problem) say(problem);
  else if (!isEnd) view = { ...view, points: [...points, hex] };
  else if (run({ type: line, from, to, hexes, under })) view = { ...view, chosen: null, placing: null, points: [] };
  refresh();
}

function act(asked: Act) {
  if (asked.type !== 'restart') view = { ...view, isRestarting: false };
  switch (asked.type) {
    case 'pick': view = { ...view, picked: view.picked === asked.good ? null : asked.good }; break;
    case 'place': {
      const problem = buildProblem(state, asked.kind);
      if (problem) say(problem);
      view = { ...view, placing: problem || view.placing === asked.kind ? null : asked.kind, points: [] };
      if (view.placing === 'track') say('Click the building where mites load, then the one where they unload. It goes under what is in its way');
      if (view.placing === 'aqueduct') say('Click the Brine Scoop-Wheel, then the Fungal Vat');
      if (view.placing && !isLine(view.placing) && w.buildingDef(view.placing).isLong) say('Goods go in at the tile you click and come out at the other. R turns it');
      break;
    }
    case 'choose': view = { ...view, chosen: asked.hex }; break;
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
  const key = e.code === 'Minus' ? '-' : e.code === 'Equal' ? '=' : /^Digit\d$/.test(e.code) ? e.code.slice(5) : '';
  const kind = key ? toolsOf(state)[TOOL_KEYS.indexOf(key)] : undefined;
  if (way) map.panBy(...way);
  else if (kind) act({ type: 'place', kind });
  else if (e.code === 'KeyR' && view.placing) {
    // Directions count counterclockwise, R turns clockwise.
    view = { ...view, facing: (view.facing + (e.shiftKey ? 1 : 5)) % 6 };
    mark();
  } else if (e.code === 'Escape') {
    view = view.placing ? { ...view, placing: null, points: [] } : NO_VIEW;
    refresh();
  }
});

/** What the mouse points at follows from these. Looking for a way takes too long to do it in every frame. */
let marked: readonly unknown[] = [];
function mark() {
  const now = [state, view, hover];
  if (now.every((part, i) => part === marked[i])) return;
  marked = now;
  const { placing, chosen, points } = view;
  const line = placing && isLine(placing) ? placing : null;
  const way = line && hover && points.length > 0 ? wayTo(state, line, points, hover) : undefined;
  map.mark({
    chosen, hover,
    ghost: placing && !isLine(placing) && hover ? { kind: placing, hex: hover, facing: view.facing, isGood: w.order(state, buildOrder(placing, hover)).ok } : null,
    way: !line ? null : way ? { line, from: way.from, hexes: way.hexes, under: way.under, to: way.to, isGood: !way.problem }
      : points.length > 0 ? { line, from: points[0]!, hexes: [], under: [], to: points[0]!, isGood: true } : null,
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
