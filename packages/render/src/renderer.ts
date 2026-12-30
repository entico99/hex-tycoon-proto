import {
  botStepTicks, canReadSignal, chunkHexes, CORE, CORRIDOR_TIERS, DIRECTIONS, distance, ecologyAt, equals,
  isClaimed, isSeen, isShort, lineProblem, linesOf, neighbors, powerReports, resourceDef, structureDef, survey,
  canRotate, fixedSides, hasPorts, jobSite, openJobs, siteById, totalOf,
  type Axial, type Bot, type ChannelId, type Corridor, type CorridorStatus, type Drift, type SimState, type Strain, type StructureKind,
  type Bend, type PortWay, type PowerNode, type Sides, type Structure, type StructureStatus,
  type TerrainId,
} from '@hex/sim';
import { HOME, pan, screenToWorld, zoomAt, type Camera, type Size } from './camera.ts';
import { badgeStyle, compactEu, updateFrontier, type BadgeStyle, type Frontier } from './frontier.ts';
import { attachCameraInput } from './input.ts';
import {
  BLOCKER_MARKS, ecologyPoints, ecologyTint, flowPrefix, powerRing, powerWires, isShown, shortShares, shownFlow, shownSpeed, showsFlow, type Lens,
} from './lens.ts';
import {
  BOT_BODY, BOT_FEET, EDGES, HEX_CORNERS, HEX_SIZE, hexToWorld, worldToHex, type Point,
} from './layout.ts';
import { createPortCache } from './ports.ts';

/** Colours are the hook for cosmetic themes later. Themes never touch the sim. */
export interface Theme {
  readonly background: string;
  readonly fog: string;
  /** Hexes seen but not readable yet. */
  readonly unreadable: string;
  readonly unreadableMark: string;
  /** The same, once scanning again would read them. */
  readonly readableMark: string;
  readonly terrain: Readonly<Record<TerrainId, string>>;
  readonly waves: string;
  readonly grid: string;
  readonly border: string;
  readonly label: string;
  readonly selection: string;
  readonly structure: string;
  readonly structureOutline: string;
  readonly corridor: Readonly<Record<CorridorStatus, string>>;
  /** Overhead wires and rings of a grid that makes power, of one that does not, and of one that makes too little. */
  readonly power: string;
  readonly powerOff: string;
  readonly powerShort: string;
  /** Land above and below neutral ecology. */
  readonly ecology: { readonly good: string; readonly neutral: string; readonly bad: string };
  /** Sides of a hub that take in, and that give out. */
  readonly port: Readonly<Record<PortWay, string>>;
  readonly warning: string;
  readonly bot: string;
  readonly botOutline: string;
  readonly load: string;
  /** Jobs that are ordered, and jobs that are only planned. */
  readonly ordered: string;
  readonly planned: string;
  /** Prices of land that can be claimed. */
  readonly strain: Readonly<Record<Strain, string>>;
}

export const DEFAULT_THEME: Theme = {
  background: '#0d1011',
  fog: '#171c1e',
  unreadable: '#2a2733',
  unreadableMark: '#a493c9',
  readableMark: '#ffffff',
  terrain: { ash: '#444b47', scrap: '#6b5138', rock: '#2c3438', water: '#1f4a63' },
  waves: '#5f97b5',
  grid: '#1b2122',
  border: '#6fc3b2',
  label: '#e6ebe4',
  selection: '#ffffff',
  structure: '#c9d2c8',
  structureOutline: '#171c1e',
  corridor: { idle: '#87918b', flowing: '#8fd694', limited: '#f2b84b', blocked: '#ef7d6b', filtered: '#a493c9' },
  power: '#f3e27a',
  powerOff: '#87918b',
  powerShort: '#ff8f3f',
  ecology: { good: '#3fae86', neutral: '#3a4144', bad: '#c4482f' },
  port: { in: '#8ecbe6', out: '#f0e2c0' },
  warning: '#f2b84b',
  bot: '#d98a3d',
  botOutline: '#2a1a0c',
  load: '#f0e2c0',
  ordered: '#d98a3d',
  planned: '#7fb4e6',
  strain: { easy: '#aebbb1', heavy: '#f2b84b', short: '#ef7d6b' },
};

/** Dashes tell the channel of a corridor apart from its status colour. In line widths. */
const CHANNEL_DASH: Readonly<Partial<Record<ChannelId, readonly number[]>>> = {
  fluids: [4, 2.5],
  waste: [0.1, 2],
};

/** How visible things stay that have nothing to do with the lens. */
const FADED = 0.22;

/** Chevrons in the overview. The count says the same as the colour. */
const CHEVRONS: Readonly<Record<Strain, number>> = { easy: 1, heavy: 2, short: 3 };

/** Placeholder shapes in units of HEX_SIZE. An atlas can replace this table later. */
const GLYPHS: Readonly<Record<StructureKind, readonly (readonly [number, number])[]>> = {
  extractor: [[-0.42, -0.36], [0.42, -0.36], [0, 0.44]],
  smelter: [[-0.22, -0.42], [0.22, -0.42], [0.46, 0.36], [-0.46, 0.36]],
  hub: [[0, -0.46], [0.4, -0.23], [0.4, 0.23], [0, 0.46], [-0.4, 0.23], [-0.4, -0.23]],
  yard: [[-0.4, -0.34], [0.4, -0.34], [0.4, 0.34], [-0.4, 0.34]],
  depot: [[0, -0.46], [0.44, -0.1], [0.27, 0.4], [-0.27, 0.4], [-0.44, -0.1]],
  focus: [[0, -0.5], [0.24, -0.14], [0.14, 0.24], [0.34, 0.42], [-0.34, 0.42], [-0.14, 0.24], [-0.24, -0.14]],
  pylon: [[-0.06, -0.5], [0.06, -0.5], [0.12, -0.22], [0.34, -0.22], [0.34, -0.12], [0.14, -0.12], [0.28, 0.42], [0.14, 0.42], [0, 0.06], [-0.14, 0.42], [-0.28, 0.42], [-0.14, -0.12], [-0.34, -0.12], [-0.34, -0.22], [-0.12, -0.22]],
  pump: [[0, -0.5], [0.26, -0.04], [0.3, 0.18], [0.16, 0.38], [-0.16, 0.38], [-0.3, 0.18], [-0.26, -0.04]],
  recycler: [[0, -0.44], [0.4, -0.22], [0.2, 0], [0.4, 0.22], [0, 0.44], [-0.4, 0.22], [-0.2, 0], [-0.4, -0.22]],
  wetland: [[-0.46, 0.3], [-0.38, -0.02], [-0.26, 0.12], [-0.14, -0.34], [0, 0.08], [0.14, -0.34], [0.26, 0.12], [0.38, -0.02], [0.46, 0.3]],
  processor: [[-0.4, 0], [-0.2, -0.38], [0.2, -0.38], [0.4, 0], [0.2, 0.38], [-0.2, 0.38]],
};

const CORE_SHAPE: readonly Point[] = [[0, -0.2], [0.13, 0], [0, 0.2], [-0.13, 0]]
  .map(([x, y]) => ({ x: x! * HEX_SIZE, y: y! * HEX_SIZE }));

/** The middle of the edge toward DIRECTIONS[i], from the centre of a hex. */
const edgeMiddle = (i: number): Point => {
  const [a, b] = EDGES[i]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

const ALL_SIDES: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5]);

const middleOf = ({ a, b }: { a: Point; b: Point }): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

const glyphPoints = (kind: StructureKind): Point[] =>
  GLYPHS[kind].map(([x, y]) => ({ x: x * HEX_SIZE, y: y * HEX_SIZE }));

/** Marks a structure that is held up. The shape differs too, not only the colour. */
const BADGES: Readonly<Partial<Record<StructureStatus, string>>> = {
  'short-input': BLOCKER_MARKS.input,
  'output-full': BLOCKER_MARKS.output,
  'waste-full': BLOCKER_MARKS.waste,
  packed: '↷',
};

/** A bolt, in units of its height. It stands for a shortage only, never for a jam (D38). */
const BOLT: readonly Point[] = [[0.12, -0.5], [-0.3, 0.08], [-0.02, 0.08], [-0.12, 0.5], [0.3, -0.1], [0.02, -0.1]]
  .map(([x, y]) => ({ x: x!, y: y! }));

/** A corridor was cut here. */
const CUT_BADGE = '×';

/** Below this zoom the map is an overview of flows. Above it, structures and bot get detail. */
export const DETAIL_ZOOM = 0.7;
const MAX_PIXEL_RATIO = 2;
/** Space between a corridor's end and the centre of its structure. */
const END_GAP = HEX_SIZE * 0.45;
/** Where a corridor ends at a side of a building, as a share of the way from its centre to the edge. */
const PORT_AT = 0.72;
/** Space between two corridors with the same way. */
const TWIN_GAP = HEX_SIZE * 0.2;

export interface Selection {
  readonly hex: Axial | null;
  /** Hexes to point out, such as places a corridor may go. */
  readonly targets: readonly Axial[];
  /** Claim mode: exact prices at any zoom. */
  readonly claiming: boolean;
  /** Shows what every grid reaches, for a building that is looking for power. */
  readonly rings: boolean;
}

/** What the mouse points at. */
export interface Hover {
  readonly hex: Axial;
  /** What the player is about to do is not possible here. */
  readonly refused: boolean;
}

export interface MapEvents {
  onTap(hex: Axial): void;
  /** The hex under the mouse, and where the mouse is on the canvas. Null once it left or drags the map. */
  onHover(hex: Axial | null, at: Point): void;
  /** Right click. */
  onCancel(): void;
  /** A drag with the left button of a mouse begins on this hex. True takes it, so that the map stays where it is. */
  onGrab(hex: Axial): boolean;
  /** The hex under the mouse during a drag that was taken. */
  onDrag(hex: Axial, at: Point): void;
  onDrop(isDone: boolean): void;
}

export interface Renderer {
  /** Cheap to call after every tick: it redraws only if something visible changed. */
  setState(state: SimState): void;
  setSelection(selection: Selection): void;
  /** Drawn on a layer of its own, so the map is not redrawn. */
  setHover(hover: Hover | null): void;
  /** What is about to be ordered: the jobs of this state from an id on. Also on the layer above the map. */
  setGhost(state: SimState | null, fromId: number): void;
  /** Moves the view just enough to bring a hex into the top left part of this size. */
  bringIntoView(hex: Axial, area: Size, around?: number): void;
  /** Points out one channel, or how everything runs. The drift shows on the ecology lens. */
  setLens(lens: Lens, drift: Drift): void;
  setDebugCoords(visible: boolean): void;
  zoomBy(factor: number): void;
  /** Moves the view, in screen pixels. */
  panBy(dx: number, dy: number): void;
  recenter(): void;
  destroy(): void;
}

interface Cell {
  readonly hex: Axial;
  readonly center: Point;
  /** What the player may see here: a terrain, or why there is none. */
  readonly ground: TerrainId | 'fog' | 'unreadable' | 'readable';
  /** Edges between claimed and unclaimed land. */
  readonly borders: readonly (readonly [Point, Point])[];
}

const buildCells = (state: SimState): Cell[] => {
  const { map } = state;
  return map.chunks.flatMap((chunk) =>
    chunkHexes(chunk, map.chunkSize).map((hex) => {
      const known = survey(map, hex);
      const around = isClaimed(map, hex) ? neighbors(hex) : [];
      return {
        hex,
        center: hexToWorld(hex),
        ground:
          known.kind === 'known' ? known.terrain.id
          : known.kind === 'unreadable' ? (canReadSignal(state, hex) ? 'readable' : 'unreadable')
          : 'fog',
        borders: around.flatMap((n, i) => (isClaimed(map, n) ? [] : [EDGES[i]!])),
      };
    }),
  );
};

/** Everything drawn that is not the map. Stock levels are not drawn, so they are left out. */
const picture = ({ structures, corridors, pieces, bots, jobs, ecology }: SimState, lens: Lens): string =>
  JSON.stringify([
    [...shortShares(structures)],
    lens === 'ecology' ? ecology.map((levels) => levels.map(ecologyPoints)) : null,
    lens === 'throughput' ? structures.map(shownSpeed) : null,
    structures.map((s) => [s.id, s.hex, s.status, s.venting, s.stores, s.cutOff, s.speed > 0, s.facing, s.forced]),
    corridors.map((c) => [c.id, c.from, c.to, c.tier, c.status, shownFlow(c.flow), c.pieces]),
    pieces,
    bots.map((b) => [b.hex, b.next, b.stepTicks, b.job?.id, b.job?.carried, b.cargo]),
    jobs.map((j) => [j.id, j.staged, 
      j.type === 'build' ? [j.kind, j.hex, j.facing] : j.type === 'lay' ? [j.hex, j.in, j.out, j.channel] : 0]),
  ]);

/** Whether a bot has any goods in its backpack, for its job or left over. */
const isLoaded = (bot: Bot | undefined): boolean => totalOf(bot?.job?.carried ?? {}) + totalOf(bot?.cargo ?? {}) > 0;

/** Where the bot is, partway along its step. */
function botPosition(state: SimState, bot: Bot): Point {
  const at = hexToWorld(bot.hex);
  if (!bot.next) return at;
  const to = hexToWorld(bot.next);
  const share = Math.min(1, bot.stepTicks / botStepTicks(state, bot));
  return { x: at.x + (to.x - at.x) * share, y: at.y + (to.y - at.y) * share };
}

/** Draws only when something changed, so an idle map costs no battery. */
export function createRenderer(
  canvas: HTMLCanvasElement,
  events: MapEvents,
  theme: Theme = DEFAULT_THEME,
): Renderer {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas 2D is not available in this browser.');
  // Hover and ghosts change with every move of the mouse, so they have a canvas above the map.
  const overlay = document.createElement('canvas');
  Object.assign(overlay.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
  canvas.after(overlay);
  const overlayContext = overlay.getContext('2d')!;
  /** The layer that is being drawn. */
  let ctx = context;
  const ports = createPortCache();

  let camera: Camera = HOME;
  let state: SimState | undefined;
  let cells: readonly Cell[] = [];
  let shown = '';
  let selection: Selection = { hex: null, targets: [], claiming: false, rings: false };
  let frontier: Frontier | undefined;
  /** Drawn bot positions. They glide after the sim, which only moves ten times a second. */
  let botsAt: Point[] = [];
  let debugCoords = false;
  let lens: Lens = null;
  let drift: Drift | undefined;
  let view = { width: 0, height: 0 };
  let frame = 0;
  let overlayFrame = 0;
  let hover: Hover | null = null;
  let ghost: { readonly state: SimState; readonly fromId: number } | null = null;
  let pointer: Point | null = null;

  const invalidate = () => {
    frame ||= requestAnimationFrame(draw);
  };
  const invalidateOverlay = () => {
    overlayFrame ||= requestAnimationFrame(drawOverlay);
  };
  const hexUnder = (point: Point) => worldToHex(screenToWorld(camera, view, point));
  let isDragging = false;
  const reportHover = () => {
    if (pointer) events[isDragging ? 'onDrag' : 'onHover'](hexUnder(pointer), pointer);
  };
  const setCamera = (next: Camera) => {
    camera = next;
    invalidate();
    invalidateOverlay();
    // The map moved under a mouse that stands still.
    reportHover();
  };

  function resize() {
    view = { width: canvas.clientWidth, height: canvas.clientHeight };
    const ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO);
    for (const layer of [canvas, overlay]) {
      layer.width = Math.round(view.width * ratio);
      layer.height = Math.round(view.height * ratio);
    }
    invalidate();
    invalidateOverlay();
  }

  function tracePolygon(center: Point, points: readonly Point[], scale = 1) {
    ctx.beginPath();
    for (const p of points) ctx.lineTo(center.x + p.x * scale, center.y + p.y * scale);
    ctx.closePath();
  }

  function text(value: string, x: number, y: number, size: number, color = theme.label) {
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = size / 4;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = theme.background;
    ctx.strokeText(value, x, y);
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function drawMap(visible: readonly Cell[], detail: boolean, px: number) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = theme.grid;
    for (const { center, ground } of visible) {
      tracePolygon(center, HEX_CORNERS);
      const fill =
        ground === 'fog' ? theme.fog
        : ground === 'unreadable' || ground === 'readable' ? theme.unreadable
        : theme.terrain[ground];
      ctx.fillStyle = fill;
      ctx.fill();
      // Without a grid, a stroke in the fill colour hides the seams between hexes.
      if (!detail) ctx.strokeStyle = fill;
      ctx.stroke();
    }
    if (detail) drawWaves(visible);
    drawSignals(visible, 'unreadable', detail, theme.unreadableMark);
    drawSignals(visible, 'readable', detail, theme.readableMark);

    ctx.beginPath();
    for (const { center, borders } of visible) {
      for (const [a, b] of borders) {
        ctx.moveTo(center.x + a.x, center.y + a.y);
        ctx.lineTo(center.x + b.x, center.y + b.y);
      }
    }
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 2 * px;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  /** Two long waves on water, so that it does not depend on its colour. */
  function drawWaves(visible: readonly Cell[]) {
    ctx.beginPath();
    for (const { center: { x, y }, ground } of visible) {
      if (ground !== 'water') continue;
      for (const [dx, dy] of [[-5, -11], [5, 11]] as const) {
        ctx.moveTo(x + dx - 12, y + dy);
        ctx.quadraticCurveTo(x + dx - 6, y + dy - 6, x + dx, y + dy);
        ctx.quadraticCurveTo(x + dx + 6, y + dy + 6, x + dx + 12, y + dy);
      }
    }
    ctx.strokeStyle = theme.waves;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  /** Broken waves: something is there, but it has not been read. */
  function drawSignals(visible: readonly Cell[], kind: Cell['ground'], detail: boolean, color: string) {
    ctx.beginPath();
    for (const { center, ground } of visible) {
      if (ground !== kind) continue;
      for (const y of [-7, 0, 7]) {
        ctx.moveTo(center.x - 13, center.y + y);
        for (let i = 1; i <= 6; i++) {
          const [wx, wy] = [center.x - 13 + i * 4.3, center.y + y + (i % 2 ? -3 : 3)];
          if (i === 3) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
      }
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = detail ? 2 : 3;
    ctx.stroke();
  }

  /** Prices, only on land that can be claimed next. */
  function drawFrontier({ hexes }: Frontier, style: BadgeStyle, px: number) {
    if (style === 'numbers') {
      // Readable in the overview too, but never wider than the hex.
      const size = Math.min(HEX_SIZE * 0.62, Math.max(11, 11 * px));
      for (const { hex, eu, strain } of hexes) {
        const { x, y } = hexToWorld(hex);
        text(compactEu(eu), x, y, size, theme.strain[strain]);
      }
      return;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    for (const strain of ['easy', 'heavy', 'short'] as const) {
      const count = CHEVRONS[strain];
      ctx.beginPath();
      for (const frontierHex of hexes) {
        if (frontierHex.strain !== strain) continue;
        const { x, y } = hexToWorld(frontierHex.hex);
        for (let i = 0; i < count; i++) {
          const top = y - 4 + (i - (count - 1) / 2) * 9;
          ctx.moveTo(x - 9, top + 7);
          ctx.lineTo(x, top);
          ctx.lineTo(x + 9, top + 7);
        }
      }
      ctx.strokeStyle = theme.strain[strain];
      ctx.stroke();
    }
  }

  function drawSelection(px: number) {
    ctx.strokeStyle = theme.selection;
    ctx.lineWidth = 2 * px;
    ctx.setLineDash([5 * px, 4 * px]);
    for (const hex of selection.targets) {
      tracePolygon(hexToWorld(hex), HEX_CORNERS, 0.88);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (selection.hex) {
      tracePolygon(hexToWorld(selection.hex), HEX_CORNERS, 0.94);
      ctx.lineWidth = 3 * px;
      ctx.stroke();
    }
  }

  /** Tints land by its ecology. What lies under the fog stays hidden. */
  function drawEcology(current: SimState, visible: readonly Cell[], detail: boolean) {
    for (const { hex, center, ground } of visible) {
      if (ground === 'fog') continue;
      const level = ecologyAt(current, hex);
      const tint = ecologyTint(level);
      tracePolygon(center, HEX_CORNERS);
      // Hides most of the terrain colour, so that every tint means the same everywhere.
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = theme.ecology.neutral;
      ctx.fill();
      ctx.globalAlpha = 0.1 + 0.75 * Math.abs(tint);
      ctx.fillStyle = tint < 0 ? theme.ecology.bad : theme.ecology.good;
      if (tint !== 0) ctx.fill();
      ctx.globalAlpha = 1;
      if (detail) text(String(ecologyPoints(level)), center.x, center.y - HEX_SIZE * 0.68, 8);
    }
  }

  /** One arrow at the left edge of the screen, in screen pixels. */
  function drawDrift({ direction }: Drift) {
    const to = hexToWorld(DIRECTIONS[direction]!);
    const ratio = canvas.width / view.width;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const [x, y] = [40, view.height * 0.42];
    text('Drift', x, y + 34, 13);
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(to.y, to.x));
    ctx.beginPath();
    for (const [px, py] of [[22, 0], [2, -13], [2, -5], [-20, -5], [-20, 5], [2, 5], [2, 13]] as const) ctx.lineTo(px, py);
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = theme.background;
    ctx.stroke();
    ctx.fillStyle = theme.label;
    ctx.fill();
  }

  /** What the core, pylons and Crystal Focuses reach: all of them on the power lens or for a new building, else only the selected one. */
  function drawRings({ structures, map }: SimState, px: number) {
    for (const report of powerReports(structures)) {
      const nodes = report.grid.nodes
        .filter((n) => lens === 'power' || selection.rings || (selection.hex && equals(n.hex, selection.hex)));
      if (nodes.length > 0) drawRing(nodes, isShort(report) ? theme.powerShort : theme.power, px, (hex) => isSeen(map, hex));
    }
  }

  function drawRing(nodes: readonly PowerNode[], color: string, px: number, isKnown: (hex: Axial) => boolean) {
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * px;
    const ring = powerRing(nodes, isKnown);
    ctx.globalAlpha = 0.12;
    for (const { hex } of ring) {
      tracePolygon(hexToWorld(hex), HEX_CORNERS);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    for (const { hex, edges } of ring) {
      const { x, y } = hexToWorld(hex);
      for (const i of edges) {
        const [a, b] = EDGES[i]!;
        ctx.moveTo(x + a.x, y + a.y);
        ctx.lineTo(x + b.x, y + b.y);
      }
    }
    ctx.stroke();
  }

  /** The core lies in the ground, at the top of its hex, so a building there does not hide it. */
  function drawCore(px: number) {
    const { x, y } = hexToWorld(CORE.hex);
    const top = y - HEX_SIZE * 0.72;
    ctx.globalAlpha = lens === null || lens === 'power' ? 1 : FADED;
    tracePolygon({ x, y: top }, CORE_SHAPE);
    ctx.fillStyle = theme.power;
    ctx.strokeStyle = theme.structureOutline;
    ctx.lineWidth = 1.5 * px;
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** Overhead wires hang a little, so they never look like a corridor. */
  function drawWires({ structures }: SimState, px: number) {
    ctx.globalAlpha = lens === null || lens === 'power' ? 1 : FADED;
    ctx.lineWidth = (lens === 'power' ? 2.5 : 1.5) * px;
    ctx.lineCap = 'round';
    for (const { from, to, live, short } of powerWires(structures)) {
      const [a, b] = [hexToWorld(from), hexToWorld(to)];
      ctx.strokeStyle = short ? theme.powerShort : live ? theme.power : theme.powerOff;
      ctx.setLineDash(short ? [7 * px, 5 * px] : []);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + HEX_SIZE * 0.4, b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  /**
   * Of two corridors with the same way between the same buildings, the newer one runs beside the
   * other. Those with opposite ways use different sides of a building, which keeps them apart.
   */
  function sideStep(current: SimState, { id, from, to }: Corridor, a: Point, b: Point): Point {
    const corridors = current.corridors.filter((c) => c.pieces.length === 0);
    if (!corridors.some((c) => c.id < id && c.from === from && c.to === to)) return { x: 0, y: 0 };
    const back = corridors.find((c) => c.from === to && c.to === from);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const step = { x: -Math.sin(angle) * TWIN_GAP, y: Math.cos(angle) * TWIN_GAP };
    if (!back) return step;
    // Away from the corridor that runs the other way.
    const other = middleOf(portEnds(current, back));
    const own = middleOf({ a, b });
    const isToward = (other.x - own.x) * step.x + (other.y - own.y) * step.y > 0;
    return isToward ? { x: -step.x, y: -step.y } : step;
  }

  /** The ends of a corridor: at the side it uses, or just short of a building without fixed ones. */
  function portEnds(current: SimState, corridor: Corridor): { a: Point; b: Point } {
    const [from, to] = [corridor.from, corridor.to].map((id) => current.structures.find((s) => s.id === id)!);
    const [start, end] = [hexToWorld(from!.hex), hexToWorld(to!.hex)];
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const endAt = ({ id, kind }: Structure, center: Point, sign: 1 | -1): Point => {
      if (!hasPorts(kind)) {
        return { x: center.x + sign * Math.cos(angle) * END_GAP, y: center.y + sign * Math.sin(angle) * END_GAP };
      }
      const edge = edgeMiddle(ports(current, id).byCorridor.get(corridor.id)!);
      return { x: center.x + edge.x * PORT_AT, y: center.y + edge.y * PORT_AT };
    };
    return { a: endAt(from!, start, 1), b: endAt(to!, end, -1) };
  }

  function corridorEnds(current: SimState, corridor: Corridor): { a: Point; b: Point } {
    const { a, b } = portEnds(current, corridor);
    const { x, y } = sideStep(current, corridor, a, b);
    return { a: { x: a.x + x, y: a.y + y }, b: { x: b.x + x, y: b.y + y } };
  }

  /** A notched dart that points right: a plain triangle seems to point elsewhere on the diagonals. */
  function traceDart(size: number) {
    ctx.beginPath();
    ctx.moveTo(size * 1.2, 0);
    ctx.lineTo(-size, -size * 0.8);
    ctx.lineTo(-size * 0.4, 0);
    ctx.lineTo(-size, size * 0.8);
    ctx.closePath();
  }

  /** A path in the look of a corridor: its tier is the width, its channel the dash, its status the colour. */
  function strokeCorridor(trace: () => void, channel: ChannelId, tier: number, color: string, px: number): number {
    const width = (2 + 2 * tier) * px;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [stroke, extra] of [[theme.background, 3 * px], [color, 0]] as const) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width + extra;
      const dash = extra === 0 ? (CHANNEL_DASH[channel] ?? []) : [];
      ctx.setLineDash(dash.map((part) => part * width));
      ctx.beginPath();
      trace();
      ctx.stroke();
    }
    ctx.setLineDash([]);
    return width;
  }

  function drawDart(at: Point, angle: number, size: number, color: string, px: number) {
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(angle);
    traceDart(size);
    ctx.fillStyle = color;
    ctx.strokeStyle = theme.background;
    ctx.lineWidth = px;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  /** The way through a piece, from the side it takes from to the side it gives to, and its middle. */
  function pieceWay(hex: Axial, bend: Bend) {
    const center = hexToWorld(hex);
    const [a, b] = [bend.in, bend.out].map((side) => {
      const edge = edgeMiddle(side);
      return { x: center.x + edge.x, y: center.y + edge.y };
    }) as [Point, Point];
    return {
      a, b,
      middle: { x: (a.x + b.x + 2 * center.x) / 4, y: (a.y + b.y + 2 * center.y) / 4 },
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      trace() {
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(center.x, center.y, b.x, b.y);
      },
    };
  }

  /** Pieces of longer corridors (D42). A ring marks each end that leads nowhere, so a gap is easy to find. */
  function drawPieces(current: SimState, px: number) {
    const corridorOf = new Map(current.corridors.flatMap((c) => c.pieces.map((id) => [id, c] as const)));
    for (const line of linesOf(current)) {
      const { pieces, channel } = line;
      const status = corridorOf.get(pieces[0]!.id)?.status;
      ctx.globalAlpha = showsFlow(channel, status, lens) ? 1 : FADED;
      const color = theme.corridor[status ?? 'idle'];
      const ways = pieces.map((p) => pieceWay(p.hex, p));
      ways.forEach((way, i) => {
        const width = strokeCorridor(way.trace, channel, pieces[i]!.tier, color, px);
        drawDart(way.middle, way.angle, Math.min(width + 5 * px, HEX_SIZE * 0.3), color, px);
      });
      if (line.isRing || corridorOf.has(pieces[0]!.id) || !lineProblem(current, line)) continue;
      const open = [...(line.from === null ? [ways[0]!.a] : []), ...(line.to === null ? [ways.at(-1)!.b] : [])];
      // With a building at both ends, one of them does not fit.
      for (const { x, y } of open.length > 0 ? open : [ways[0]!.a, ways.at(-1)!.b]) {
        ctx.beginPath();
        ctx.arc(x, y, HEX_SIZE * 0.14, 0, 2 * Math.PI);
        ctx.fillStyle = theme.background;
        ctx.strokeStyle = theme.warning;
        ctx.lineWidth = Math.max(2, 2 * px);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Links between buildings side by side. Cargo itself is never drawn. */
  function drawCorridors(current: SimState, px: number) {
    for (const corridor of current.corridors) {
      if (corridor.pieces.length > 0) continue;
      const { channel, tier, status } = corridor;
      ctx.globalAlpha = showsFlow(channel, status, lens) ? 1 : FADED;
      const { a, b } = corridorEnds(current, corridor);
      const color = theme.corridor[status];
      const width = strokeCorridor(() => {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }, channel, tier, color, px);
      // Between two sides next to each other there is little room.
      const size = Math.min(width + 5 * px, HEX_SIZE * 0.3, Math.hypot(b.x - a.x, b.y - a.y) * 0.25);
      drawDart(middleOf({ a, b }), Math.atan2(b.y - a.y, b.x - a.x), size, color, px);
    }
    ctx.globalAlpha = 1;
  }

  /** Drawn last, so that no structure hides a number. */
  function drawFlowLabels(current: SimState) {
    for (const corridor of current.corridors) {
      const { from, to, channel, tier, status, flow } = corridor;
      if (status === 'idle' || !showsFlow(channel, status, lens)) continue;
      const rate = `${flowPrefix(channel)}${shownFlow(flow)}/${CORRIDOR_TIERS[tier]!.capacity / 1000}`;
      if (corridor.pieces.length > 0) {
        const id = corridor.pieces[Math.floor(corridor.pieces.length / 2)];
        const piece = current.pieces.find((p) => p.id === id)!;
        const at = pieceWay(piece.hex, piece).middle;
        text(rate, at.x, at.y - 13, 8, theme.corridor[status]);
        continue;
      }
      const ends = portEnds(current, corridor);
      const middle = middleOf(ends);
      const side = sideStep(current, corridor, ends.a, ends.b);
      const back = current.corridors.find((c) => c.from === to && c.to === from && c.pieces.length === 0);
      // A corridor that runs the other way is close by: each label stays on the far side of its own.
      const away = back ? middle.y - middleOf(portEnds(current, back)).y : 0;
      const labelStep = side.y ? side.y * 2.2 : away > 1 ? 11 : -13;
      text(rate, middle.x + side.x * 2, middle.y + labelStep, 8, theme.corridor[status]);
    }
  }

  function drawStructure(kind: StructureKind, center: Point, detail: boolean) {
    tracePolygon(center, glyphPoints(kind), detail ? 1 : 1.25);
    ctx.fillStyle = theme.structure;
    ctx.strokeStyle = theme.structureOutline;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fill();
  }

  /**
   * An arrow on every side that is IN or OUT. Sides without a corridor are faint. A side that the
   * player forced has a bar.
   */
  function drawPorts(sides: Sides, used: ReadonlySet<number>, forced: Sides, center: Point, detail: boolean) {
    const size = HEX_SIZE * (detail ? 0.12 : 0.2);
    const alpha = ctx.globalAlpha;
    sides.forEach((way, i) => {
      if (!way) return;
      const edge = edgeMiddle(i);
      const turn = way === 'in' ? -1 : 1;
      ctx.save();
      ctx.globalAlpha = used.has(i) ? alpha : alpha * 0.5;
      ctx.translate(center.x + edge.x * PORT_AT, center.y + edge.y * PORT_AT);
      ctx.rotate(Math.atan2(edge.y, edge.x));
      ctx.fillStyle = theme.port[way];
      ctx.strokeStyle = theme.structureOutline;
      ctx.lineWidth = 1.5;
      if (forced[i]) {
        ctx.beginPath();
        ctx.rect(size * 1.2, -size * 2, size * 0.5, size * 4);
        ctx.stroke();
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(turn * size, 0);
      ctx.lineTo(-turn * size * 0.7, -size * 1.5);
      ctx.lineTo(-turn * size * 0.7, size * 1.5);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
      ctx.restore();
    });
  }

  /**
   * A bolt, and close up the percentage that its user still gets. It stands on the building there, away
   * from flow rates, arrows of sides and the badges around it.
   */
  function drawShortage(percent: number, { x, y }: Point, detail: boolean) {
    const [width, height] = detail ? [30, 13] : [24, 24];
    const left = x - (detail ? 0 : HEX_SIZE * 0.4) - width / 2;
    const middle = y + HEX_SIZE * (detail ? 0 : -0.4);
    ctx.beginPath();
    ctx.roundRect(left, middle - height / 2, width, height, height / 2);
    ctx.fillStyle = theme.powerShort;
    ctx.strokeStyle = theme.structureOutline;
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    const size = detail ? 10 : 18;
    tracePolygon({ x: detail ? left + 6.5 : left + width / 2, y: middle }, BOLT, size);
    ctx.fillStyle = theme.structureOutline;
    ctx.fill();
    if (!detail) return;
    ctx.font = '700 8px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${percent}%`, left + 18.5, middle + 0.5);
  }

  /** How fast a building works, on the throughput lens. */
  function drawSpeed(percent: number, { x, y }: Point, detail: boolean) {
    const [width, height] = detail ? [26, 13] : [44, 24];
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - height / 2, width, height, height / 2);
    ctx.fillStyle = theme.corridor[percent >= 95 ? 'flowing' : percent > 0 ? 'limited' : 'blocked'];
    ctx.strokeStyle = theme.structureOutline;
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.structureOutline;
    ctx.font = `700 ${detail ? 8 : 16}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${percent}%`, x, y + 0.5);
  }

  function drawStructures(current: SimState, detail: boolean) {
    const shares = shortShares(current.structures);
    const [min, max] = [{ x: 0, y: 0 }, { x: view.width, y: view.height }].map((p) => screenToWorld(camera, view, p)) as [Point, Point];
    for (const structure of current.structures) {
      const { id, hex, kind, status, venting, stores, cutOff, forced } = structure;
      const center = hexToWorld(hex);
      const margin = 2 * HEX_SIZE; // names are wider than their hex
      if (center.x < min.x - margin || center.x > max.x + margin || center.y < min.y - margin || center.y > max.y + margin) continue;
      const isOn = isShown(structure, lens);
      if (lens === 'blockers' && isOn) {
        tracePolygon(center, HEX_CORNERS, 0.94);
        ctx.globalAlpha = 0.3;
        ctx.fillStyle = theme.warning;
        ctx.fill();
      }
      ctx.globalAlpha = isOn ? 1 : FADED;
      drawStructure(kind, center, detail);
      if (hasPorts(kind)) {
        const { sides, byCorridor } = ports(current, id);
        const shown = fixedSides(structure).map((way, i) => way ?? sides[i]!);
        drawPorts(shown, new Set(byCorridor.values()), forced, center, detail);
      }
      if (detail) text(structureDef(kind).label, center.x, center.y + HEX_SIZE * 0.66, 6.5);
      // What a yard stores, so that a route can be read off the map.
      if (detail && stores) text(resourceDef(stores).label, center.x, center.y, 8);
      const share = shares.get(id);
      const speed = lens === 'throughput' ? shownSpeed(structure) : null;
      if (speed !== null) drawSpeed(speed, center, detail);
      else if (share !== undefined) drawShortage(share, center, detail);
      if (status === 'off-grid') drawBadge(BLOCKER_MARKS.unpowered, theme.structure, center, -1, detail);
      const badge = venting ? BADGES['waste-full'] : cutOff ? CUT_BADGE : BADGES[status];
      if (badge) drawBadge(badge, venting || cutOff ? theme.warning : theme.structure, center, 1, detail);
    }
    ctx.globalAlpha = 1;
  }

  /** Power on the left (-1), everything else on the right (1). */
  function drawBadge(badge: string, color: string, { x, y }: Point, side: 1 | -1, detail: boolean) {
    const at = { x: x + side * HEX_SIZE * 0.5, y: y - HEX_SIZE * 0.4 };
    ctx.beginPath();
    const scale = lens === 'blockers' && detail ? 1.4 : 1;
    ctx.arc(at.x, at.y, detail ? 7 * scale : 12, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.strokeStyle = theme.structureOutline;
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.structureOutline;
    ctx.font = `700 ${detail ? 10 * scale : 17}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, at.x, at.y + 0.5);
  }

  /** Ghosts: an outline of everything that is ordered or planned, from an id on. */
  function drawJobs(current: SimState, px: number, detail: boolean, fromId = 0) {
    const jobs = openJobs(current);
    ctx.setLineDash([3, 3]);
    ctx.lineCap = 'butt';
    for (const job of jobs) {
      if (job.id < fromId) continue;
      ctx.strokeStyle = job.staged ? theme.planned : theme.ordered;
      ctx.lineWidth = 2;
      if (job.type === 'link') {
        const a = hexToWorld(siteById(current, job.from, jobs)!.hex);
        const b = hexToWorld(siteById(current, job.to, jobs)!.hex);
        ctx.lineWidth = 3 * px;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.save();
        ctx.translate((a.x + b.x) / 2, (a.y + b.y) / 2);
        ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
        traceDart(Math.min(6 * px, HEX_SIZE * 0.3));
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fill();
        ctx.restore();
        continue;
      }
      const center = hexToWorld(jobSite(current, job, jobs));
      if (job.type === 'lay') {
        const way = pieceWay(job.hex, job);
        ctx.lineWidth = 3 * px;
        ctx.beginPath();
        way.trace();
        ctx.stroke();
        ctx.setLineDash([]);
        drawDart(way.middle, way.angle, Math.min(7 * px, HEX_SIZE * 0.3), String(ctx.strokeStyle), px);
        ctx.setLineDash([3, 3]);
        continue;
      }
      const kind =
        job.type === 'build' ? job.kind
        : job.type === 'relocate' ? siteById(current, job.structure, jobs)!.kind
        : undefined;
      if (kind) tracePolygon(center, glyphPoints(kind));
      else tracePolygon(center, HEX_CORNERS, 0.8);
      ctx.stroke();
      if (job.type === 'build' && canRotate(job.kind)) {
        ctx.setLineDash([]);
        const sides = fixedSides({ kind: job.kind, facing: job.facing, forced: [] });
        drawPorts(sides, ALL_SIDES, [], center, detail);
        ctx.setLineDash([3, 3]);
      }
    }
    ctx.setLineDash([]);
  }

  function drawBot(at: Point, detail: boolean, isLoaded: boolean) {
    const scale = detail ? 1 : 1.5;
    for (const [color, width] of [[theme.botOutline, 7], [theme.bot, 3.5]] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * scale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const foot of BOT_FEET) {
        ctx.moveTo(at.x, at.y);
        ctx.lineTo(at.x + foot.x * scale, at.y + foot.y * scale);
      }
      ctx.stroke();
    }
    tracePolygon(at, BOT_BODY, scale);
    ctx.fillStyle = theme.bot;
    ctx.strokeStyle = theme.botOutline;
    ctx.lineWidth = 2 * scale;
    ctx.fill();
    ctx.stroke();
    if (!isLoaded) return;
    // A crate on its back while it carries materials (D31).
    ctx.fillStyle = theme.load;
    ctx.fillRect(at.x - 4 * scale, at.y - 4 * scale, 8 * scale, 8 * scale);
    ctx.strokeRect(at.x - 4 * scale, at.y - 4 * scale, 8 * scale, 8 * scale);
  }

  /** From here on, everything is drawn in world units. */
  function useCamera() {
    const sx = canvas.width / view.width;
    const sy = canvas.height / view.height;
    ctx.setTransform(
      sx * camera.zoom, 0, 0, sy * camera.zoom,
      sx * (view.width / 2 - camera.x * camera.zoom),
      sy * (view.height / 2 - camera.y * camera.zoom),
    );
  }

  function drawOverlay() {
    overlayFrame = 0;
    if (view.width === 0 || view.height === 0) return;
    ctx = overlayContext;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    useCamera();
    const px = 1 / camera.zoom;
    if (ghost) drawJobs(ghost.state, px, camera.zoom >= DETAIL_ZOOM, ghost.fromId);
    if (hover) {
      tracePolygon(hexToWorld(hover.hex), HEX_CORNERS, 0.97);
      ctx.lineWidth = 2 * px;
      ctx.strokeStyle = hover.refused ? theme.strain.short : theme.selection;
      ctx.globalAlpha = hover.refused ? 1 : 0.6;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx = context!;
  }

  function draw() {
    frame = 0;
    if (!state || view.width === 0 || view.height === 0) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    useCamera();

    const min = screenToWorld(camera, view, { x: 0, y: 0 });
    const max = screenToWorld(camera, view, { x: view.width, y: view.height });
    const visible = cells.filter(
      ({ center: c }) =>
        c.x > min.x - HEX_SIZE && c.x < max.x + HEX_SIZE &&
        c.y > min.y - HEX_SIZE && c.y < max.y + HEX_SIZE,
    );
    const detail = camera.zoom >= DETAIL_ZOOM;
    /** One screen pixel in world units, for lines that keep their width at any zoom. */
    const px = 1 / camera.zoom;

    const current = state;
    botsAt = current.bots.map((bot, i) => {
      const target = botPosition(current, bot);
      const from = botsAt[i];
      if (!from) return target;
      const at = { x: from.x + (target.x - from.x) * 0.3, y: from.y + (target.y - from.y) * 0.3 };
      if (Math.hypot(target.x - at.x, target.y - at.y) < 0.3) return target;
      invalidate();
      return at;
    });

    drawMap(visible, detail, px);
    if (lens === 'ecology') drawEcology(current, visible, detail);
    drawRings(current, px);
    // Prices would only be in the way of what these lenses show.
    const isBusy = lens === 'ecology' || lens === 'throughput' || lens === 'blockers';
    if (frontier && (!isBusy || selection.claiming)) {
      drawFrontier(frontier, badgeStyle(camera.zoom, DETAIL_ZOOM, selection.claiming), px);
    }
    drawSelection(px);
    drawPieces(state, px);
    drawCorridors(state, px);
    drawWires(state, px);
    drawCore(px);
    // Under the structures, so its legs show around the one it stands on.
    botsAt.forEach((at, i) => drawBot(at, detail, isLoaded(current.bots[i])));
    drawStructures(state, detail);
    drawJobs(state, px, detail);
    if (detail) drawFlowLabels(state);
    if (debugCoords && detail) {
      for (const { hex, center } of visible) {
        text(`${hex.q},${hex.r}`, center.x, center.y - HEX_SIZE * 0.68, 6);
      }
    }
    if (lens === 'ecology' && drift) drawDrift(drift);
  }

  const detachInput = attachCameraInput(canvas, {
    onPan: (dx, dy) => setCamera(pan(camera, dx, dy)),
    onZoom: (anchor, factor) => setCamera(zoomAt(camera, view, anchor, factor)),
    onTap: (point) => events.onTap(hexUnder(point)),
    onHover(point) {
      const last = pointer;
      pointer = point;
      if (point) reportHover();
      else if (last) events.onHover(null, last);
    },
    onCancel: () => events.onCancel(),
    onGrab: (point) => (isDragging = events.onGrab(hexUnder(point))),
    onDrag(point) {
      pointer = point;
      reportHover();
    },
    onDrop(isDone) {
      isDragging = false;
      events.onDrop(isDone);
    },
  });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return {
    setState(next) {
      const mapChanged = next.map !== state?.map || next.techs !== state.techs;
      const nextFrontier = updateFrontier(frontier, next);
      const pricesChanged = nextFrontier.hexes !== frontier?.hexes;
      frontier = nextFrontier;
      const nextShown = picture(next, lens);
      // A loaded save can put the bot anywhere, so it jumps there instead of gliding.
      const jumped = next.bots.some((b, i) => {
        const before = state?.bots[i];
        return !before || distance(b.hex, before.hex) > 1;
      });
      if (jumped) botsAt = [];
      state = next;
      if (mapChanged) cells = buildCells(next);
      if (!mapChanged && !pricesChanged && nextShown === shown) return;
      shown = nextShown;
      invalidate();
    },
    setSelection(next) {
      const same =
        next.claiming === selection.claiming && next.rings === selection.rings &&
        (next.hex && selection.hex ? equals(next.hex, selection.hex) : next.hex === selection.hex) &&
        next.targets.length === selection.targets.length &&
        next.targets.every((t, i) => equals(t, selection.targets[i]!));
      selection = next;
      if (!same) invalidate();
    },
    setHover(next) {
      const same = next && hover ? equals(next.hex, hover.hex) && next.refused === hover.refused : next === hover;
      hover = next;
      if (!same) invalidateOverlay();
    },
    setGhost(next, fromId) {
      if (!next && !ghost) return;
      ghost = next && { state: next, fromId };
      invalidateOverlay();
    },
    bringIntoView(hex, area, around = 0) {
      const at = hexToWorld(hex);
      const margin = HEX_SIZE * (1 + 1.6 * around) * camera.zoom;
      const x = view.width / 2 + (at.x - camera.x) * camera.zoom;
      const y = view.height / 2 + (at.y - camera.y) * camera.zoom;
      const dx = Math.min(0, area.width - margin - x);
      const dy = Math.min(0, area.height - margin - y);
      if (dx !== 0 || dy !== 0) setCamera(pan(camera, dx, dy));
    },
    setLens(next, nextDrift) {
      if (next === lens && nextDrift.direction === drift?.direction) return;
      lens = next;
      drift = nextDrift;
      invalidate();
    },
    setDebugCoords(visible) {
      debugCoords = visible;
      invalidate();
    },
    zoomBy: (factor) =>
      setCamera(zoomAt(camera, view, { x: view.width / 2, y: view.height / 2 }, factor)),
    panBy: (dx, dy) => setCamera(pan(camera, dx, dy)),
    recenter: () => setCamera(HOME),
    destroy() {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(overlayFrame);
      overlay.remove();
      observer.disconnect();
      detachInput();
    },
  };
}
