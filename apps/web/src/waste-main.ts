import './style.css';
import './waste-main.css';
import { createWasteMap } from '@hex/render';
import { equals, FIXED_STEP_MS, wasteland as w, type Axial } from '@hex/sim';
import { startLoop } from './loop.ts';
import { setHtml } from './morph.ts';
import { WASTE_ART } from './waste-art.ts';
import { buildPanel, buildProblem, goalPanel, isLine, isOpenGround, menuPanel, pasteOrder, recipeName, rockyPanel, tilePanel, TOOL_KEYS, toolsOf, turnOf, wayTo, type Act, type View } from './waste-panel.ts';

/** The new game in the wasteland (D72), at /wasteland.html, beside the old one until it can replace it. */

const SAVE_KEY = 'hex-wasteland.auto';
const SAVE_MS = 5000;
const TOAST_MS = 4500;
const PAN = 60;
/** Between the mouse and the menu of a right click, in pixels. */
const MENU_GAP = 14;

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

const NO_VIEW: View = { chosen: null, picked: null, placing: null, points: [], facing: 0, menu: null, copied: null, isRestarting: false };
let state = restore();
let view = NO_VIEW;
let hover: Axial | null = null;

const map = createWasteMap(part('field'), WASTE_ART, {
  onTap(hex) {
    if (isClosing) return;
    if (view.placing) return place(hex);
    // Open ground has nothing to look at, so a click there sends Rocky.
    const isWalk = isOpenGround(state, hex);
    view = { ...view, chosen: isWalk ? null : hex };
    if (isWalk) run({ type: 'walk', hex });
    refresh();
  },
  onHover(hex) {
    if (hover === hex || (hover && hex && equals(hover, hex))) return;
    hover = hex;
    mark();
  },
  onRightClick(hex, at) {
    if (view.placing) view = { ...view, placing: null, points: [] };
    else {
      view = { ...view, menu: hex };
      menuAt = at;
    }
    refresh();
  },
}, FIXED_STEP_MS);

/** Where the menu was opened, and whether the press that is going on closed one. Such a press does nothing else on the map. */
let menuAt = { x: 0, y: 0 };
let isClosing = false;
const menu = part('menu');
function closeMenu(): boolean {
  if (!view.menu) return false;
  view = { ...view, menu: null };
  refresh();
  return true;
}
document.addEventListener('pointerdown', (e) => {
  if (!menu.contains(e.target as Node)) isClosing = closeMenu();
}, { capture: true });
document.addEventListener('wheel', (e) => {
  if (!menu.contains(e.target as Node)) closeMenu();
}, { capture: true, passive: true });
menu.addEventListener('contextmenu', (e) => e.preventDefault());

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
  view = { ...view, menu: null };
  if (asked.type !== 'restart') view = { ...view, isRestarting: false };
  switch (asked.type) {
    case 'pick': view = { ...view, picked: view.picked === asked.good ? null : asked.good }; break;
    case 'place': {
      const problem = buildProblem(state, asked.kind);
      if (problem) say(problem);
      view = { ...view, placing: problem || view.placing === asked.kind ? null : asked.kind, points: [] };
      if (view.placing === 'track') say('Click the building where mites load, then the one where they unload. It goes under what is in its way');
      if (view.placing === 'aqueduct') say('Click the Brine Scoop-Wheel, then the Fungal Vat');
      if (view.placing && !isLine(view.placing) && w.buildingDef(view.placing).isLong) say('Goods go in at the tile you click and come out at the other. R turns it, Shift and R the other way');
      break;
    }
    case 'turn-ghost': view = { ...view, facing: (view.facing + 6 - asked.by) % 6 }; break;
    case 'copy':
    case 'paste': {
      const building = state.buildings.find((b) => b.id === asked.building);
      if (building) asked.type === 'copy' ? copy(building) : paste(building);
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

function copy({ kind, recipe }: w.Building) {
  if (!recipe) return say(`The ${w.buildingDef(kind).label} has no settings to copy`);
  view = { ...view, copied: { kind, recipe } };
  say(`Copied: ${w.buildingDef(kind).label}, ${recipeName(w.recipeDef(recipe)!)}`);
}
function paste(building: w.Building) {
  const order = pasteOrder(building, view.copied);
  if (typeof order === 'string') say(order);
  else if (run(order)) say(`The ${w.buildingDef(building.kind).label} makes ${recipeName(w.recipeDef(view.copied!.recipe)!)} now`);
}

/** The building under the mouse, or else the chosen one. */
const pointedAt = () => [hover, view.chosen].flatMap((hex) => (hex && w.buildingAt(state, hex)) || [])[0];
function turnBuilding(isLeft: boolean) {
  const building = pointedAt();
  if (!building) return;
  if (building.facing === undefined) say(`The ${w.buildingDef(building.kind).label} has no direction. Tracks can use any of its walls`);
  else act(turnOf(state, building, isLeft));
}

document.addEventListener('click', (e) => {
  const json = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset['act'];
  if (json) act(JSON.parse(json) as Act);
});

addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'c' || e.key === 'v')) {
    // Text that is selected, and fields, are for the browser.
    const building = pointedAt();
    if (!building || getSelection()?.isCollapsed === false || (e.target as Element).closest('input, textarea, [contenteditable]')) return;
    e.preventDefault();
    return act({ type: e.key === 'c' ? 'copy' : 'paste', building: building.id });
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const pans: Readonly<Record<string, readonly [number, number]>> = {
    KeyW: [0, PAN], KeyA: [PAN, 0], KeyS: [0, -PAN], KeyD: [-PAN, 0], ArrowUp: [0, PAN], ArrowLeft: [PAN, 0], ArrowDown: [0, -PAN], ArrowRight: [-PAN, 0],
  };
  const way = pans[e.code];
  const key = e.code === 'Minus' ? '-' : e.code === 'Equal' ? '=' : /^Digit\d$/.test(e.code) ? e.code.slice(5) : '';
  const kind = key ? toolsOf(state)[TOOL_KEYS.indexOf(key)] : undefined;
  if (e.code === 'Escape' && closeMenu()) return;
  if (way) {
    closeMenu();
    map.panBy(...way);
  }
  else if (kind) act({ type: 'place', kind });
  else if (e.code === 'KeyR') {
    if (view.placing) act({ type: 'turn-ghost', by: e.shiftKey ? -1 : 1 });
    else turnBuilding(e.shiftKey);
  } else if (e.code === 'Escape') {
    view = view.placing ? { ...view, placing: null, points: [] } : { ...NO_VIEW, copied: view.copied };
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
    chosen: view.menu ?? chosen, hover,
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

function showMenu() {
  const html = menuPanel(state, view);
  if (shown.get('menu') === html && !html) return;
  show('menu', html);
  // It stays on the screen, also when it grows.
  Object.assign(menu.style, { left: `${Math.max(4, Math.min(menuAt.x + MENU_GAP, innerWidth - menu.offsetWidth - 4))}px`, top: `${Math.max(4, Math.min(menuAt.y, innerHeight - menu.offsetHeight - 4))}px` });
}

function refresh() {
  map.show(state);
  mark();
  show('goal', goalPanel(state));
  show('rocky', rockyPanel(state, view));
  show('tile', tilePanel(state, view));
  show('build', buildPanel(state, view));
  showMenu();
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
