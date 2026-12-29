import '@hex/ui/hud.css';
import './style.css';
import { createRenderer } from '@hex/render';
import { createInitialState, deserialize, FIXED_STEP_MS, SaveError, serialize, tick } from '@hex/sim';
import { createHud } from '@hex/ui';
import { registerSW } from 'virtual:pwa-register';
import { startLoop } from './loop.ts';

const SAVE_KEY = 'hex-tycoon.save';

const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
const hudRoot = document.querySelector<HTMLElement>('#hud')!;

let seed = 1; // fixed in Phase 0; world creation is a later phase
let state = createInitialState();

const renderer = createRenderer(canvas, { q: 0, r: 0 });
renderer.setMap(state.map);

const hud = createHud(hudRoot, {
  onSave() {
    try {
      localStorage.setItem(SAVE_KEY, serialize(state, seed));
      hud.notify(`Saved at tick ${state.tick}`);
    } catch {
      hud.notify('Could not save: browser storage is unavailable');
    }
  },
  onLoad() {
    try {
      const json = localStorage.getItem(SAVE_KEY);
      if (json === null) return hud.notify('No save yet');
      ({ state, seed } = deserialize(json));
      renderer.setMap(state.map);
      hud.setTick(state.tick);
      hud.notify(`Loaded tick ${state.tick}`);
    } catch (error) {
      hud.notify(error instanceof SaveError ? error.message : 'Could not load the save');
    }
  },
  onToggleCoords: (visible) => renderer.setDebugCoords(visible),
  onZoom: (factor) => renderer.zoomBy(factor),
  onRecenter: () => renderer.recenter(),
});
hud.setTick(state.tick);

startLoop(FIXED_STEP_MS, (steps) => {
  for (let i = 0; i < steps; i++) state = tick(state, FIXED_STEP_MS, seed);
  hud.setTick(state.tick);
});

// Capacitor ships its own copy of the files, so a service worker there could only serve stale ones.
const { Capacitor } = globalThis as { Capacitor?: { isNativePlatform?(): boolean } };
if (!Capacitor?.isNativePlatform?.()) registerSW({ immediate: true });
