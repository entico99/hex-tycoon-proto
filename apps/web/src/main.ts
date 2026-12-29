import '@hex/ui/hud.css';
import './style.css';
import { createRenderer } from '@hex/render';
import {
  applyCommand, createInitialState, deserialize, FIXED_STEP_MS, SaveError, serialize, buildingAt,
  structureById, tick, type Axial, type Command,
} from '@hex/sim';
import { createHud } from '@hex/ui';
import { registerSW } from 'virtual:pwa-register';
import { startLoop } from './loop.ts';
import { describePanel, linkTargets, NO_FOCUS, stockItems, type Focus, type Panel } from './panel.ts';

const SAVE_KEY = 'hex-tycoon.save';

const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
const hudRoot = document.querySelector<HTMLElement>('#hud')!;

let seed = 1; // fixed for now; choosing a region is in the Parking Lot
let state = createInitialState(seed);
let focus: Focus = NO_FOCUS;
let panel: Panel;

const renderer = createRenderer(canvas, onTap);

const hud = createHud(hudRoot, {
  onSave() {
    try {
      localStorage.setItem(SAVE_KEY, serialize(state, seed));
      hud.notify('Saved');
    } catch {
      hud.notify('Could not save: browser storage is unavailable');
    }
  },
  onLoad() {
    try {
      const json = localStorage.getItem(SAVE_KEY);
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
  onAction(id) {
    const intent = panel.intents.get(id);
    if (!intent) return;
    if (intent.type === 'start-link') focus = { ...focus, linkFrom: intent.from };
    else run(intent);
    refresh();
  },
  onClosePanel() {
    // Closing the corridor prompt goes back to the structure it started from.
    focus = focus.linkFrom === null ? NO_FOCUS : { ...focus, linkFrom: null };
    refresh();
  },
});

function run(command: Command) {
  const result = applyCommand(state, command);
  if (result.ok) state = result.state;
  else hud.notify(result.reason);
}

function onTap(hex: Axial) {
  const target = buildingAt(state, hex);
  if (focus.linkFrom !== null && target) {
    run({ type: 'link', from: focus.linkFrom, to: target.id });
    focus = { ...focus, linkFrom: null };
  } else {
    focus = { hex, linkFrom: null };
  }
  refresh();
  if (panel.view && focus.hex) renderer.bringIntoView(focus.hex, hud.freeArea());
}

/** Shows the current state. The renderer and the HUD skip whatever has not changed. */
function refresh() {
  if (focus.linkFrom !== null && !structureById(state, focus.linkFrom)) focus = NO_FOCUS;
  panel = describePanel(state, focus);
  renderer.setState(state);
  renderer.setSelection({
    hex: panel.view ? focus.hex : null,
    targets: focus.linkFrom === null ? [] : linkTargets(state, focus.linkFrom),
  });
  hud.setStock(stockItems(state));
  hud.setPanel(panel.view);
}
refresh();

startLoop(FIXED_STEP_MS, (steps) => {
  for (let i = 0; i < steps; i++) state = tick(state, FIXED_STEP_MS, seed);
  refresh();
});

// Capacitor ships its own copy of the files, so a service worker there could only serve stale ones.
const { Capacitor } = globalThis as { Capacitor?: { isNativePlatform?(): boolean } };
if (!Capacitor?.isNativePlatform?.()) registerSW({ immediate: true });
