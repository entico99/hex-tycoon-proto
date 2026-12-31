export interface HudActions {
  onSave(): void;
  onLoad(): void;
  onToggleCoords(visible: boolean): void;
  onZoom(factor: number): void;
  onRecenter(): void;
  /** While planning, new jobs wait until the player starts them. */
  onTogglePlanning(on: boolean): void;
  onShowJobs(): void;
  /** The robot and what it holds. */
  onShowCargo(): void;
  /** What can be researched. */
  onShowResearch(): void;
  /** While claiming, a tap on the map claims land. */
  onToggleClaiming(): void;
  onPickLens(id: string): void;
  /** A button in the panel was pressed. */
  onAction(id: string): void;
  onClosePanel(): void;
  /** A building in the build bar was picked. */
  onPickBuilding(id: string): void;
}

export interface PanelAction {
  /** Unique within the panel, and stable while the button means the same thing. */
  readonly id: string;
  readonly label: string;
  /** Second line: the price, or why it is not possible now. */
  readonly detail?: string;
  readonly enabled: boolean;
  /** Address of a picture. The label says the same. */
  readonly icon?: string;
}

/** One hex-shaped slot. */
export interface PanelCell {
  readonly label: string;
  readonly value: string;
  /** 0 to 1. */
  readonly fill: number;
  /** A third line, for a part that is spoken for. */
  readonly note?: string;
  /** Address of a picture. The label says the same. */
  readonly icon?: string;
}

export interface PanelView {
  readonly title: string;
  /** Address of a picture beside the title. */
  readonly icon?: string;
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

/** One kind of building in the bar below the map. */
export interface BuildItem {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  /** The price, or why it cannot be built yet. */
  readonly detail: string;
  readonly enabled: boolean;
  /** It is being placed right now. */
  readonly active: boolean;
  /** Address of a picture. The label says the same. */
  readonly icon: string;
}

export interface LensItem {
  readonly id: string;
  readonly label: string;
  /** The key that picks it, or an empty text. */
  readonly key: string;
  readonly active: boolean;
}

/** Totals of the lens that is on, below the bar at the top. */
export interface LegendView {
  readonly title: string;
  readonly lines: readonly string[];
}

export interface TooltipView {
  readonly title: string;
  readonly lines: readonly string[];
}

export interface Hud {
  setBuildBar(items: readonly BuildItem[]): void;
  /** Text beside the mouse, at this point of the map. Null hides it. */
  setTooltip(view: TooltipView | null, at?: { readonly x: number; readonly y: number }): void;
  setStock(items: readonly StockItem[]): void;
  setJobCount(count: number): void;
  /** Slots of the robot in use, such as "2/4". */
  setCargo(count: string): void;
  setPlanning(on: boolean): void;
  setClaiming(on: boolean): void;
  setLenses(items: readonly LensItem[]): void;
  setLegend(view: LegendView | null): void;
  /** Null hides the panel. Safe to call often: only text that changed is touched. */
  setPanel(view: PanelView | null): void;
  /** The part of the screen, from its top left corner, that the panel leaves free. */
  freeArea(): { readonly width: number; readonly height: number };
  /** Short message, announced to screen readers. */
  notify(message: string): void;
}

const ZOOM_STEP = 1.25;
const MESSAGE_MS = 3000;
/** How long the mouse rests before a tooltip shows. While one shows, the next comes at once. */
const TOOLTIP_MS = 200;
const TOOLTIP_GAP = 18;

const element = (tag: string, className: string, ...children: Node[]): HTMLElement => {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
};

const setText = (el: Element, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};

/** A picture that says nothing that the text beside it does not. */
const picture = (): HTMLImageElement => {
  const el = document.createElement('img');
  el.className = 'hud-icon';
  el.alt = '';
  el.draggable = false;
  el.hidden = true;
  return el;
};

const setPicture = (el: Element, src = '') => {
  const image = el as HTMLImageElement;
  if (image.getAttribute('src') === src || (!src && image.hidden)) return;
  image.hidden = !src;
  if (src) image.src = src;
  else image.removeAttribute('src');
};

/** Reuses child elements by position, so that updates never disturb the rest of the page. */
function setLines(parent: Element, tag: string, texts: readonly string[]) {
  while (parent.children.length > texts.length) parent.lastElementChild!.remove();
  texts.forEach((text, i) =>
    setText(parent.children[i] ?? parent.appendChild(document.createElement(tag)), text),
  );
}

/** HUD shell for mouse and keyboard. It knows nothing about the sim or the renderer. */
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
  const cargo = button('Cargo', () => actions.onShowCargo());
  cargo.title = 'What the robot holds. Key: I';
  const research = button('Research', () => actions.onShowResearch());
  research.title = 'What the bank can unlock. Key: T';
  const claiming = button('Claim', () => actions.onToggleClaiming());
  claiming.setAttribute('aria-pressed', 'false');
  const planning = button('Plan', () =>
    actions.onTogglePlanning(planning.getAttribute('aria-pressed') !== 'true'),
  );
  planning.setAttribute('aria-pressed', 'false');

  const lenses = element('div', 'hud-lenses');
  const lensButtons = new Map<string, HTMLButtonElement>();
  const legendTitle = element('strong', '');
  const legendLines = element('div', 'hud-lines');
  const legend = element('div', 'hud-legend', legendTitle, legendLines);
  legend.hidden = true;

  const title = element('h2', 'hud-title');
  const titleIcon = picture();
  const cells = element('div', 'hud-cells');
  const lines = element('div', 'hud-lines');
  const buttons = element('div', 'hud-actions');
  const panel = element(
    'section',
    'hud-panel',
    element('div', 'hud-panel-head', titleIcon, title, button('×', () => actions.onClosePanel(), 'Close')),
    cells,
    lines,
    buttons,
  );
  panel.hidden = true;
  const byId = new Map<string, HTMLButtonElement>();

  const builds = element('div', 'hud-builds');
  const buildButtons = new Map<string, HTMLButtonElement>();

  const tipTitle = element('strong', '');
  const tipLines = element('div', 'hud-lines');
  const tooltip = element('div', 'hud-tooltip', tipTitle, tipLines);
  // The panel tells the same, and more, to everyone who does not use a mouse.
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.hidden = true;
  let tipTimer: ReturnType<typeof setTimeout> | undefined;
  let tipView: TooltipView | null = null;
  let tipAt = { x: 0, y: 0 };
  /** Sizes come from observers, so that moving the mouse never makes the browser lay out the page. */
  let tipSize = { width: 0, height: 0 };
  let rootSize = { width: 0, height: 0 };
  /** Beside the mouse, on the side where there is room. */
  function placeTooltip() {
    const { width: w, height: h } = tipSize;
    const x = tipAt.x + TOOLTIP_GAP + w > rootSize.width ? tipAt.x - TOOLTIP_GAP - w : tipAt.x + TOOLTIP_GAP;
    const y = tipAt.y + TOOLTIP_GAP + h > rootSize.height ? tipAt.y - TOOLTIP_GAP - h : tipAt.y + TOOLTIP_GAP;
    tooltip.style.transform = `translate(${Math.max(0, x)}px, ${Math.max(0, y)}px)`;
  }
  const sizes = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize: [box] } of entries) {
      const size = { width: box!.inlineSize, height: box!.blockSize };
      if (target === tooltip) tipSize = size;
      else rootSize = size;
    }
    placeTooltip();
  });
  sizes.observe(tooltip);
  sizes.observe(root);

  root.classList.add('hud');
  root.append(
    element('div', 'hud-head', element('div', 'hud-bar hud-top', stock, jobs, cargo, research, planning, claiming, lenses, message), legend),
    element(
      'div',
      'hud-bottom',
      panel,
      builds,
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
    tooltip,
  );

  /** The label and value of a slot are text, so its fill says nothing that cannot be read. */
  function setCells(list: readonly PanelCell[]) {
    while (cells.children.length > list.length) cells.lastElementChild!.remove();
    cells.classList.toggle('hud-cells-large', list.length <= 4);
    list.forEach(({ label, value, fill, note = '', icon }, i) => {
      const el = (cells.children[i] ??
        cells.appendChild(element('div', 'hud-cell', picture(), element('span', 'hud-cell-label'), element('span', ''), element('span', 'hud-cell-note')))) as HTMLElement;
      setPicture(el.children[0]!, icon);
      setText(el.children[1]!, label);
      setText(el.children[2]!, value);
      setText(el.children[3]!, note);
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
    list.forEach(({ id, label, detail = '', enabled, icon }, i) => {
      let el = byId.get(id);
      if (!el) {
        el = button('', () => {
          if (el!.getAttribute('aria-disabled') !== 'true') actions.onAction(id);
        });
        el.append(picture(), element('span', 'hud-label'), element('span', 'hud-detail'));
        byId.set(id, el);
      }
      if (buttons.children[i] !== el) buttons.insertBefore(el, buttons.children[i] ?? null);
      setPicture(el.children[0]!, icon);
      el.classList.toggle('hud-card', icon !== undefined);
      setText(el.children[1]!, label);
      setText(el.children[2]!, detail);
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
    setBuildBar(items) {
      for (const { id, key, label, detail, enabled, active, icon } of items) {
        let el = buildButtons.get(id);
        if (!el) {
          el = button('', () => actions.onPickBuilding(id));
          el.append(element('kbd', ''), picture(), element('span', 'hud-label'), element('span', 'hud-detail'));
          buildButtons.set(id, el);
          builds.append(el);
        }
        setText(el.children[0]!, key);
        setPicture(el.children[1]!, icon);
        setText(el.children[2]!, label);
        setText(el.children[3]!, detail);
        // The bar cuts long texts off.
        if (el.title !== `${label}: ${detail}`) el.title = `${label}: ${detail}`;
        if (el.getAttribute('aria-disabled') !== String(!enabled)) el.setAttribute('aria-disabled', String(!enabled));
        if (el.getAttribute('aria-pressed') !== String(active)) el.setAttribute('aria-pressed', String(active));
      }
    },
    setTooltip(view, at) {
      if (!view) {
        if (!tipView) return;
        tipView = null;
        clearTimeout(tipTimer);
        tipTimer = undefined;
        tooltip.hidden = true;
        return;
      }
      if (view !== tipView) {
        tipView = view;
        setText(tipTitle, view.title);
        setLines(tipLines, 'p', view.lines);
      }
      if (at) {
        tipAt = at;
        placeTooltip();
      }
      if (!tooltip.hidden) return;
      tipTimer ??= setTimeout(() => {
        tooltip.hidden = false;
      }, TOOLTIP_MS);
    },
    setJobCount: (count) => setText(jobs, count > 0 ? `Jobs ${count}` : 'Jobs'),
    setCargo: (count) => setText(cargo, `Cargo ${count}`),
    setPlanning: (on) => planning.setAttribute('aria-pressed', String(on)),
    setClaiming: (on) => claiming.setAttribute('aria-pressed', String(on)),
    setLenses(items) {
      for (const { id, label, key, active } of items) {
        let el = lensButtons.get(id);
        if (!el) {
          el = button(label, () => actions.onPickLens(id));
          if (key) el.append(element('kbd', '', document.createTextNode(key)));
          lensButtons.set(id, el);
          lenses.append(el);
        }
        if (el.getAttribute('aria-pressed') !== String(active)) el.setAttribute('aria-pressed', String(active));
      }
    },
    setLegend(view) {
      legend.hidden = view === null;
      if (!view) return;
      setText(legendTitle, view.title);
      setLines(legendLines, 'p', view.lines);
    },
    setPanel(view) {
      panel.hidden = view === null;
      if (!view) return;
      if (title.textContent !== view.title) panel.scrollTop = 0;
      panel.classList.toggle('hud-buttons-first', view.buttonsFirst === true);
      setText(title, view.title);
      setPicture(titleIcon, view.icon);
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
