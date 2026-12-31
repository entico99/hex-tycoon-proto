/** What a key asks for. Digits, WASD and the lenses go by their place on the keyboard, letters with a meaning by their letter. */
export type KeyAction =
  | { readonly type: 'build'; readonly index: number }
  | { readonly type: 'rotate'; readonly way: 1 | -1 }
  | { readonly type: 'pan'; readonly x: number; readonly y: number }
  | { readonly type: 'zoom'; readonly by: 1 | -1 }
  | { readonly type: 'lens'; readonly id: 'power' | 'throughput' | 'blockers' }
  | { readonly type: 'claim' | 'cargo' | 'research' | 'cancel' };

type KeyPress = Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;

const BUILD_CODES = [
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal',
  'BracketLeft', 'BracketRight', 'Backslash',
];

const PAN_CODES: Readonly<Record<string, readonly [number, number]>> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyA: [1, 0], ArrowLeft: [1, 0],
  KeyS: [0, -1], ArrowDown: [0, -1], KeyD: [-1, 0], ArrowRight: [-1, 0],
};

const LENS_CODES = { KeyZ: 'power', KeyX: 'throughput', KeyV: 'blockers' } as const;

export function keyAction({ code, key, shiftKey, ctrlKey, metaKey, altKey }: KeyPress): KeyAction | undefined {
  // Those belong to the browser and the system.
  if (ctrlKey || metaKey || altKey) return undefined;
  if (key === 'Escape') return { type: 'cancel' };
  const index = BUILD_CODES.indexOf(code);
  if (index >= 0) return { type: 'build', index };
  const pan = PAN_CODES[code];
  if (pan) return { type: 'pan', x: pan[0], y: pan[1] };
  if (code === 'KeyQ') return { type: 'zoom', by: -1 };
  if (code === 'KeyE') return { type: 'zoom', by: 1 };
  if (code in LENS_CODES) return { type: 'lens', id: LENS_CODES[code as keyof typeof LENS_CODES] };
  switch (key.toLowerCase()) {
    case 'r': return { type: 'rotate', way: shiftKey ? -1 : 1 };
    case 'i': return { type: 'cargo' };
    case 't': return { type: 'research' };
    case 'c': return { type: 'claim' };
    default: return undefined;
  }
}

const PAN_PER_SECOND = 900;

/** Listens to the whole page. Panning goes on while its keys are held. */
export function attachKeys(onAction: (action: Exclude<KeyAction, { type: 'pan' }>) => void, onPan: (dx: number, dy: number) => void) {
  const held = new Map<string, readonly [number, number]>();
  let last = 0;
  const step = (now: number) => {
    if (held.size === 0) return;
    const [x, y] = [...held.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
    const far = (PAN_PER_SECOND * Math.min(now - last, 50)) / 1000;
    last = now;
    if (x !== 0 || y !== 0) onPan(x * far, y * far);
    requestAnimationFrame(step);
  };
  addEventListener('keydown', (e) => {
    const action = keyAction(e);
    if (!action) return;
    if (action.type === 'pan') {
      e.preventDefault();
      if (held.size === 0) {
        last = performance.now();
        requestAnimationFrame(step);
      }
      held.set(e.code, [action.x, action.y]);
    } else if (!e.repeat || action.type === 'zoom') onAction(action);
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => held.clear());
}
