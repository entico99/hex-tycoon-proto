import '@hex/ui/hud.css';
import './style.css';
import { createRenderer } from '@hex/render';
import {
  applyCommand, createInitialState, deserialize, FIXED_STEP_MS, SaveError, serialize, siteById,
  driftOf, openJobs, tick, type Axial, type Command,
} from '@hex/sim';
import { createHud } from '@hex/ui';
import { registerSW } from 'virtual:pwa-register';
import { createAutoSave, restore, SAVE_KEY, startAutoSave, type Store } from './autosave.ts';
import { startLoop } from './loop.ts';
import {
  asPlanned, describePanel, discoveryNote, LENSES, modeTargets, NO_FOCUS, openingHint, seeksPower, shownState, stockItems, tapMode, type Focus, type Mode, type Panel,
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
/** Index in LENSES. */
let lens = 0;

const renderer = createRenderer(canvas, onTap);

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
      ({ state, seed } = deserialize(json));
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
  onToggleClaiming() {
    focus = focus.mode?.type === 'claim' ? NO_FOCUS : { ...NO_FOCUS, mode: { type: 'claim' } };
    refresh();
  },
  onNextLens() {
    lens = (lens + 1) % LENSES.length;
    hud.notify(LENSES[lens]!.hint);
    refresh();
  },
  onAction(id) {
    const intent = panel.intents.get(id);
    if (!intent) return;
    const isEntering = intent.type === 'mode' && !focus.mode;
    if (intent.type === 'mode') focus = { ...focus, mode: intent.mode };
    else if (intent.type === 'ask-restart') focus = { ...focus, restart: true };
    else if (intent.type === 'restart') restart();
    else if (run(intent) && (intent.type === 'place' || intent.type === 'line' || intent.type === 'lay')) focus = { ...focus, mode: null };
    refresh();
    if (isEntering) showFocus();
  },
  onClosePanel() {
    // Leaving a mode goes back to the hex it started from.
    focus = focus.mode ? { ...focus, mode: null } : focus.restart ? { ...NO_FOCUS, jobs: true } : NO_FOCUS;
    refresh();
  },
});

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

function onTap(hex: Axial) {
  if (focus.mode?.type === 'sides') focus = { ...NO_FOCUS, hex };
  else if (focus.mode) {
    const tap = tapMode(state, focus.mode, hex, planning);
    // A ghost takes the focus along. A corridor is drawn over several taps.
    if (tap.type === 'mode') focus = { ...focus, hex: tap.mode.type === 'link' ? focus.hex : hex, mode: tap.mode };
    else if (tap.type === 'refused') hud.notify(tap.reason);
    else {
      const done = tap.type === 'none' || run(tap.command);
      // Claiming goes on until it is switched off. After a refusal every mode stays on.
      if (done && focus.mode.type !== 'claim') focus = { ...focus, mode: null };
    }
  } else {
    focus = { ...NO_FOCUS, hex };
  }
  refresh();
  showFocus();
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
  panel = describePanel(state, focus, planning);
  const { channel, label } = LENSES[lens]!;
  hud.setLens(label, channel !== null);
  renderer.setLens(channel, driftOf(seed));
  renderer.setState(shownState(state, focus, planning));
  const claiming = focus.mode?.type === 'claim';
  renderer.setSelection({
    hex: panel.view ? focus.hex : null,
    // While claiming, the prices on the map show where a tap works.
    targets: focus.mode && !claiming ? modeTargets(state, focus.mode, planning) : [],
    claiming,
    rings: seeksPower(state, focus.mode),
  });
  hud.setClaiming(claiming);
  hud.setStock(stockItems(state));
  hud.setJobCount(openJobs(state).length);
  hud.setPanel(panel.view);
}
refresh();

startLoop(FIXED_STEP_MS, (steps) => {
  const before = state;
  for (let i = 0; i < steps; i++) state = tick(state, FIXED_STEP_MS, seed);
  const note = discoveryNote(before, state);
  if (note) hud.notify(note);
  refresh();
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
