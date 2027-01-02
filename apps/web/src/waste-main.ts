import './style.css';
import './waste-main.css';
import { createWasteMap } from '@hex/render';
import { distance, equals, FIXED_STEP_MS, wasteland as w, type Axial } from '@hex/sim';
import { startLoop } from './loop.ts';
import { setHtml } from './morph.ts';
import { placePopup, roomAt, type Box, type Side } from './popup.ts';
import type { Timed } from './perf.ts';
import { SOLID_ART, WASTE_ART } from './waste-art.ts';
import { buildPanel, closesPanel, BELOW, buildProblem, costPanel, dragTo, gamePanel, goalPanel, gripOf, ground, isLine, isOpenGround, menuPanel, pasteOrder, pinsOf, recipeName, researchPanel, rockyPanel, stepPanel, tilePanel, TOOL_KEYS, toolsOf, treePanel, turnOf, wayTo, type Act, type View } from './waste-panel.ts';

/** The new game in the wasteland (D72), at /wasteland.html, beside the old one until it can replace it. */

const SAVE_KEY = 'hex-wasteland.auto';
const SAVE_MS = 5000;
const TOAST_MS = 4500;
const PAN = 60;
/** Between the mouse and the menu of a right click, in pixels. */
const MENU_GAP = 14;
/** Between the mouse and the price of a line. */
const COST_GAP = 26;

const part = (id: string) => document.querySelector<HTMLElement>(`#${id}`)!;
const toast = part('toast');

const newSeed = () => Math.floor(Math.random() * 2 ** 31);
function restore(): w.State {
  try {
    const saved = localStorage.getItem(SAVE_KEY);
    const read = w.load(saved ?? '');
    // A game that this version cannot go on with is kept, in case somebody still wants it.
    if (saved && !read) localStorage.setItem(`${SAVE_KEY}.old`, saved);
    return read ?? w.newGame(newSeed());
  } catch {
    return w.newGame(newSeed()); // storage is blocked
  }
}
function save() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch { /* The game goes on without saves. */ }
}

const NO_VIEW: View = { chosen: null, picked: null, placing: null, points: [], grip: null, facing: 0, menu: null, route: null, copied: null, isPlan: false, marked: [], isRestarting: false, isTree: false };
let state = restore();
let view = NO_VIEW;
let hover: Axial | null = null;
/** What each panel shows. */
const shown = new Map<string, string>();
/** Nothing is placed or drawn any more. */
const DONE = { placing: null, points: [], grip: null } as const;

/** The rendered look is a trial. L changes between it and the drawn one (D96). */
let isSolid = true;
const map = createWasteMap(part('field'), SOLID_ART, {
  onTap(hex) {
    if (isClosing) return;
    if (view.route) return bend(nearestTile(hex), hex, true);
    if (view.placing) return place(hex);
    const ghost = w.ghostAt(state, hex);
    if (ghost) {
      const isIn = view.marked.includes(ghost.id);
      view = { ...view, chosen: null, marked: !view.isPlan ? [ghost.id] : isIn ? view.marked.filter((id) => id !== ghost.id) : [...view.marked, ghost.id] };
      return refresh();
    }
    const isIdle = view.isPlan || view.marked.length > 0;
    view = { ...view, marked: [] };
    // Open ground has nothing to look at, so a click there sends Rocky.
    const isWalk = isOpenGround(state, hex);
    view = { ...view, chosen: isWalk ? null : hex };
    // A click on the other Rocky chooses it.
    if (isWalk && !isIdle) run(state.other && equals(state.other.rocky.hex, hex) ? { type: 'switch' } : { type: 'walk', hex });
    refresh();
  },
  onHover(hex, at) {
    moveCost(at);
    if (hover === hex || (hover && hex && equals(hover, hex))) return;
    hover = hex;
    mark();
  },
  onRightClick(hex, at) {
    if (view.route) view = { ...view, route: null };
    else if (view.placing) view = { ...view, ...DONE };
    else {
      view = { ...view, menu: hex, chosen: null };
      menuAt = at;
    }
    refresh();
  },
  onGrab(hex, at) {
    if (isClosing) return false;
    const now = ground(state, view);
    const grip = w.looseEndAt(now, hex);
    if (view.route && !(grip?.line === view.route.line && view.route.ways.length === 1)) {
      pulled = view.route.ways.at(-1)!.hexes.findIndex((h) => equals(h, hex));
      return pulled >= 0;
    }
    const { placing, points } = view;
    // A loose end is dragged on, with or without a tool (D93).
    if (grip && points.length === 0 && (!placing || placing === gripOf(now, grip).placing)) {
      view = { ...view, ...gripOf(now, grip), route: null, chosen: null };
      dragged = view.points;
      return true;
    }
    if (!placing && view.isPlan) {
      boxed = at;
      return true;
    }
    if (!placing || !isLine(placing)) return false;
    // A new line is dragged out of a building, and one that was begun goes on at its last point.
    if (points.length === 0 ? !w.isLineStart(now, hex, placing) : !isSame(points.at(-1)!, hex)) return false;
    dragged = points.length === 0 ? [hex] : points;
    return true;
  },
  onDrag(hex, at) {
    moveCost(at);
    if (boxed) {
      const [left, top] = [Math.min(boxed.x, at.x), Math.min(boxed.y, at.y)];
      Object.assign(box.style, { display: 'block', left: `${left}px`, top: `${top}px`, width: `${Math.abs(at.x - boxed.x)}px`, height: `${Math.abs(at.y - boxed.y)}px` });
      boxTo = at;
      return;
    }
    if (hover && equals(hover, hex)) return;
    hover = hex;
    if (view.route) return bend(pulled, hex, false);
    const first = dragged[0]!;
    // Inside the first building nothing is laid yet, and a second tile of another one adds none.
    if (isSame(first, hex)) dragged = [hex];
    else {
      if (dragged.length > 1 && w.buildingAt(ground(state, view), hex) && isSame(dragged.at(-1)!, hex)) dragged = dragged.slice(0, -1);
      dragged = dragTo(dragged, hex);
    }
    view = { ...view, points: dragged.length > 1 ? dragged.slice(0, -1) : dragged };
    refresh();
  },
  onDrop() {
    if (boxed) {
      const [a, b] = [boxed, boxTo];
      const isIn = (h: Axial) => {
        const { left, right, top, bottom } = map.boxOf([h]);
        const [x, y] = [(left + right) / 2, (top + bottom) / 2];
        return x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y);
      };
      view = { ...view, chosen: null, marked: state.plan.filter((g) => w.tilesOfGhost(g).some(isIn)).map((g) => g.id) };
      boxed = null;
      box.style.display = 'none';
      return refresh();
    }
    if (view.route) {
      const { line, ways, bent } = view.route;
      view = { ...view, route: { line, ways: bent ? [...ways, bent] : ways, bent: null } };
    } else if (view.placing && isLine(view.placing) && dragged.length > 1) {
      const last = dragged.at(-1)!;
      if (w.isLineEnd(ground(state, view), last, view.placing)) return placeLine(view.placing, last);
      view = { ...view, points: dragged };
    }
    refresh();
  },
  onMove: () => placeTile(),
}, FIXED_STEP_MS);

/** The panel of the chosen tile lies beside it. Sizes come from an observer, so moving the map reads none from the page. */
const tile = part('tile');
const sizes = new Map<Element, { readonly width: number; readonly height: number }>();
const NO_SIZE = { width: 0, height: 0 };
const EDGE = 8;
/** As wide as a machine is with its two parts side by side. */
const WIDE = 550;
let side: { readonly hex: Axial; readonly side: Side } | null = null;
function placeTile() {
  const { chosen } = view;
  if (!chosen || !shown.get('tile')) return;
  const [goal, rocky, build, own] = ['goal', 'rocky', 'build', 'tile'].map((id) => sizes.get(part(id)) ?? NO_SIZE) as [typeof NO_SIZE, typeof NO_SIZE, typeof NO_SIZE, typeof NO_SIZE];
  const free: Box = { left: build.width + 2 * EDGE, top: EDGE, right: innerWidth - EDGE, bottom: innerHeight - rocky.height - 2 * EDGE };
  const building = w.buildingAt(state, chosen);
  const on = map.boxOf(building ? w.tilesOf(building) : [chosen]);
  tile.classList.toggle('wide', Math.max(roomAt('left', on, free), roomAt('right', on, free)) >= WIDE);
  tile.style.maxHeight = `${free.bottom - free.top}px`;
  if (own.width === 0) return; // the observer calls again once it has a size
  const over: Box = { left: (innerWidth - goal.width) / 2, top: EDGE, right: (innerWidth + goal.width) / 2, bottom: EDGE + goal.height };
  const at = placePopup(on, own, free, over, side && equals(side.hex, chosen) ? side.side : null);
  side = { hex: chosen, side: at.side };
  tile.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
}
const observer = new ResizeObserver((entries) => {
  for (const { target, borderBoxSize } of entries) sizes.set(target, { width: borderBoxSize[0]!.inlineSize, height: borderBoxSize[0]!.blockSize });
  placeTile();
});
for (const id of ['goal', 'rocky', 'build', 'tile']) observer.observe(part(id), { box: 'border-box' });

/** The tiles of a line that is being dragged, and which tile of a finished one is pulled. */
let dragged: readonly Axial[] = [];
let pulled = 0;
/** Whether two tiles are one, or belong to one building. */
const isSame = (a: Axial, b: Axial): boolean => {
  const [one, other] = [a, b].map((hex) => w.buildingAt(ground(state, view), hex));
  return equals(a, b) || (one !== undefined && one === other);
};
/** Where a box around plans was begun, and where the mouse is now. */
const box = part('box');
let boxed: { readonly x: number; readonly y: number } | null = null;
let boxTo = { x: 0, y: 0 };
function nearestTile(hex: Axial): number {
  const { hexes } = view.route!.ways.at(-1)!;
  return hexes.reduce((best, h, i) => (distance(h, hex) < distance(hexes[best]!, hex) ? i : best), 0);
}
/** Pulls one tile of a finished line elsewhere. Nothing is laid before the player agrees. */
function bend(index: number, goal: Axial, isDone: boolean) {
  const { line, ways } = view.route!;
  const way = ways.at(-1)!;
  const bent = equals(way.hexes[index]!, goal) ? null : w.bendWay(state, line, way, index, goal) ?? null;
  if (!bent && isDone && !equals(way.hexes[index]!, goal)) say('There is no way past this tile');
  view = { ...view, route: isDone && bent ? { line, ways: [...ways, bent], bent: null } : { line, ways, bent: isDone ? null : bent } };
  refresh();
}

/** What a line costs stands beside the mouse. Moving it reads no sizes from the page. */
const cost = part('cost');
function moveCost({ x, y }: { readonly x: number; readonly y: number }) {
  const isLeft = x > innerWidth / 2;
  cost.style.transform = `translate(${x + (isLeft ? -COST_GAP : COST_GAP)}px, ${y}px) translate(${isLeft ? '-100%' : '0'}, -50%)`;
}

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

/** What was ordered last over a plan. The same order again replaces that plan. */
let refused = '';
/** Puts something on the land, or only into the plan. */
function put(order: w.Order): boolean {
  if (view.isPlan) return run({ type: 'plan', order: order as w.Placing });
  const asked = JSON.stringify(order);
  const outcome = w.order(state, order);
  if (!outcome.ok && outcome.isPlanned) {
    if (refused === asked) return run({ ...order, replaces: true } as w.Order);
    refused = asked;
    say('You have planned something else here. Do it once more to replace that plan');
    return false;
  }
  refused = '';
  return run(order);
}
/** In the plan the tool stays, to go on with the next one. */
const placed = () => (view = { ...view, chosen: null, ...DONE, ...(view.isPlan ? { placing: view.placing } : {}) });

const buildOrder = (kind: w.BuildingKind, hex: Axial): w.Order => ({ type: 'build', kind, hex, ...(w.buildingDef(kind).isLong ? { facing: view.facing } : {}) });

function place(hex: Axial) {
  if (view.placing && isLine(view.placing)) return placeLine(view.placing, hex);
  if (view.placing && put(buildOrder(view.placing, hex))) placed();
  refresh();
}

/** A track or an aqueduct goes from one building to another, or begins or ends on bare ground (D93). Clicks between them are points that it passes. */
function placeLine(line: w.LineKind, hex: Axial) {
  const { points, grip } = view;
  const now = ground(state, view);
  if (points.length === 0) {
    const end = w.looseEndAt(now, hex);
    if (end && gripOf(now, end).placing === line) view = { ...view, ...gripOf(now, end) };
    else if (w.isLineStart(now, hex, line)) view = { ...view, points: [hex] };
    else if (line === 'track' && w.trackAt(now, hex)) say(w.forkProblem(now, hex)!);
    else say(w.hasSignal(now, hex) ? 'Something is in the way here. Begin at a building or on open ground' : 'There is no signal here. Build closer to it first');
    return refresh();
  }
  // A second click on the last tile ends it there.
  if ((points.length > 1 || grip) && equals(points.at(-1)!, hex)) return finishLine();
  if (equals(points[0]!, hex) && !grip) {
    view = { ...view, points: [] };
    return refresh();
  }
  const { problem, order } = wayTo(now, line, points, hex, grip);
  const again = points.findIndex((h) => equals(h, hex));
  if (again >= 0) view = { ...view, points: points.slice(0, again + 1) };
  else if (problem) say(problem);
  else if (!w.isLineEnd(now, hex, line)) view = { ...view, points: [...points, hex] };
  else if (order && put(order)) placed();
  refresh();
}
/** Ends a line at its last point, on bare ground. */
function finishLine() {
  const { placing, points, grip } = view;
  if (!placing || !isLine(placing) || points.length < (grip ? 1 : 2)) return;
  const { order, problem } = wayTo(ground(state, view), placing, points.slice(0, -1), points.at(-1)!, grip);
  if (!order) say(problem ?? BELOW);
  else if (put(order)) placed();
  refresh();
}

function act(asked: Act) {
  view = { ...view, menu: null, ...(asked.type === 'take-back' || asked.type === 'agree' ? {} : { route: null }) };
  if (asked.type !== 'restart') view = { ...view, isRestarting: false };
  switch (asked.type) {
    case 'pick': view = { ...view, picked: view.picked === asked.good ? null : asked.good }; break;
    case 'place': {
      const problem = buildProblem(ground(state, view), asked.kind);
      if (problem) say(problem);
      view = { ...view, ...DONE, placing: problem || view.placing === asked.kind ? null : asked.kind };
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
    case 'route': {
      const line = [...state.tracks, ...state.aqueducts].find((l) => l.id === asked.line);
      if (line) view = { ...view, ...DONE, isPlan: false, marked: [], chosen: null, route: { line: line.id, ways: [{ hexes: line.hexes, under: line.under }], bent: null } };
      break;
    }
    case 'take-back':
      if (view.route) view = { ...view, route: { ...view.route, ways: view.route.ways.slice(0, Math.max(1, view.route.ways.length - 1)), bent: null } };
      else if (!view.grip || view.points.length > 1) view = { ...view, points: view.points.slice(0, -1) };
      break;
    case 'agree':
      if (view.route && put({ type: 'reroute', line: view.route.line, ...view.route.ways.at(-1)! })) view = { ...view, route: null };
      break;
    case 'continue': {
      const now = ground(state, view);
      const grip = w.looseEndAt(now, asked.hex);
      if (grip) view = { ...view, ...gripOf(now, grip), chosen: null };
      break;
    }
    case 'finish': return finishLine();
    case 'plan-mode': view = { ...view, ...DONE, isPlan: !view.isPlan, marked: [], chosen: null }; break;
    case 'mark': view = { ...view, marked: asked.ghosts }; break;
    case 'leave': break;
    case 'tree': view = { ...view, isTree: !view.isTree }; break;
    case 'close': view = { ...view, chosen: null }; break;
    case 'choose': view = { ...view, chosen: asked.hex }; break;
    case 'ask-restart': view = { ...view, isRestarting: true }; break;
    case 'restart':
      state = w.newGame(newSeed());
      view = NO_VIEW;
      map.recenter();
      save();
      break;
    default: if (run(asked) && closesPanel(asked)) view = { ...view, chosen: null };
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
  else if (e.code === 'KeyQ') {
    if (state.other && !e.repeat) act({ type: 'switch' });
  } else if (e.code === 'KeyL') {
    isSolid = !isSolid;
    map.dress(isSolid ? SOLID_ART : WASTE_ART);
  } else if (e.code === 'KeyP') {
    if (!e.repeat) act({ type: 'plan-mode' });
  } else if (e.code === 'Delete' && view.marked.length > 0) act({ type: 'unplan', ghosts: view.marked });
  else if (e.code === 'KeyT') {
    if (!e.repeat) act({ type: 'tree' });
  } else if (e.code === 'KeyR') {
    if (view.placing) act({ type: 'turn-ghost', by: e.shiftKey ? -1 : 1 });
    else turnBuilding(e.shiftKey);
  } else if (e.code === 'Backspace' && (view.route || view.points.length > 0)) act({ type: 'take-back' });
  else if (e.code === 'Enter' && (view.route || view.points.length > 0)) {
    // Not the button that has the focus as well.
    e.preventDefault();
    act({ type: view.route ? 'agree' : 'finish' });
  } else if (e.code === 'Escape') {
    view = view.isTree ? { ...view, isTree: false } : view.route ? { ...view, route: null } : view.placing ? { ...view, ...DONE } : view.marked.length > 0 ? { ...view, marked: [] } : view.isPlan && !view.chosen ? { ...view, isPlan: false } : view.isPlan ? { ...view, chosen: null } : { ...NO_VIEW, copied: view.copied };
    refresh();
  }
});

/** What the mouse points at follows from these. Looking for a way takes too long to do it in every frame. */
let marked: readonly unknown[] = [];
function mark() {
  const now = [state, view, hover];
  if (now.every((part, i) => part === marked[i])) return;
  marked = now;
  const { placing, chosen, points, route, grip } = view;
  const line = placing && isLine(placing) ? placing : null;
  const on = ground(state, view);
  const way = line && hover && points.length > 0 ? wayTo(on, line, points, hover, grip) : undefined;
  show('cost', costPanel(on, view, hover, way));
  const isGood = (order: w.Order) => {
    const outcome = w.order(on, order);
    return outcome.ok || !!outcome.isPlanned;
  };
  const ghost = placing && !isLine(placing) && hover ? { kind: placing, hex: hover, facing: view.facing, isGood: isGood(buildOrder(placing, hover)) } : null;
  map.mark({
    chosen: view.menu ?? chosen, hover, ghost,
    joins: ghost?.isGood && placing && !isLine(placing) && hover ? w.wouldJoin(on, placing, hover, view.facing) : [],
    picked: state.plan.filter((g) => view.marked.includes(g.id)).flatMap(w.tilesOfGhost),
    way: route ? routeMark(route) : !line ? null : way ? { line, pins: pinsOf(points), from: way.from, hexes: way.hexes, under: way.under, to: way.to, ...(way.loose ? { loose: way.loose } : {}), isGood: !way.problem }
      : points.length > 0 ? { line, pins: [], from: points[0]!, hexes: [], under: [], to: points[0]!, isGood: true } : null,
  });
}

function routeMark({ line, ways, bent }: NonNullable<View['route']>) {
  const way = bent ?? ways.at(-1)!;
  const track = state.tracks.find((t) => t.id === line);
  const aqueduct = state.aqueducts.find((a) => a.id === line);
  const own = track ?? aqueduct;
  if (!own) return null;
  const [from, to] = w.endsOfLine(state, line);
  const [first, last] = w.buildingsOf(own);
  return { line: track ? 'track' as const : aqueduct!.kind ?? 'aqueduct' as const, pins: [], from, to, ...w.looseOf(first === w.NOWHERE && !track?.trunk, last === w.NOWHERE), ...way, isGood: (ways.length === 1 && !bent) || w.order(state, { type: 'reroute', line, ...way }).ok };
}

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
  // The line may be gone by now.
  if (view.route && ![...state.tracks, ...state.aqueducts].some((l) => l.id === view.route!.line)) view = { ...view, route: null };
  const now = ground(state, view);
  if (view.marked.some((id) => !state.plan.some((g) => g.id === id))) view = { ...view, marked: view.marked.filter((id) => state.plan.some((g) => g.id === id)) };
  if (view.grip && ![...now.tracks, ...now.aqueducts].some((l) => l.id === view.grip!.line)) view = { ...view, ...DONE };
  map.show(state);
  mark();
  show('goal', goalPanel(state));
  show('rocky', rockyPanel(state, view));
  show('tile', tilePanel(state, view));
  if (view.chosen && !(side && equals(side.hex, view.chosen))) tile.scrollTop = 0;
  // A building may have been turned, or built there.
  placeTile();
  show('build', buildPanel(state, view));
  show('game', gamePanel(view));
  show('research', researchPanel(state, view));
  show('step', stepPanel(state));
  show('tree', treePanel(state, view));
  showMenu();
}
refresh();

/** Only for development: `npm run dev`, or `?perf` in the address of a build. F3 hides it. */
let addTime: ((what: Timed, ms: number) => void) | undefined;
if (import.meta.env.DEV || new URLSearchParams(location.search).has('perf')) {
  void import('./perf.ts').then(({ showTimings }) => (addTime = showTimings(document.body)));
}

startLoop(FIXED_STEP_MS, (steps) => {
  const before = state.notice;
  const began = performance.now();
  for (let i = 0; i < steps; i++) state = w.tick(state, FIXED_STEP_MS);
  const ticked = performance.now();
  addTime?.('sim', (ticked - began) / steps);
  if (state.notice && state.notice !== before) say(state.notice.text);
  refresh();
  addTime?.('panel', performance.now() - ticked);
});
setInterval(save, SAVE_MS);
addEventListener('pagehide', save);
