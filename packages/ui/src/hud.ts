export interface HudActions {
  onSave(): void;
  onLoad(): void;
  onToggleCoords(visible: boolean): void;
  onZoom(factor: number): void;
  onRecenter(): void;
}

export interface Hud {
  setTick(tick: number): void;
  /** Short message, announced to screen readers. */
  notify(message: string): void;
}

const ZOOM_STEP = 1.25;
const MESSAGE_MS = 3000;

/** Touch-first HUD shell. It knows nothing about the sim or the renderer. */
export function createHud(root: HTMLElement, actions: HudActions): Hud {
  const button = (label: string, onClick: (el: HTMLButtonElement) => void, name = label) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    if (name !== label) el.setAttribute('aria-label', name);
    el.addEventListener('click', () => onClick(el));
    return el;
  };
  const bar = (className: string, ...children: HTMLElement[]) => {
    const el = document.createElement('div');
    el.className = `hud-bar ${className}`;
    el.append(...children);
    return el;
  };

  const tickLabel = document.createElement('span');
  tickLabel.className = 'hud-tick';
  const message = document.createElement('div');
  message.className = 'hud-message';
  message.setAttribute('role', 'status');

  const coords = button('Coords', (el) => {
    const visible = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', String(visible));
    actions.onToggleCoords(visible);
  });
  coords.setAttribute('aria-pressed', 'true');

  root.classList.add('hud');
  root.append(
    bar('hud-top', tickLabel, message),
    bar(
      'hud-bottom',
      button('Save', () => actions.onSave()),
      button('Load', () => actions.onLoad()),
      coords,
      button('−', () => actions.onZoom(1 / ZOOM_STEP), 'Zoom out'),
      button('+', () => actions.onZoom(ZOOM_STEP), 'Zoom in'),
      button('Center', () => actions.onRecenter()),
    ),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    setTick: (tick) => {
      tickLabel.textContent = `Tick ${tick}`;
    },
    notify: (text) => {
      message.textContent = text;
      clearTimeout(timer);
      timer = setTimeout(() => (message.textContent = ''), MESSAGE_MS);
    },
  };
}
