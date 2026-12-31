import '@hex/ui/hud.css';
import './style.css';
import { createRenderer, type Lens } from '@hex/render';
import {
  applyCommand, createInitialState, FIXED_STEP_MS, loadGame, SaveError, serialize, siteById,
  driftOf, equals, isAtWork, openJobs, ORIGIN, tick, type Axial, type Command, type StructureKind,
} from '@hex/sim';
import { createHud, type TooltipView } from '@hex/ui';
import { registerSW } from 'virtual:pwa-register';
import { ART } from './art.ts';
import { createAutoSave, restore, SAVE_KEY, startAutoSave, type Store } from './autosave.ts';
import { createHoverCache } from './hover.ts';
import { attachKeys } from './keys.ts';
import { describeLens, LENSES } from './lenses.ts';
import { startLoop } from './loop.ts';
import type { Timed } from './perf.ts';
import { describeRoute, dragRoute, routeOrder, startRoute, type Route } from './route.ts';
import {
  asPlanned, buildItems, cargoCount, describePanel, discoveryNote, modeTargets, moveGhost, NO_FOCUS, openingHint, placeMode, rotateAt, seeksPower, shownState,
  stockItems, tapMode, type Focus, type Mode, type Panel,
} from './panel.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
const hudRoot = document.querySelector<HTMLElement>('#hud')!;

const NEW_SEED = 1; // fixed for now; choosing a region is in the Parking Lot

/** Looks storage up on every call, because a blocked one throws as soon as it is touched. */
const store: Store = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

const restored = restore(store);
let seed = restored.save?.seed ?? NEW_SEED;
let state = restored.save?.state ?? createInitialState(seed);
let focus: Focus = NO_FOCUS;
let panel: Panel;
/** While on, new jobs are staged. */
let planning = false;
let lens: Lens = null;

/** The hex under the mouse, and where the mouse is. */
let hover: { readonly hex: Axial; readonly at: { readonly x: number; readonly y: number } } | null = null;
/** Where the last building was ordered. Until the mouse moves on, it is no reason to refuse the next one. */
let justPlaced: Axial | null = null;
let tooltip: TooltipView | null = null;
/** The corridor that the mouse is dragging, until it is let go or cancelled. */
let route: (Route & { readonly wasOn: boolean }) | null = null;

const describeHover = createHoverCache();

/** Only for development: `npm run dev`, or `?perf` in the address of a build. */
let addTime: ((what: Timed, ms: number) => void) | undefined;
if (import.meta.env.DEV || new URLSearchParams(location.search).has('perf')) {
  void import('./perf.ts').then(({ showTimings }) => (addTime = showTimings(hudRoot)));
}

const renderer = createRenderer(canvas, {
  onTap, onHover, onRightClick, onGrab, onDrag, onDrop,
  onFrame({ map, overlay }) {
    addTime?.('map', map);
    addTime?.('overlay', overlay);
  },
}, { art: ART });

const hud = createHud(hudRoot, {
  onSave() {
    try {
      store.setItem(SAVE_KEY, serialize(state, seed));
      hud.notify('Saved');
    } catch {
      hud.notify('Could not save: browser storage is unavailable');
    }
  },
  onLoad() {
    try {
      const json = store.getItem(SAVE_KEY);
      if (json === null) return hud.notify('No save yet');
      ({ state, seed } = loadGame(json));
      focus = NO_FOCUS;
      refresh();
      hud.notify('Loaded');
    } catch (error) {
      hud.notify(error instanceof SaveError ? error.message : 'Could not load the save');
    }
  },
  onToggleCoords: (visible) => renderer.setDebugCoords(visible),
  onZoom: (factor) => renderer.zoomBy(factor),
  onRecenter: () => renderer.recenter(),
  onTogglePlanning(on) {
    planning = on;
    hud.setPlanning(on);
    refresh();
    hud.notify(on ? 'Planning: new jobs are free until you start the plan' : 'New jobs are paid for and start right away');
  },
  onShowJobs() {
    focus = focus.jobs ? NO_FOCUS : { ...NO_FOCUS, jobs: true };
    refresh();
  },
  onShowCargo: toggleCargo,
  onShowResearch: toggleResearch,
  onToggleClaiming: toggleClaiming,
  onPickBuilding: (id) => pickBuilding(id as StructureKind),
  onPickLens: (id) => pickLens(id as Lens),
  onAction(id) {
    const intent = panel.intents.get(id);
    if (!intent) return;
    const isEntering = intent.type === 'mode' && !focus.mode;
    if (intent.type === 'mode') focus = { ...focus, mode: intent.mode };
    else if (intent.type === 'show-cargo') focus = { ...NO_FOCUS, cargo: true };
    else if (intent.type === 'ask-restart') focus = { ...focus, restart: true };
    else if (intent.type === 'restart') restart();
    else if (run(intent) && (intent.type === 'place' || intent.type === 'line' || intent.type === 'lay')) focus = { ...focus, mode: null };
    refresh();
    if (isEntering) showFocus();
  },
  onClosePanel: goBack,
});

/** Picking the lens that is on goes back to the normal map. */
function pickLens(id: Lens) {
  lens = lens === id ? null : id;
  refresh();
}

function toggleCargo() {
  focus = focus.cargo ? NO_FOCUS : { ...NO_FOCUS, cargo: true };
  refresh();
}

function toggleResearch() {
  focus = focus.research ? NO_FOCUS : { ...NO_FOCUS, research: true };
  refresh();
}

function toggleClaiming() {
  focus = focus.mode?.type === 'claim' ? NO_FOCUS : { ...NO_FOCUS, mode: { type: 'claim' } };
  refresh();
}

/** Leaving a mode goes back to the hex it started from. */
function goBack() {
  focus = focus.mode ? { ...focus, mode: null } : focus.restart ? { ...NO_FOCUS, jobs: true } : NO_FOCUS;
  refresh();
}

/** A ghost that follows the mouse. Picking the same building again puts it away. */
function pickBuilding(kind: StructureKind) {
  const item = buildItems(state, focus.mode).find((i) => i.id === kind);
  if (!item) return;
  if (!item.enabled) return hud.notify(item.detail);
  justPlaced = null;
  focus = item.active ? NO_FOCUS
    : { ...NO_FOCUS, mode: { ...placeMode(state, kind, hover?.hex ?? focus.hex ?? ORIGIN, planning), follows: true } };
  refresh();
}

function rotate(way: 1 | -1) {
  const at = hover?.hex ?? focus.hex;
  const turn = rotateAt(state, focus.mode, at, way);
  // Turning a building opens its panel, which says what happens to each corridor.
  if (turn.type === 'mode') focus = turn.mode.type === 'turn' && !focus.mode ? { ...NO_FOCUS, hex: at, mode: turn.mode } : { ...focus, mode: turn.mode };
  else if (turn.type === 'command') run(turn.command);
  else if (turn.type === 'refused') hud.notify(turn.reason);
  refresh();
}

attachKeys((action) => {
  switch (action.type) {
    case 'build': {
      const item = buildItems(state, focus.mode)[action.index];
      return item && pickBuilding(item.id as StructureKind);
    }
    case 'rotate': return rotate(action.way);
    case 'zoom': return renderer.zoomBy(action.by === 1 ? 1.25 : 0.8);
    case 'claim': return toggleClaiming();
    case 'cargo': return toggleCargo();
    case 'research': return toggleResearch();
    case 'lens': return pickLens(action.id);
    case 'cancel': return goBack();
  }
}, (dx, dy) => renderer.panBy(dx, dy));

function onGrab(hex: Axial): boolean {
  const mode = startRoute(state, focus.mode, hex);
  if (!mode) return false;
  const wasOn = focus.mode !== null;
  route = { mode, wasOn };
  focus = { ...NO_FOCUS, hex: wasOn ? focus.hex : hex, mode };
  refresh();
  return true;
}

function onDrag(hex: Axial, at: { x: number; y: number }) {
  const isSame = hover !== null && equals(hex, hover.hex);
  hover = { hex, at };
  if (!route) return isSame ? hud.setTooltip(tooltip, at) : showHover();
  if (isSame) return hud.setTooltip(tooltip, at);
  route = { ...dragRoute(state, route.mode, hex, planning), wasOn: route.wasOn };
  focus = { ...focus, mode: route.mode };
  refresh();
}

/** Lets go of a corridor. At a building it is ordered. On a free hex it stays drawn, to go on from there. */
function onDrop(isDone: boolean) {
  if (!route) return;
  const { mode, problem, wasOn } = route;
  route = null;
  const { end, ...open } = mode;
  const order = isDone && end ? routeOrder(state, mode, planning) : undefined;
  if (order && run(order)) focus = NO_FOCUS;
  else {
    if (isDone && problem) hud.notify(problem);
    focus = open.hexes?.length || wasOn ? { ...focus, mode: open } : NO_FOCUS;
  }
  refresh();
}

const isFollowing = (mode: Mode | null) => mode?.type === 'place' && mode.follows === true;

function onHover(hex: Axial | null, at: { x: number; y: number }) {
  const isSame = hex && hover && equals(hex, hover.hex);
  hover = hex && { hex, at };
  if (!isSame) justPlaced = null;
  const { mode } = focus;
  if (hex && !isSame && mode?.type === 'place' && mode.follows) {
    focus = { ...focus, mode: moveGhost(state, mode, hex, planning) };
    refresh();
  } else if (hex && isSame) hud.setTooltip(tooltip, at);
  else showHover();
}

/** The tooltip and the outline of the hex under the mouse. */
function showHover() {
  // Where a drag would draw a corridor instead of moving the map.
  const cursor = route || (hover && startRoute(state, focus.mode, hover.hex)) ? 'crosshair' : '';
  if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  if (!hover) {
    tooltip = null;
    renderer.setHover(null);
    return hud.setTooltip(null);
  }
  const { hex, at } = hover;
  const isPlaced = justPlaced !== null && equals(justPlaced, hex);
  const info = route ? describeRoute(state, route, hex, planning)
    : describeHover(state, isPlaced ? null : focus.mode, hex, planning);
  // The panel of this hex says it already.
  const isOpen = !focus.mode && focus.hex !== null && equals(focus.hex, hex);
  tooltip = isOpen ? null : info.tooltip;
  renderer.setHover(info.tooltip || focus.mode ? { hex, refused: info.refused } : null);
  hud.setTooltip(tooltip, at);
}

function restart() {
  seed = NEW_SEED;
  state = createInitialState(seed);
  focus = NO_FOCUS;
  renderer.recenter();
  hud.notify(openingHint(state) ?? 'New game');
}

function run(command: Command): boolean {
  const result = applyCommand(state, asPlanned(command, planning));
  if (result.ok) state = result.state;
  else hud.notify(result.reason);
  return result.ok;
}

/** Leaves what is being placed or drawn. With nothing to leave, it sends the robot there (D65). */
function onRightClick(hex: Axial) {
  if (focus.mode || route) return goBack();
  const isBusy = isAtWork(state, state.bots[0]!) && state.bots[0]!.job!.type !== 'walk';
  if (run({ type: 'walk', hex }) && isBusy) hud.notify('The robot finishes its work here first, then walks there');
  refresh();
}

function onTap(hex: Axial) {
  if (focus.mode?.type === 'sides') focus = { ...NO_FOCUS, hex };
  else if (focus.mode) {
    const tap = tapMode(state, focus.mode, hex, planning);
    // A ghost takes the focus along. A corridor is drawn over several taps.
    if (tap.type === 'mode') focus = { ...focus, hex: tap.mode.type === 'link' || isFollowing(tap.mode) ? focus.hex : hex, mode: tap.mode };
    else if (tap.type === 'refused') hud.notify(tap.reason);
    else {
      const done = tap.type === 'none' || run(tap.command);
      // Claiming goes on until it is switched off. After a refusal every mode stays on.
      if (done && isFollowing(focus.mode)) justPlaced = hex;
      else if (done && focus.mode.type !== 'claim') focus = { ...focus, mode: null };
    }
  } else {
    focus = { ...NO_FOCUS, hex };
  }
  refresh();
  if (!isFollowing(focus.mode)) showFocus();
}

/** Moves the map so that the panel does not cover the hex. A ghost shows with its neighbours. */
function showFocus() {
  const { mode } = focus;
  const hex = mode?.type === 'link' ? (mode.hexes?.at(-1) ?? focus.hex) : focus.hex;
  const around = mode?.type === 'place' || mode?.type === 'piece' || mode?.type === 'link' ? 1 : 0;
  if (panel.view && hex) renderer.bringIntoView(hex, hud.freeArea(), around);
}

/** Whether the building a mode started from is still there. */
function isAlive(mode: Mode): boolean {
  if (mode.type === 'stamp' || mode.type === 'claim' || mode.type === 'place' || mode.type === 'piece') return true;
  if (mode.type === 'link' && state.pieces.some((p) => p.id === mode.from)) return true;
  return siteById(state, mode.type === 'link' ? mode.from : mode.structure, openJobs(state)) !== undefined;
}

/** Shows the current state. The renderer and the HUD skip whatever has not changed. */
function refresh() {
  if (focus.mode && !isAlive(focus.mode)) focus = NO_FOCUS;
  if (focus.mode?.type !== 'link') route = null;
  panel = describePanel(state, focus, planning);
  hud.setLenses(LENSES.map(({ id, label, key }) => ({ id, label, key: key ?? '', active: id === lens })));
  hud.setLegend(describeLens(state, lens));
  renderer.setLens(lens, driftOf(seed));
  const shown = shownState(state, focus, planning);
  // Ghosts of buildings and pieces have a layer of their own, so moving one never redraws the map.
  const isGhost = focus.mode?.type === 'place' || focus.mode?.type === 'piece' || focus.mode?.type === 'link' || focus.mode?.type === 'turn';
  // A line can turn the piece that it goes on from, and that one lies on the map.
  renderer.setState(!isGhost ? shown : focus.mode?.type === 'link' ? { ...state, pieces: shown.pieces } : state);
  renderer.setGhost(isGhost && shown !== state && !(justPlaced && focus.mode?.type === 'place' && equals(focus.mode.hex, justPlaced)) ? shown : null, state.nextId,
    focus.mode?.type === 'turn' ? focus.mode.structure : undefined);
  const claiming = focus.mode?.type === 'claim';
  renderer.setSelection({
    hex: panel.view ? focus.hex : null,
    // While claiming, the prices on the map show where a tap works.
    targets: focus.mode && !claiming && !route ? modeTargets(state, focus.mode, planning) : [],
    claiming,
    rings: seeksPower(state, focus.mode),
  });
  hud.setClaiming(claiming);
  hud.setStock(stockItems(state));
  hud.setCargo(cargoCount(state));
  hud.setJobCount(openJobs(state).length);
  hud.setPanel(panel.view);
  hud.setBuildBar(buildItems(state, focus.mode));
  showHover();
}
refresh();

startLoop(FIXED_STEP_MS, (steps) => {
  const before = state;
  const start = performance.now();
  for (let i = 0; i < steps; i++) state = tick(state, FIXED_STEP_MS, seed);
  const ticked = performance.now();
  addTime?.('sim', ticked - start);
  const note = discoveryNote(before, state);
  if (note) hud.notify(note);
  refresh();
  addTime?.('panel', performance.now() - ticked);
});

const autoSave = createAutoSave(
  store, `${Date.now()}-${Math.random()}`, () => serialize(state, seed), hud.notify,
);
startAutoSave(autoSave, hud.notify);
const greeting = restored.problem ?? openingHint(state);
if (greeting) hud.notify(greeting);

// Capacitor ships its own copy of the files, so a service worker there could only serve stale ones.
const { Capacitor } = globalThis as { Capacitor?: { isNativePlatform?(): boolean } };
if (!Capacitor?.isNativePlatform?.()) registerSW({ immediate: true });
