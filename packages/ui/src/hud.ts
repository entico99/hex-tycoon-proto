export interface HudActions {
  onSave(): void;
  onLoad(): void;
  onToggleCoords(visible: boolean): void;
  onZoom(factor: number): void;
  onRecenter(): void;
  /** While planning, new jobs wait until the player starts them. */
  onTogglePlanning(on: boolean): void;
  onShowJobs(): void;
  /** While claiming, a tap on the map claims land. */
  onToggleClaiming(): void;
  /** Shows the next channel. */
  onNextLens(): void;
  /** A button in the panel was pressed. */
  onAction(id: string): void;
  onClosePanel(): void;
}

export interface PanelAction {
  /** Unique within the panel, and stable while the button means the same thing. */
  readonly id: string;
  readonly label: string;
  /** Second line: the price, or why it is not possible now. */
  readonly detail?: string;
  readonly enabled: boolean;
}

/** One hex-shaped slot. */
export interface PanelCell {
  readonly label: string;
  readonly value: string;
  /** 0 to 1. */
  readonly fill: number;
}

export interface PanelView {
  readonly title: string;
  readonly cells: readonly PanelCell[];
  readonly lines: readonly string[];
  readonly actions: readonly PanelAction[];
  /** Buttons above the text, for screens where they are pressed again and again. */
  readonly buttonsFirst?: boolean;
}

export interface StockItem {
  readonly label: string;
  readonly value: string;
  /** Something is wrong here. The text says so too. */
  readonly warns?: boolean;
  /** Gets a line of its own on a phone, so that a longer text moves nothing. */
  readonly wide?: boolean;
}

export interface Hud {
  setStock(items: readonly StockItem[]): void;
  setJobCount(count: number): void;
  setPlanning(on: boolean): void;
  setClaiming(on: boolean): void;
  /** Names the channel that is pointed out. `isOn` is false for the normal map. */
  setLens(label: string, isOn: boolean): void;
  /** Null hides the panel. Safe to call often: only text that changed is touched. */
  setPanel(view: PanelView | null): void;
  /** The part of the screen, from its top left corner, that the panel leaves free. */
  freeArea(): { readonly width: number; readonly height: number };
  /** Short message, announced to screen readers. */
  notify(message: string): void;
}

const ZOOM_STEP = 1.25;
const MESSAGE_MS = 3000;

const element = (tag: string, className: string, ...children: Node[]): HTMLElement => {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
};

const setText = (el: Element, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};

/** Reuses child elements by position, so that updates never disturb the rest of the page. */
function setLines(parent: Element, tag: string, texts: readonly string[]) {
  while (parent.children.length > texts.length) parent.lastElementChild!.remove();
  texts.forEach((text, i) =>
    setText(parent.children[i] ?? parent.appendChild(document.createElement(tag)), text),
  );
}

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

  const stock = element('div', 'hud-stock');
  const message = element('div', 'hud-message');
  message.setAttribute('role', 'status');

  const coords = button('Coords', (el) => {
    const visible = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', String(visible));
    actions.onToggleCoords(visible);
  });
  coords.setAttribute('aria-pressed', 'false');

  const jobs = button('Jobs', () => actions.onShowJobs());
  const claiming = button('Claim', () => actions.onToggleClaiming());
  claiming.setAttribute('aria-pressed', 'false');
  const planning = button('Plan', () =>
    actions.onTogglePlanning(planning.getAttribute('aria-pressed') !== 'true'),
  );
  planning.setAttribute('aria-pressed', 'false');

  const lens = button('Lens', () => actions.onNextLens());
  lens.classList.add('hud-lens');

  const title = element('h2', 'hud-title');
  const cells = element('div', 'hud-cells');
  const lines = element('div', 'hud-lines');
  const buttons = element('div', 'hud-actions');
  const panel = element(
    'section',
    'hud-panel',
    element('div', 'hud-panel-head', title, button('×', () => actions.onClosePanel(), 'Close')),
    cells,
    lines,
    buttons,
  );
  panel.hidden = true;
  const byId = new Map<string, HTMLButtonElement>();

  root.classList.add('hud');
  root.append(
    element('div', 'hud-bar hud-top', stock, jobs, planning, claiming, lens, message),
    element(
      'div',
      'hud-bottom',
      panel,
      element(
        'div',
        'hud-bar hud-tools',
        button('Save', () => actions.onSave()),
        button('Load', () => actions.onLoad()),
        coords,
        button('−', () => actions.onZoom(1 / ZOOM_STEP), 'Zoom out'),
        button('+', () => actions.onZoom(ZOOM_STEP), 'Zoom in'),
        button('Center', () => actions.onRecenter()),
      ),
    ),
  );

  /** The label and value of a slot are text, so its fill says nothing that cannot be read. */
  function setCells(list: readonly PanelCell[]) {
    while (cells.children.length > list.length) cells.lastElementChild!.remove();
    list.forEach(({ label, value, fill }, i) => {
      const el = (cells.children[i] ??
        cells.appendChild(element('div', 'hud-cell', element('span', ''), element('span', '')))) as HTMLElement;
      setText(el.children[0]!, label);
      setText(el.children[1]!, value);
      const level = `${Math.round(fill * 100)}%`;
      if (el.style.getPropertyValue('--fill') !== level) el.style.setProperty('--fill', level);
    });
  }

  /** One button per action id. A button is never reused for another action while pressed. */
  function setActions(list: readonly PanelAction[]) {
    for (const [id, el] of byId) {
      if (list.some((a) => a.id === id)) continue;
      el.remove();
      byId.delete(id);
    }
    list.forEach(({ id, label, detail = '', enabled }, i) => {
      let el = byId.get(id);
      if (!el) {
        el = button('', () => {
          if (el!.getAttribute('aria-disabled') !== 'true') actions.onAction(id);
        });
        el.append(element('span', 'hud-label'), element('span', 'hud-detail'));
        byId.set(id, el);
      }
      if (buttons.children[i] !== el) buttons.insertBefore(el, buttons.children[i] ?? null);
      setText(el.children[0]!, label);
      setText(el.children[1]!, detail);
      // Not `disabled`: the button stays focusable, so its reason can still be read out.
      if (el.getAttribute('aria-disabled') !== String(!enabled)) {
        el.setAttribute('aria-disabled', String(!enabled));
      }
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    setStock(items) {
      setLines(stock, 'span', items.map((i) => `${i.label} ${i.value}`));
      items.forEach(({ warns = false, wide = false }, i) => {
        stock.children[i]!.classList.toggle('hud-warning', warns);
        stock.children[i]!.classList.toggle('hud-wide', wide);
      });
    },
    setJobCount: (count) => setText(jobs, count > 0 ? `Jobs ${count}` : 'Jobs'),
    setPlanning: (on) => planning.setAttribute('aria-pressed', String(on)),
    setClaiming: (on) => claiming.setAttribute('aria-pressed', String(on)),
    setLens(label, isOn) {
      setText(lens, `Lens: ${label}`);
      lens.setAttribute('aria-pressed', String(isOn));
    },
    setPanel(view) {
      panel.hidden = view === null;
      if (!view) return;
      if (title.textContent !== view.title) panel.scrollTop = 0;
      panel.classList.toggle('hud-buttons-first', view.buttonsFirst === true);
      setText(title, view.title);
      setCells(view.cells);
      setLines(lines, 'p', view.lines);
      setActions(view.actions);
    },
    freeArea() {
      const full = { width: root.clientWidth, height: root.clientHeight };
      if (panel.hidden) return full;
      const box = panel.getBoundingClientRect();
      const atSide = box.left > full.width / 2;
      return atSide ? { ...full, width: box.left } : { ...full, height: box.top };
    },
    notify: (text) => {
      message.textContent = text;
      clearTimeout(timer);
      timer = setTimeout(() => (message.textContent = ''), MESSAGE_MS);
    },
  };
}
