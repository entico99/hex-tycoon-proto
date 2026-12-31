import {
  botStepTicks, canReadSignal, chunkHexes, CORRIDOR_TIERS, DIRECTIONS, distance, ecologyAt, equals, hexKey,
  isClaimed, isSeen, isShort, lineProblem, linesOf, neighbors, resourceDef, structureDef, survey,
  canRotate, hasPorts, jobSite, linkChanges, openJobs, portViews, siteById, totalOf,
  type Axial, type Bot, type ChannelId, type Corridor, type CorridorStatus, type DepositDef, type Drift, type SimState, type Strain, type StructureKind,
  type Bend, type PortView, type PortWay, type Sides, type Structure, type StructureStatus,
  type TerrainId,
} from '@hex/sim';
import {
  artState, channelPiece, frameAt, isMoving, spriteOf, type ArtManifest, type ArtState, type Sprite,
} from './art.ts';
import { HOME, pan, screenToWorld, zoomAt, type Camera, type Size } from './camera.ts';
import { badgeStyle, compactEu, updateFrontier, type BadgeStyle, type Frontier } from './frontier.ts';
import { attachCameraInput } from './input.ts';
import { changedAt, createLayer, type Layer, type Part, type Within } from './layers.ts';
import {
  BLOCKER_MARKS, ecologyPoints, ecologyTint, flowPrefix, powerRing, powerWires, isShown, reportsOf, shortShares, shownFlow, shownSpeed, showsFlow, type Lens, type RingHex,
} from './lens.ts';
import {
  BOT_BODY, BOT_FEET, EDGES, HEX_CORNERS, HEX_SIZE, hexToWorld, worldToHex, type Point,
} from './layout.ts';
import { createPortCache, sameLayout } from './ports.ts';
import { remember } from './remember.ts';
import { createSprites, filesOf, type Look } from './sprites.ts';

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
  /** Heat vents: their steam, and the crack that it comes from. */
  readonly vent: { readonly steam: string; readonly crack: string };
  /** Crystal seams, which also glow through the fog. */
  readonly seam: string;
  readonly grid: string;
  readonly border: string;
  readonly label: string;
  readonly selection: string;
  readonly structure: string;
  readonly structureOutline: string;
  /** The ground that a picture of a building stands on. */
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
  vent: { steam: '#e4efec', crack: '#14191a' },
  seam: '#f08bd0',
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

/** Shapes in units of HEX_SIZE, for buildings without a picture and for the overview. */
export const GLYPHS: Readonly<Record<StructureKind, readonly (readonly [number, number])[]>> = {
  extractor: [[-0.42, -0.36], [0.42, -0.36], [0, 0.44]],
  smelter: [[-0.22, -0.42], [0.22, -0.42], [0.46, 0.36], [-0.46, 0.36]],
  hub: [[0, -0.46], [0.4, -0.23], [0.4, 0.23], [0, 0.46], [-0.4, 0.23], [-0.4, -0.23]],
  yard: [[-0.4, -0.34], [0.4, -0.34], [0.4, 0.34], [-0.4, 0.34]],
  depot: [[0, -0.46], [0.44, -0.1], [0.27, 0.4], [-0.27, 0.4], [-0.44, -0.1]],
  clamp: [[-0.24, -0.38], [0.24, -0.38], [0.24, -0.08], [0.48, 0.08], [0.48, 0.4], [0.24, 0.4], [0.24, 0.2], [-0.24, 0.2], [-0.24, 0.4], [-0.48, 0.4], [-0.48, 0.08], [-0.24, -0.08]],
  focus: [[0, -0.5], [0.24, -0.14], [0.14, 0.24], [0.34, 0.42], [-0.34, 0.42], [-0.14, 0.24], [-0.24, -0.14]],
  pylon: [[-0.06, -0.5], [0.06, -0.5], [0.12, -0.22], [0.34, -0.22], [0.34, -0.12], [0.14, -0.12], [0.28, 0.42], [0.14, 0.42], [0, 0.06], [-0.14, 0.42], [-0.28, 0.42], [-0.14, -0.12], [-0.34, -0.12], [-0.34, -0.22], [-0.12, -0.22]],
  pump: [[0, -0.5], [0.26, -0.04], [0.3, 0.18], [0.16, 0.38], [-0.16, 0.38], [-0.3, 0.18], [-0.26, -0.04]],
  recycler: [[0, -0.44], [0.4, -0.22], [0.2, 0], [0.4, 0.22], [0, 0.44], [-0.4, 0.22], [-0.2, 0], [-0.4, -0.22]],
  wetland: [[-0.46, 0.3], [-0.38, -0.02], [-0.26, 0.12], [-0.14, -0.34], [0, 0.08], [0.14, -0.34], [0.26, 0.12], [0.38, -0.02], [0.46, 0.3]],
  studio: [[-0.12, -0.46], [0.12, -0.46], [0.12, -0.12], [0.42, 0.38], [-0.42, 0.38], [-0.12, -0.12]],
  basalt: [[-0.44, -0.3], [-0.16, -0.3], [-0.16, -0.46], [0.16, -0.46], [0.16, -0.3], [0.44, -0.3], [0, 0.46]],
  processor: [[-0.4, 0], [-0.2, -0.38], [0.2, -0.38], [0.4, 0], [0.2, 0.38], [-0.2, 0.38]],
};

/** The middle of the edge toward DIRECTIONS[i], from the centre of a hex. */
const edgeMiddle = (i: number): Point => {
  const [a, b] = EDGES[i]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

/** The crystals of a seam, around the centre of its hex. */
const CRYSTALS: readonly (readonly Point[])[] = [
  [[-0.5, 0.34], [-0.44, -0.04], [-0.3, -0.18], [-0.18, 0], [-0.16, 0.38]],
  [[0.16, 0.38], [0.2, 0.08], [0.34, -0.08], [0.46, 0.08], [0.5, 0.34]],
  [[-0.2, 0.44], [-0.18, -0.34], [0, -0.58], [0.18, -0.34], [0.2, 0.44]],
].map((points) => points.map(([x, y]) => ({ x: x! * HEX_SIZE, y: y! * HEX_SIZE })));

/** Plumes of steam over a vent: 1 to 4, by the power it gives. */
export const plumesOf = (makes: number): number => Math.min(4, Math.max(1, Math.round(makes / 700)));

const middleOf = ({ a, b }: { a: Point; b: Point }): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** The shape of a building, turned counterclockwise like its sides if it has fixed ones. */
const glyphPoints = (kind: StructureKind, facing = 0): Point[] => {
  const [cos, sin] = [Math.cos((facing * Math.PI) / 3), Math.sin((facing * Math.PI) / 3)];
  return GLYPHS[kind].map(([x, y]) => ({ x: (x * cos + y * sin) * HEX_SIZE, y: (y * cos - x * sin) * HEX_SIZE }));
};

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
/** From this zoom on, names, numbers and badges stay as large as they are, so that they do not cover the art. */
const MARK_ZOOM = 3;
/** Parts of pictures and the light on corridors move only from this zoom on. */
export const MOTION_ZOOM = 1;
/** Nothing moves by itself while the map does, nor right after. */
const MOTION_REST_MS = 150;
const MOTION_REACH: Size = { width: HEX_SIZE, height: HEX_SIZE };
/** Where the light on a piece of a corridor shows, step by step, as shares of the way through it. */
const LIGHT_AT = [0.2, 0.5, 0.8] as const;
/** Game ticks for each step of the light. */
const LIGHT_TICKS = 3;
/** A picture of a building that is only ordered. */
const GHOST_ALPHA = 0.55;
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
  /** The hex under the mouse, and where the mouse is on the canvas, at most once per frame. Null once it left or drags the map. */
  onHover(hex: Axial | null, at: Point): void;
  /** Right click. */
  onCancel(): void;
  /** A drag with the left button of a mouse begins on this hex. True takes it, so that the map stays where it is. */
  onGrab(hex: Axial): boolean;
  /** The hex under the mouse during a drag that was taken. */
  onDrag(hex: Axial, at: Point): void;
  onDrop(isDone: boolean): void;
  /** After every frame that was drawn. For the timing readout only. */
  onFrame?(times: FrameTimes): void;
}

/** Milliseconds of script in one frame. */
export interface FrameTimes {
  /** Moving and painting the map. */
  readonly map: number;
  /** Finding the hex under the mouse, its tooltip, hover and ghosts. */
  readonly overlay: number;
}

export interface Renderer {
  /** Cheap to call after every tick: it redraws only if something visible changed. */
  setState(state: SimState): void;
  setSelection(selection: Selection): void;
  /** Drawn on a layer of its own, so the map is not redrawn. */
  setHover(hover: Hover | null): void;
  /** What is about to be ordered: the jobs of this state from an id on. Also on the layer above the map.
   * With `turning`, the state is what turning that building leads to, and the map shows what changes. */
  setGhost(state: SimState | null, fromId: number, turning?: number): void;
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
  /** A source of power that the player can see, also through the fog if it is a landmark (D58). */
  readonly source: DepositDef['source'];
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
        source: (known.kind === 'known' ? known.deposit : known.kind === 'fog' ? known.landmark : undefined)?.source,
        borders: around.flatMap((n, i) => (isClaimed(map, n) ? [] : [EDGES[i]!])),
      };
    }),
  );
};

/** The jobs that show on the map, as far as they are drawn. Their progress is not. */
const jobsLook = (state: SimState, fromId = 0): string =>
  JSON.stringify(openJobs(state).filter((j) => j.id >= fromId).map((j) => [
    j.id, j.type, j.staged,
    j.type === 'link' ? [j.from, j.to] : j.type === 'upgrade' ? j.corridor : 'hex' in j ? j.hex : 0,
    j.type === 'build' ? [j.kind, j.facing] : j.type === 'lay' ? [j.in, j.out, j.channel] : j.type === 'relocate' ? j.structure : 0,
  ]));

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

/** How long the wheel or a pinch rests before the map is painted sharp at its new size. */
const ZOOM_REST_MS = 120;
/** Half the size of the picture of a bot, in world units. */
const BOT_REACH = HEX_SIZE * 1.25;

/**
 * Draws only when something changed. The map is a stack of layers larger than the screen, so moving
 * the camera moves them and paints no more than the strips that come into sight (D52).
 */
export function createRenderer(
  canvas: HTMLCanvasElement,
  events: MapEvents,
  { theme = DEFAULT_THEME, art }: { readonly theme?: Theme; readonly art?: ArtManifest } = {},
): Renderer {
  // The canvas of the page takes the input. What is drawn lies above it.
  const stack = document.createElement('div');
  Object.assign(stack.style, {
    position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none', contain: 'strict', background: theme.background,
  });
  canvas.after(stack);
  /** The layer that is being drawn, its zoom, and what of it is due. */
  let ctx: CanvasRenderingContext2D;
  let zoom = 1;
  let within: Within = () => true;
  const ports = createPortCache();

  let camera: Camera = HOME;
  let state: SimState | undefined;
  let cells: readonly Cell[] = [];
  /** Goes up whenever a building, a corridor or a piece is added, moved, turned or removed. */
  let layout = 0;
  let selection: Selection = { hex: null, targets: [], claiming: false, rings: false };
  let frontier: Frontier | undefined;
  /** Drawn bot positions. They glide after the sim, which only moves ten times a second. */
  let botsAt: Point[] = [];
  let debugCoords = false;
  let lens: Lens = null;
  let drift: Drift | undefined;
  let view = { width: 0, height: 0 };
  let ratio = 1;
  let frame = 0;
  let zoomedAt = -Infinity;
  let zoomTimer: ReturnType<typeof setTimeout> | undefined;
  let hover: Hover | null = null;
  let ghost: { readonly state: SimState; readonly fromId: number; readonly turning: number | undefined; readonly look: string } | null = null;
  let pointer: Point | null = null;
  /** The mouse or the map moved since the hex under the mouse was last looked up. */
  let isHoverDue = false;

  /** Draws on a layer with the functions below. */
  const layer = (draw: (current: SimState, detail: boolean, px: number) => void, options?: Parameters<typeof createLayer>[2]): Layer =>
    createLayer(stack, (context, layerZoom, isWithin) => {
      if (!state) return;
      [ctx, zoom, within] = [context, layerZoom, isWithin];
      draw(state, zoom >= DETAIL_ZOOM, 1 / zoom);
    }, options);
  const land = layer(drawLand, { background: theme.background });
  const flows = layer(drawFlows);
  // Parts that move are above the pictures of buildings and below the marks. So a mark is never covered,
  // and what moves repaints neither of them. While nothing moves, the layer costs nothing.
  const moving = layer(drawMoving, { isEmpty: () => !hasMoving, reach: MOTION_REACH });
  // Pictures fill their hex, so a robot at a building is above them.
  const botStack = document.createElement('div');
  stack.append(botStack);
  const buildings = layer(drawBuildings);
  // Hover and ghosts change with every move of the mouse, so they have a layer above the map.
  const overlay = layer(drawOverlay, { isEmpty: () => !hover && !ghost });
  const layers = [land, flows, moving, buildings, overlay];
  /** The layer that gets its turn first, so that none has to wait for long. */
  let turn = 0;
  const arrow = document.createElement('canvas');
  Object.assign(arrow.style, { position: 'absolute', left: '0', top: '42%' });
  arrow.hidden = true;
  stack.append(arrow);

  const invalidate = () => {
    frame ||= requestAnimationFrame(draw);
  };
  const sprites = createSprites(() => {
    for (const each of [flows, moving, buildings, overlay]) each.changeAll();
    for (const picture of botPictures) picture.look = '';
    invalidate();
  });
  /** Whether a sprite can be drawn, with all its parts. */
  const isReady = (sprite: Sprite): boolean => filesOf(sprite).map((src) => sprites.has(src)).every(Boolean);

  /** The game tick that moving parts show. It stops while the map moves. */
  let motionTick = 0;
  let movedAt = -Infinity;
  /** Whether any building has a part that moves now, or a corridor has a light on it. */
  let hasMoving = false;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  const hexUnder = (point: Point) => worldToHex(screenToWorld(camera, view, point));
  let isDragging = false;
  const reportHover = () => {
    if (!isHoverDue) return;
    isHoverDue = false;
    if (pointer) events[isDragging ? 'onDrag' : 'onHover'](hexUnder(pointer), pointer);
  };
  const setCamera = (next: Camera) => {
    if (next.zoom !== camera.zoom) {
      zoomedAt = performance.now();
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(invalidate, ZOOM_REST_MS);
    }
    camera = next;
    movedAt = performance.now();
    // The map moved under a mouse that stands still.
    isHoverDue = pointer !== null;
    invalidate();
  };

  function resize() {
    view = { width: canvas.clientWidth, height: canvas.clientHeight };
    ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO);
    for (const each of layers) each.resize(view, ratio);
    drawDrift();
    invalidate();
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

  function drawLand(_: SimState, detail: boolean, px: number) {
    const visible = cells.filter((c) => within(c.center));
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
    drawSources(visible, detail);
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

  /** Steam over a crack for a heat vent, with more plumes the more power it gives, and crystals for a seam. */
  function drawSources(visible: readonly Cell[], detail: boolean) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const { center: { x, y }, source, ground } of visible) {
      if (!source) continue;
      if (source.tap === 'seam') {
        // Under the fog only the glow and the crystals show, never the terrain.
        tracePolygon({ x, y }, HEX_CORNERS, 0.92);
        ctx.fillStyle = theme.seam;
        ctx.globalAlpha = ground === 'fog' ? 0.2 : 0.28;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = theme.background;
        ctx.lineWidth = 1.5;
        for (const crystal of CRYSTALS) {
          tracePolygon({ x, y }, crystal);
          ctx.fill();
          ctx.stroke();
        }
        continue;
      }
      ctx.beginPath();
      ctx.ellipse(x, y + HEX_SIZE * 0.42, HEX_SIZE * 0.46, HEX_SIZE * 0.14, 0, 0, 2 * Math.PI);
      ctx.fillStyle = theme.vent.crack;
      ctx.fill();
      const plumes = plumesOf(source.makes);
      ctx.beginPath();
      for (let i = 0; i < plumes; i++) {
        const [px, top] = [x + (i - (plumes - 1) / 2) * 11, y - 14];
        ctx.moveTo(px, y + 12);
        ctx.bezierCurveTo(px + 8, y + 3, px - 8, y - 5, px, top);
      }
      ctx.strokeStyle = theme.vent.steam;
      ctx.lineWidth = detail ? 3.5 : 5;
      ctx.stroke();
    }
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
        if (!within({ x, y })) continue;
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
        if (!within({ x, y })) continue;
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
  function drawEcology(current: SimState, detail: boolean) {
    for (const { hex, center, ground } of cells) {
      if (ground === 'fog' || !within(center)) continue;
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

  /** One arrow at the left edge of the screen, in screen pixels. It has a small canvas of its own. */
  function drawDrift() {
    arrow.hidden = lens !== 'ecology' || !drift;
    if (!drift || arrow.hidden) return;
    const [width, height] = [80, 100];
    arrow.width = Math.round(width * ratio);
    arrow.height = Math.round(height * ratio);
    Object.assign(arrow.style, { width: `${width}px`, height: `${height}px`, marginTop: `${-height / 2}px` });
    ctx = arrow.getContext('2d')!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const to = hexToWorld(DIRECTIONS[drift.direction]!);
    const [x, y] = [width / 2, height / 2];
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

  /**
   * What each grid reaches and its wires. They follow from where buildings stand and what is explored,
   * so they are worked out again only when that changes. `packed` buildings are not part of a grid.
   */
  const ringsOf = remember((_layout: number, _packed: string, map: SimState['map'], isAll: boolean, at: string) =>
    reportsOf(state!.structures).map(({ grid }) => {
      const nodes = grid.nodes.filter((n) => isAll || hexKey(n.hex) === at);
      return nodes.length > 0 ? powerRing(nodes, (hex) => isSeen(map, hex)) : [];
    }));
  const packedIds = ({ structures }: SimState): string => structures.filter((s) => s.status === 'packed').map((s) => s.id).join();
  const showsAllRings = () => lens === 'power' || selection.rings;

  /** What pylons and Crystal Focuses reach: all of them on the power lens or for a new building, else only the selected one. */
  function drawRings(current: SimState, px: number) {
    const rings = ringsOf(layout, packedIds(current), current.map, showsAllRings(), selection.hex ? hexKey(selection.hex) : '');
    reportsOf(current.structures).forEach((report, i) => drawRing(rings[i]!, isShort(report) ? theme.powerShort : theme.power, px));
  }

  function drawRing(whole: readonly RingHex[], color: string, px: number) {
    const ring = whole.filter(({ hex }) => within(hexToWorld(hex)));
    if (ring.length === 0) return;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * px;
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

  const wiresOf = remember(powerWires);

  /** Overhead wires hang a little, so they never look like a corridor. */
  function drawWires({ structures }: SimState, px: number) {
    ctx.globalAlpha = lens === null || lens === 'power' ? 1 : FADED;
    ctx.lineWidth = (lens === 'power' ? 2.5 : 1.5) * px;
    ctx.lineCap = 'round';
    for (const { from, to, live, short } of wiresOf(structures)) {
      const [a, b] = [hexToWorld(from), hexToWorld(to)];
      // A wire spans a few hexes, so part of it can be due while neither end is.
      if (![0, 0.25, 0.5, 0.75, 1].some((t) => within({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }))) continue;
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
    const [from, to] = [corridor.from, corridor.to].map((id) => ports.site(current, id));
    const [start, end] = [hexToWorld(from!.hex), hexToWorld(to!.hex)];
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const endAt = ({ id, kind }: Structure, center: Point, sign: 1 | -1): Point => {
      if (!hasPorts(kind)) {
        return { x: center.x + sign * Math.cos(angle) * END_GAP, y: center.y + sign * Math.sin(angle) * END_GAP };
      }
      const edge = edgeMiddle(ports.of(current, id).byCorridor.get(corridor.id)!);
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
  function strokeCorridor(trace: () => void, channel: ChannelId, tier: number, color: string, px: number, share = 1): number {
    const width = (2 + 2 * tier) * px * share;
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
      /** A point on the way, as a share of it, and where it heads there. */
      along(t: number): { at: Point; angle: number } {
        const on = (from: number, by: number, to: number) => (1 - t) ** 2 * from + 2 * t * (1 - t) * by + t ** 2 * to;
        const slope = (from: number, by: number, to: number) => (1 - t) * (by - from) + t * (to - by);
        return {
          at: { x: on(a.x, center.x, b.x), y: on(a.y, center.y, b.y) },
          angle: Math.atan2(slope(a.y, center.y, b.y), slope(a.x, center.x, b.x)),
        };
      },
      trace() {
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(center.x, center.y, b.x, b.y);
      },
    };
  }

  /** Lines, and whether one that joins nothing has a problem to show. Both follow from what lies and stands where. */
  const knownLines = remember((_layout: number) => linesOf(state!).map((line) => ({ line, isBroken: lineProblem(state!, line) !== undefined })));

  /** Pieces of longer corridors (D42). A ring marks each end that leads nowhere, so a gap is easy to find. */
  function drawPieces(current: SimState, px: number) {
    const corridorOf = new Map(current.corridors.flatMap((c) => c.pieces.map((id) => [id, c] as const)));
    for (const { line, isBroken } of knownLines(layout)) {
      const { pieces, channel } = line;
      if (!pieces.some((p) => within(hexToWorld(p.hex)))) continue;
      const status = corridorOf.get(pieces[0]!.id)?.status;
      ctx.globalAlpha = showsFlow(channel, status, lens) ? 1 : FADED;
      const color = theme.corridor[status ?? 'idle'];
      const ways = pieces.map((p) => pieceWay(p.hex, p));
      ways.forEach((way, i) => {
        const center = hexToWorld(pieces[i]!.hex);
        if (!within(center)) return;
        // On a picture of a channel the line is thinner, so that its walls show.
        const hasPicture = drawChannel(pieces[i]!, pieces[i]!.tier, center);
        const width = strokeCorridor(way.trace, channel, pieces[i]!.tier, color, px, hasPicture ? 0.6 : 1);
        drawDart(way.middle, way.angle, Math.min(width + 5 * px, HEX_SIZE * 0.3), color, px);
      });
      if (line.isRing || corridorOf.has(pieces[0]!.id) || !isBroken) continue;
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

  /** The walls of a channel. False if there is no picture of it. */
  function drawChannel(bend: Bend, tier: number, center: Point): boolean {
    const piece = channelPiece([bend.in, bend.out]);
    const sprite = piece && art?.channels[tier]?.[piece.shape];
    if (!sprite || zoom < DETAIL_ZOOM || !isReady(sprite)) return false;
    drawSprite(sprite, center, { isUnderLens: lens !== null, turns: piece.turns });
    return true;
  }

  /** Links between buildings side by side. Cargo itself is never drawn. */
  function drawCorridors(current: SimState, px: number) {
    for (const corridor of current.corridors) {
      if (corridor.pieces.length > 0 || !within(corridorAt(current, corridor))) continue;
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

  /** Where a corridor counts as drawn: between two buildings side by side, or on the piece in its middle. */
  function corridorAt(current: SimState, { from, to, pieces }: Corridor): Point {
    const hexOf = (id: number) => hexToWorld(ports.site(current, id).hex);
    if (pieces.length === 0) return middleOf({ a: hexOf(from), b: hexOf(to) });
    const id = pieces[Math.floor(pieces.length / 2)];
    return hexToWorld(current.pieces.find((p) => p.id === id)!.hex);
  }

  /** Drawn last, so that no structure hides a number. */
  function drawFlowLabels(current: SimState) {
    for (const corridor of current.corridors) {
      const { from, to, channel, tier, status, flow } = corridor;
      if (status === 'idle' || !showsFlow(channel, status, lens) || !within(corridorAt(current, corridor))) continue;
      const rate = `${flowPrefix(channel)}${shownFlow(flow)}/${CORRIDOR_TIERS[tier]!.capacity / 1000}`;
      if (corridor.pieces.length > 0) {
        const id = corridor.pieces[Math.floor(corridor.pieces.length / 2)];
        const piece = current.pieces.find((p) => p.id === id)!;
        const at = pieceWay(piece.hex, piece).middle;
        text(rate, at.x, at.y - 13 * markScale(), 8 * markScale(), theme.corridor[status]);
        continue;
      }
      const ends = portEnds(current, corridor);
      const middle = middleOf(ends);
      const side = sideStep(current, corridor, ends.a, ends.b);
      const back = current.corridors.find((c) => c.from === to && c.to === from && c.pieces.length === 0);
      // A corridor that runs the other way is close by: each label stays on the far side of its own.
      const away = back ? middle.y - middleOf(portEnds(current, back)).y : 0;
      const isUpright = Math.abs(ends.a.x - ends.b.x) < 1;
      if (isUpright) {
        // Beside the arrow, between the name of the upper building and the badge of the lower one.
        const isLeft = side.x ? side.x < 0 : back !== undefined && middle.x < middleOf(portEnds(current, back)).x;
        text(rate, middle.x + (isLeft ? -22 : 22) * markScale(), middle.y + 4 * markScale(), 8 * markScale(), theme.corridor[status]);
        continue;
      }
      const labelStep = side.y ? side.y * 2.2 : away > 1 ? 12 : -13;
      text(rate, middle.x + side.x * 2, middle.y + labelStep, 8 * markScale(), theme.corridor[status]);
    }
  }

  /** Copies a picture onto whole pixels of the layer, so that it stays sharp and fits what was painted before. */
  function drawSprite({ src, size }: Sprite, center: Point, look: Look) {
    const { a: scale, e, f } = ctx.getTransform();
    const side = Math.round(size * HEX_SIZE * scale);
    if (side === 0) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(sprites.get(src, side, side, look), Math.round(e + center.x * scale - side / 2), Math.round(f + center.y * scale - side / 2));
    ctx.restore();
  }

  /** One frame of the part of a picture that moves. */
  function drawMotion({ size, motion }: Sprite, center: Point, look: Look, frame: number) {
    if (!motion) return;
    const { a: scale, e, f } = ctx.getTransform();
    const side = Math.round(size * HEX_SIZE * scale);
    const [left, top, width, height] = motion.box.map((share) => Math.round(share * side)) as [number, number, number, number];
    if (width === 0 || height === 0) return;
    // A picture turns around its middle, and its moving part goes round with it.
    const strip = sprites.get(motion.src, width, height, look, motion.frames);
    const [cellWidth, cellHeight] = [strip.width / motion.frames, strip.height];
    const angle = ((look.turns ?? 0) * -Math.PI) / 3;
    const [x, y] = [left + width / 2 - side / 2, top + height / 2 - side / 2];
    const at = { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) };
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(
      strip, frame * cellWidth, 0, cellWidth, cellHeight,
      Math.round(e + center.x * scale - side / 2) + Math.round(side / 2 + at.x - cellWidth / 2),
      Math.round(f + center.y * scale - side / 2) + Math.round(side / 2 + at.y - cellHeight / 2), cellWidth, cellHeight,
    );
    ctx.restore();
  }

  /** The picture of a building, how it is toned and its state. Undefined where its shape is drawn: without art, and in the overview. */
  function pictureOf({ kind, facing }: Pick<Structure, 'kind' | 'facing'>, state: ArtState, detail: boolean): { sprite: Sprite; look: Look } | undefined {
    // Buildings have no tiers in the game yet, so it is always the first.
    const found = detail ? spriteOf(art?.buildings[kind] ?? null, 0, state) : undefined;
    if (!found || !isReady(found.sprite)) return undefined;
    return { sprite: found.sprite, look: { state: found.isOwn ? undefined : state, isUnderLens: lens !== null, turns: canRotate(kind) ? facing : 0 } };
  }

  function drawStructure({ kind, facing }: Pick<Structure, 'kind' | 'facing'>, center: Point, detail: boolean) {
    tracePolygon(center, glyphPoints(kind, facing), detail ? 1 : 1.25);
    ctx.fillStyle = theme.structure;
    ctx.strokeStyle = theme.structureOutline;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fill();
  }

  /**
   * An arrow on every side that is IN or OUT, from what its corridors do now (D61). Where goods flow
   * it is large with a bright rim, with an idle corridor it is filled, and on a side that is free it
   * is only an outline. Where nothing could join there is none. A side that the player forced has a bar.
   */
  function drawPorts(views: readonly (PortView | null)[], live: ReadonlySet<number>, forced: Sides, center: Point, detail: boolean) {
    const alpha = ctx.globalAlpha;
    views.forEach((view, i) => {
      if (!view || !(view.isOpen || forced[i])) return;
      const { way, links } = view;
      const isLive = links.some((id) => id !== undefined && live.has(id));
      const size = HEX_SIZE * (detail ? 0.12 : 0.2) * (isLive ? 1.25 : 1);
      const edge = edgeMiddle(i);
      const turn = way === 'in' ? -1 : 1;
      ctx.save();
      ctx.globalAlpha = links.length > 0 ? alpha : alpha * 0.6;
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
      ctx.lineJoin = 'round';
      if (isLive) {
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = theme.corridor.flowing;
        ctx.lineWidth = 2.5;
      } else if (links.length === 0) {
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.strokeStyle = theme.port[way];
        ctx.lineWidth = 1.2;
      }
      ctx.stroke();
      if (links.length > 0) ctx.fill();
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

  /** Buildings without anything on them: a picture with its own hex, or a shape. */
  function drawBodies(current: SimState, detail: boolean) {
    for (const structure of current.structures) {
      const center = hexToWorld(structure.hex);
      if (!within(center)) continue;
      const isOn = isShown(structure, lens);
      const picture = pictureOf(structure, artState(structure), detail);
      ctx.globalAlpha = isOn ? 1 : FADED;
      if (picture) {
        drawSprite(picture.sprite, center, picture.look);
        if (!moves(structure, zoom)) drawMotion(picture.sprite, center, picture.look, 0);
      }
      // A picture fills its hex, so the colour of the lens goes over it.
      if (lens === 'blockers' && isOn) {
        tracePolygon(center, HEX_CORNERS, 0.94);
        ctx.globalAlpha = 0.3;
        ctx.fillStyle = theme.warning;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (!picture) drawStructure(structure, center, detail);
    }
    ctx.globalAlpha = 1;
  }

  /** Whether parts may move now: close enough, and the player did not ask for less of it. */
  const allowsMotion = (at: number) => at >= MOTION_ZOOM && !calm.matches;

  /** Whether the part of a building that can move is drawn on its layer, and not with the rest of it. */
  const moves = (structure: Structure, at: number): boolean => isMoving(structure) && allowsMotion(at);

  /** The step of the light on corridors where goods flow, or null where there is none. */
  const lightOf = (status: CorridorStatus | undefined, channel: ChannelId, at: number): number | null =>
    ((status === 'flowing' || status === 'limited') && allowsMotion(at) && showsFlow(channel, status, lens)
      ? Math.floor(motionTick / LIGHT_TICKS) % LIGHT_AT.length : null);

  /** Arms and rollers, and a light that shows the way goods flow. Goods themselves are never drawn. */
  function drawMoving(current: SimState, detail: boolean, px: number) {
    if (!allowsMotion(zoom)) return;
    for (const structure of current.structures) {
      const center = hexToWorld(structure.hex);
      if (!moves(structure, zoom) || !within(center)) continue;
      const state = artState(structure);
      const picture = pictureOf(structure, state, detail);
      if (!picture?.sprite.motion) continue;
      ctx.globalAlpha = isShown(structure, lens) ? 1 : FADED;
      drawMotion(picture.sprite, center, picture.look, frameAt(picture.sprite.motion, motionTick, state));
    }
    ctx.globalAlpha = 1;
    const pieceOf = piecesById(current.pieces);
    for (const { status, channel, pieces } of current.corridors) {
      const light = lightOf(status, channel, zoom);
      if (light === null) continue;
      for (const id of pieces) {
        const piece = pieceOf.get(id)!;
        if (!within(hexToWorld(piece.hex))) continue;
        const { at, angle } = pieceWay(piece.hex, piece).along(LIGHT_AT[light]!);
        drawDart(at, angle, HEX_SIZE * 0.13, theme.selection, px);
      }
    }
  }

  const piecesById = remember((pieces: SimState['pieces']) => new Map(pieces.map((p) => [p.id, p])));

  /** The corridors where goods flow now. */
  const liveCorridors = remember((corridors: SimState['corridors']): ReadonlySet<number> =>
    new Set(corridors.flatMap((c) => (c.status === 'flowing' || c.status === 'limited' ? [c.id] : []))));
  const NOTHING_LIVE: ReadonlySet<number> = new Set();

  /** Ports, names, numbers and badges of buildings. */
  function drawStructures(current: SimState, detail: boolean) {
    const shares = shortShares(current.structures);
    for (const structure of current.structures) {
      const { id, hex, kind, status, venting, stores, cutOff, forced } = structure;
      const center = hexToWorld(hex);
      if (!within(center)) continue;
      ctx.globalAlpha = isShown(structure, lens) ? 1 : FADED;
      if (hasPorts(kind)) {
        drawPorts(ports.views(current, id), liveCorridors(current.corridors), forced, center, detail);
      }
      if (detail) text(structureDef(kind).label, center.x, center.y + HEX_SIZE * (0.76 - 0.1 * markScale()), 6.5 * markScale());
      // What a yard stores, so that a route can be read off the map.
      if (detail && stores) text(resourceDef(stores).label, center.x, center.y, 8 * markScale());
      const share = shares.get(id);
      const speed = lens === 'throughput' ? shownSpeed(structure) : null;
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.scale(markScale(), markScale());
      if (speed !== null) drawSpeed(speed, { x: 0, y: 0 }, detail);
      else if (share !== undefined) drawShortage(share, { x: 0, y: 0 }, detail);
      ctx.restore();
      if (status === 'off-grid') drawBadge(BLOCKER_MARKS.unpowered, theme.structure, center, -1, detail);
      const badge = venting ? BADGES['waste-full'] : cutOff ? CUT_BADGE : BADGES[status];
      if (badge) drawBadge(badge, venting || cutOff ? theme.warning : theme.structure, center, 1, detail);
    }
    ctx.globalAlpha = 1;
  }

  /** Power on the left (-1), everything else on the right (1). */
  function drawBadge(badge: string, color: string, { x, y }: Point, side: 1 | -1, detail: boolean) {
    // A smaller one has room closer to the edge.
    const out = 1.3 - 0.3 * markScale();
    const at = { x: x + side * HEX_SIZE * 0.5 * out, y: y - HEX_SIZE * 0.4 * out };
    ctx.beginPath();
    const scale = (lens === 'blockers' && detail ? 1.4 : 1) * markScale();
    ctx.arc(at.x, at.y, detail ? 7 * scale : 12, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.strokeStyle = theme.structureOutline;
    ctx.lineWidth = 1.5 * markScale();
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
      const site =
        job.type === 'build' ? job
        : job.type === 'relocate' ? siteById(current, job.structure, jobs)!
        : undefined;
      const picture = site && pictureOf(site, 'working', detail);
      if (picture && within(center)) {
        ctx.globalAlpha = GHOST_ALPHA;
        drawSprite(picture.sprite, center, picture.look);
        drawMotion(picture.sprite, center, picture.look, 0);
        ctx.globalAlpha = 1;
      }
      if (site && !picture) tracePolygon(center, glyphPoints(site.kind, site.facing));
      else tracePolygon(center, HEX_CORNERS, 0.8);
      ctx.stroke();
      if (job.type === 'build' && canRotate(job.kind)) {
        ctx.setLineDash([]);
        drawPorts(portViews(current, job.id, jobs), NOTHING_LIVE, [], center, detail);
        ctx.setLineDash([3, 3]);
      }
    }
    ctx.setLineDash([]);
  }

  function drawBot(at: Point, detail: boolean, isLoaded: boolean, sprite?: Sprite) {
    const scale = detail ? 1 : 1.5;
    if (sprite) drawSprite(sprite, at, { isUnderLens: false });
    else drawBotShape(at, scale);
    if (!isLoaded) return;
    // A crate on its back while it carries materials (D31).
    ctx.fillStyle = theme.load;
    ctx.strokeStyle = theme.botOutline;
    ctx.lineWidth = 2 * scale;
    ctx.fillRect(at.x - 4 * scale, at.y - 4 * scale, 8 * scale, 8 * scale);
    ctx.strokeRect(at.x - 4 * scale, at.y - 4 * scale, 8 * scale, 8 * scale);
  }

  function drawBotShape(at: Point, scale: number) {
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
  }

  /**
   * A building as it would stand after a turn, over the one that stands (D61). A cross marks each
   * side that loses its corridor, and a plus each side that gets one.
   */
  function drawTurn(after: SimState, id: number, px: number, detail: boolean) {
    const structure = ports.site(state!, id);
    const site = after.structures.find((s) => s.id === id);
    if (!structure || !site) return;
    const center = hexToWorld(site.hex);
    if (!within(center)) return;
    const { added, dropped } = linkChanges(state!, after, id);
    tracePolygon(center, HEX_CORNERS, 0.97);
    ctx.fillStyle = theme.background;
    ctx.fill();
    const picture = pictureOf(site, 'working', detail);
    if (picture) {
      drawSprite(picture.sprite, center, picture.look);
      drawMotion(picture.sprite, center, picture.look, 0);
    } else drawStructure(site, center, detail);
    tracePolygon(center, HEX_CORNERS, 0.94);
    ctx.strokeStyle = theme.planned;
    ctx.lineWidth = 2 * px;
    ctx.setLineDash([5 * px, 4 * px]);
    ctx.stroke();
    ctx.setLineDash([]);
    const views = portViews(after, id, openJobs(after).filter((j) => !j.staged));
    drawPorts(views, NOTHING_LIVE, site.forced, center, detail);
    const old = portViews(state!, id, openJobs(state!).filter((j) => !j.staged));
    const marks = [
      ...dropped.map((l) => ({ link: l.id, sides: old, sign: '×', color: theme.strain.short })),
      ...added.map((l) => ({ link: l.id, sides: views, sign: '+', color: theme.corridor.flowing })),
    ].map((m) => ({ ...m, side: m.sides.findIndex((v) => v?.links.includes(m.link)) }));
    marks.forEach(({ side, sign, color }, i) => {
      if (side < 0) return;
      const edge = edgeMiddle(side);
      // Several on one side stand next to each other along it.
      const here = marks.filter((m) => m.side === side);
      const step = (here.indexOf(marks[i]!) - (here.length - 1) / 2) * 0.3;
      const radius = HEX_SIZE * (detail ? 0.14 : 0.2);
      const at = { x: center.x + edge.x - edge.y * step, y: center.y + edge.y + edge.x * step };
      ctx.beginPath();
      ctx.arc(at.x, at.y, radius, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.strokeStyle = theme.structureOutline;
      ctx.lineWidth = radius * 0.2;
      ctx.stroke();
      ctx.fill();
      // Drawn as lines, so that it sits right in the middle at any size.
      const arm = radius * 0.5;
      const [a, b] = sign === '+' ? [[arm, 0], [0, arm]] : [[arm * 0.75, arm * 0.75], [arm * 0.75, -arm * 0.75]];
      ctx.beginPath();
      for (const [x, y] of [a, b] as [number, number][]) {
        ctx.moveTo(at.x - x, at.y - y);
        ctx.lineTo(at.x + x, at.y + y);
      }
      ctx.lineWidth = radius * 0.35;
      ctx.lineCap = 'round';
      ctx.stroke();
    });
  }

  function drawOverlay(_: SimState, detail: boolean, px: number) {
    if (ghost?.turning !== undefined) drawTurn(ghost.state, ghost.turning, px, detail);
    else if (ghost) drawJobs(ghost.state, px, detail, ghost.fromId);
    if (!hover) return;
    tracePolygon(hexToWorld(hover.hex), HEX_CORNERS, 0.97);
    ctx.lineWidth = 2 * px;
    ctx.strokeStyle = hover.refused ? theme.strain.short : theme.selection;
    ctx.globalAlpha = hover.refused ? 1 : 0.6;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** Prices would only be in the way of what these lenses show. */
  const showsPrices = () => selection.claiming || !(lens === 'ecology' || lens === 'throughput' || lens === 'blockers');

  /** Everything that is not land and lies below what moves. */
  function drawFlows(current: SimState, detail: boolean, px: number) {
    if (lens === 'ecology') drawEcology(current, detail);
    drawRings(current, px);
    if (frontier && showsPrices()) drawFrontier(frontier, badgeStyle(zoom, DETAIL_ZOOM, selection.claiming), px);
    drawSelection(px);
    drawPieces(current, px);
    drawCorridors(current, px);
    drawWires(current, px);
    drawBodies(current, detail);
  }

  /** The size of a mark, as a share of its size in the world. */
  const markScale = (): number => Math.min(1, MARK_ZOOM / zoom);

  function drawBuildings(current: SimState, detail: boolean, px: number) {
    drawStructures(current, detail);
    drawJobs(current, px, detail);
    if (!detail) return;
    drawFlowLabels(current);
    if (!debugCoords) return;
    for (const { hex, center } of cells) {
      if (within(center)) text(`${hex.q},${hex.r}`, center.x, center.y - HEX_SIZE * 0.68, 6);
    }
  }

  /** How everything of a layer looks, place by place. What does not belong to one hex is in `rest`: any change there paints the whole layer. */
  interface Looks {
    readonly rest: string;
    readonly parts: ReadonlyMap<string, Part>;
  }
  let landLooks: Looks | undefined;
  let flowLooks: Looks | undefined;
  let movingLooks: Looks | undefined;
  let buildingLooks: Looks | undefined;

  const looksOf = (rest: readonly unknown[], parts: Iterable<readonly [string, Point, string]>): Looks => {
    const byId = new Map<string, Part>();
    for (const [id, { x, y }, look] of parts) byId.set(id, { x, y, look });
    return { rest: rest.join('|'), parts: byId };
  };

  const looksOfLand = (): Looks => looksOf([], cells.map(({ hex, center, ground, source, borders }) =>
    [hexKey(hex), center, `${ground} ${source ? `${source.tap} ${source.makes}` : ''} ${borders.map((b) => EDGES.indexOf(b)).join()}`] as const));

  function looksOfFlows(current: SimState): Looks {
    const parts: [string, Point, string][] = [];
    const lineLook = new Map<number, string>();
    for (const c of current.corridors) {
      if (c.pieces.length === 0) parts.push([`c${c.id}`, corridorAt(current, c), `${c.status} ${c.tier}`]);
      else for (const id of c.pieces) lineLook.set(id, c.status);
    }
    for (const s of current.structures) parts.push([`s${s.id}`, hexToWorld(s.hex), `${artState(s)} ${isMoving(s)} ${isShown(s, lens)}`]);
    for (const p of current.pieces) parts.push([`p${p.id}`, hexToWorld(p.hex), `${lineLook.get(p.id) ?? ''} ${p.tier}`]);
    if (frontier && showsPrices()) {
      for (const { hex, eu, strain } of frontier.hexes) parts.push([`e${hexKey(hex)}`, hexToWorld(hex), `${eu} ${strain}`]);
    }
    if (lens === 'ecology') {
      for (const { hex, center, ground } of cells) {
        if (ground !== 'fog') parts.push([`l${hexKey(hex)}`, center, String(ecologyPoints(ecologyAt(current, hex)))]);
      }
    }
    const grids = reportsOf(current.structures).map((r) => `${Number(isShort(r))}${Number(r.used > 0)}`).join();
    return looksOf([layout, packedIds(current), grids], parts);
  }

  /** Only what is on the screen moves. Whatever comes into sight is painted then anyway. */
  function looksOfMoving(current: SimState): Looks {
    if (performance.now() - movedAt > MOTION_REST_MS) motionTick = current.tick;
    const margin = MOTION_REACH.width * camera.zoom;
    const isOnScreen = ({ x, y }: Point) =>
      Math.abs(x - camera.x) * camera.zoom < view.width / 2 + margin && Math.abs(y - camera.y) * camera.zoom < view.height / 2 + margin;
    const parts: [string, Point, string][] = [];
    for (const s of current.structures) {
      if (!moves(s, camera.zoom)) continue;
      const state = artState(s);
      const motion = spriteOf(art?.buildings[s.kind] ?? null, 0, state)?.sprite.motion;
      if (!motion) continue;
      const at = hexToWorld(s.hex);
      parts.push([`s${s.id}`, at, `${state} ${isShown(s, lens)} ${isOnScreen(at) ? frameAt(motion, motionTick, state) : ''}`]);
    }
    const pieceOf = piecesById(current.pieces);
    for (const { status, channel, pieces } of current.corridors) {
      const light = lightOf(status, channel, camera.zoom);
      if (light === null) continue;
      for (const id of pieces) {
        const at = hexToWorld(pieceOf.get(id)!.hex);
        parts.push([`p${id}`, at, isOnScreen(at) ? String(light) : '']);
      }
    }
    hasMoving = parts.length > 0;
    return looksOf([layout], parts);
  }

  /** Stock levels are not drawn, so they are left out. */
  function looksOfBuildings(current: SimState): Looks {
    const shares = shortShares(current.structures);
    const live = liveCorridors(current.corridors);
    // Which corridors flow, at both of their ends. The sides that they use follow from the layout.
    const flowing = new Map<number, string>();
    for (const c of current.corridors) {
      if (live.has(c.id)) for (const end of [c.from, c.to]) flowing.set(end, `${flowing.get(end) ?? ''},${c.id}`);
    }
    const parts: [string, Point, string][] = current.structures.map((s) => [
      `s${s.id}`, hexToWorld(s.hex),
      `${flowing.get(s.id) ?? ''} ${s.status} ${s.venting} ${s.stores} ${s.cutOff} ${shares.get(s.id)} ${lens === 'throughput' ? shownSpeed(s) : ''} ${isShown(s, lens)}`,
    ]);
    for (const c of current.corridors) {
      parts.push([`f${c.id}`, corridorAt(current, c), c.status === 'idle' ? '' : `${c.status} ${c.tier} ${shownFlow(c.flow)}`]);
    }
    return looksOf([layout, jobsLook(current)], parts);
  }

  /** A building that is shown turned: which way, and every corridor around it before and after. */
  function turnLook(after: SimState, id: number): string {
    const { kept, added, dropped } = linkChanges(state!, after, id);
    const ids = [kept, added, dropped].map((links) => links.map((l) => l.id).join()).join('/');
    return `turn ${id} ${after.structures.find((s) => s.id === id)?.facing} ${layout} ${ids}`;
  }

  /** Marks what looks different. Returns the new looks, to compare with the next time. */
  function mark(target: Layer, before: Looks | undefined, after: Looks): Looks {
    if (!before || before.rest !== after.rest) {
      target.changeAll();
      invalidate();
    } else {
      const changed = changedAt(before.parts, after.parts);
      if (changed.length > 0) {
        target.changeAt(changed);
        invalidate();
      }
    }
    return after;
  }

  /** Something other than the state decides how the map looks, such as a lens. */
  function changeMap() {
    for (const each of [flows, moving, buildings]) each.changeAll();
    if (state) {
      flowLooks = looksOfFlows(state);
      movingLooks = looksOfMoving(state);
      buildingLooks = looksOfBuildings(state);
    }
    invalidate();
  }

  const botPictures: { readonly canvas: HTMLCanvasElement; look: string }[] = [];

  /** Moves the bots a bit closer to where they are. They are small pictures, so a walk paints nothing else. */
  function moveBots(current: SimState) {
    botsAt = current.bots.map((bot, i) => {
      const target = botPosition(current, bot);
      const from = botsAt[i];
      if (!from) return target;
      const at = { x: from.x + (target.x - from.x) * 0.3, y: from.y + (target.y - from.y) * 0.3 };
      if (Math.hypot(target.x - at.x, target.y - at.y) < 0.3) return target;
      invalidate();
      return at;
    });
    while (botPictures.length > botsAt.length) botPictures.pop()!.canvas.remove();
    const scale = camera.zoom * ratio;
    // The robot has no tiers in the game yet, so it is always the first.
    const robot = art?.robots[0]?.sprite;
    const sprite = robot && camera.zoom >= DETAIL_ZOOM && isReady(robot) ? robot : undefined;
    const reach = Math.ceil(Math.max(BOT_REACH, ((sprite?.size ?? 0) * HEX_SIZE) / 2) * scale);
    const corner = screenToWorld(camera, view, { x: 0, y: 0 });
    // Rounded like the layers, so that a bot never trembles over the ground.
    const [left, top] = [Math.round(-corner.x * scale), Math.round(-corner.y * scale)];
    botsAt.forEach((at, i) => {
      let picture = botPictures[i];
      if (!picture) {
        picture = { canvas: document.createElement('canvas'), look: '' };
        Object.assign(picture.canvas.style, { position: 'absolute', left: '0', top: '0', willChange: 'transform' });
        botStack.append(picture.canvas);
        botPictures.push(picture);
      }
      const loaded = isLoaded(current.bots[i]);
      const look = `${scale} ${loaded}`;
      if (look !== picture.look) {
        picture.look = look;
        picture.canvas.width = picture.canvas.height = 2 * reach;
        picture.canvas.style.width = picture.canvas.style.height = `${(2 * reach) / ratio}px`;
        ctx = picture.canvas.getContext('2d')!;
        ctx.setTransform(scale, 0, 0, scale, reach, reach);
        drawBot({ x: 0, y: 0 }, camera.zoom >= DETAIL_ZOOM, loaded, sprite);
      }
      picture.canvas.style.transform = `translate(${(left + at.x * scale - reach) / ratio}px, ${(top + at.y * scale - reach) / ratio}px)`;
    });
  }

  /** Paints a layer if it is its turn, and tells whether that took much. */
  function updateLayer(target: Layer, isZooming: boolean, isBusy: boolean): boolean {
    const need = target.needs(camera, isZooming);
    if (need === 'nothing') return false;
    // One large painting per frame. The others can wait, because they are larger than the screen.
    if (need === 'much' && isBusy) {
      invalidate();
      return false;
    }
    target.update(camera, isZooming);
    return need !== 'little';
  }

  function draw() {
    const start = performance.now();
    reportHover();
    frame = 0;
    if (!state || view.width === 0 || view.height === 0) return;
    let overlayMs = performance.now() - start;
    const isZooming = performance.now() - zoomedAt < ZOOM_REST_MS;
    let isBusy = false;
    let next = turn;
    for (let i = 0; i < layers.length; i++) {
      const at = (turn + i) % layers.length;
      const before = performance.now();
      if (updateLayer(layers[at]!, isZooming, isBusy)) {
        isBusy = true;
        next = (at + 1) % layers.length;
      }
      if (layers[at] === overlay) overlayMs += performance.now() - before;
    }
    turn = next;
    for (const each of layers) each.place(camera);
    moveBots(state);
    events.onFrame?.({ map: performance.now() - start - overlayMs, overlay: overlayMs });
  }

  const detachInput = attachCameraInput(canvas, {
    onPan: (dx, dy) => setCamera(pan(camera, dx, dy)),
    onZoom: (anchor, factor) => setCamera(zoomAt(camera, view, anchor, factor)),
    onTap(point) {
      reportHover();
      events.onTap(hexUnder(point));
    },
    onHover(point) {
      const last = pointer;
      pointer = point;
      isHoverDue = point !== null;
      if (point) invalidate();
      else if (last) events.onHover(null, last);
    },
    onCancel() {
      reportHover();
      events.onCancel();
    },
    onGrab(point) {
      reportHover();
      return (isDragging = events.onGrab(hexUnder(point)));
    },
    onDrag(point) {
      pointer = point;
      isHoverDue = true;
      invalidate();
    },
    onDrop(isDone) {
      // Where the mouse let go counts, even if no frame was drawn since.
      reportHover();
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
      frontier = updateFrontier(frontier, next);
      // A loaded save can put the bot anywhere, so it jumps there instead of gliding.
      const jumped = next.bots.some((b, i) => {
        const before = state?.bots[i];
        return !before || distance(b.hex, before.hex) > 1;
      });
      if (jumped) botsAt = [];
      if (!state || !sameLayout(state, next)) layout += 1;
      const botsMoved = next.bots !== state?.bots;
      state = next;
      if (mapChanged) {
        cells = buildCells(next);
        landLooks = mark(land, landLooks, looksOfLand());
        // What a grid reaches ends at the fog.
        if (showsAllRings() || selection.hex) flows.changeAll();
        if (debugCoords) buildings.changeAll();
      }
      flowLooks = mark(flows, flowLooks, looksOfFlows(next));
      movingLooks = mark(moving, movingLooks, looksOfMoving(next));
      buildingLooks = mark(buildings, buildingLooks, looksOfBuildings(next));
      if (botsMoved) invalidate();
    },
    setSelection(next) {
      const same =
        next.claiming === selection.claiming && next.rings === selection.rings &&
        (next.hex && selection.hex ? equals(next.hex, selection.hex) : next.hex === selection.hex) &&
        next.targets.length === selection.targets.length &&
        next.targets.every((t, i) => equals(t, selection.targets[i]!));
      selection = next;
      if (same) return;
      flows.changeAll();
      if (state) flowLooks = looksOfFlows(state);
      invalidate();
    },
    setHover(next) {
      const same = next && hover ? equals(next.hex, hover.hex) && next.refused === hover.refused : next === hover;
      if (same) return;
      overlay.changeAt([hover, next].flatMap((h) => (h ? [hexToWorld(h.hex)] : [])));
      hover = next;
      invalidate();
    },
    setGhost(next, fromId, turning) {
      const look = !next ? '' : turning === undefined ? jobsLook(next, fromId) : turnLook(next, turning);
      if (look === (ghost?.look ?? '')) return;
      ghost = next && { state: next, fromId, turning, look };
      overlay.changeAll();
      invalidate();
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
      drawDrift();
      changeMap();
    },
    setDebugCoords(visible) {
      debugCoords = visible;
      buildings.changeAll();
      invalidate();
    },
    zoomBy: (factor) =>
      setCamera(zoomAt(camera, view, { x: view.width / 2, y: view.height / 2 }, factor)),
    panBy: (dx, dy) => setCamera(pan(camera, dx, dy)),
    recenter: () => setCamera(HOME),
    destroy() {
      cancelAnimationFrame(frame);
      clearTimeout(zoomTimer);
      stack.remove();
      observer.disconnect();
      detachInput();
    },
  };
}
