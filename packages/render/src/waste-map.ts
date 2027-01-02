import { equals, hexKey, neighbors, TILE, wasteland, type Axial } from '@hex/sim';
import type { CarrierArt, RobotArt } from './art.ts';
import { HOME, pan, screenToWorld, worldToScreen, zoomAt, type Camera } from './camera.ts';
import { attachCameraInput } from './input.ts';
import { EDGES, HEX_CORNERS, HEX_SIZE, hexToWorld, worldToHex, type Point } from './layout.ts';
import { createMiteLayer, MITE_FIELDS } from './mite-layer.ts';
import { eachMite, layOut, QUEUE_GAP, type Drawn } from './mite-map.ts';
import { riftOutline, riftShape } from './rift.ts';
import { createSprites } from './sprites.ts';
import { newWalker, passes, strideFrame, walk, type Walker } from './walker.ts';

/** The map of the wasteland (D72): the ground with its finds and buildings on one canvas, and on another what moves. */

const MIN_ZOOM = 0.5;
/** Above and below the land at the start, for the panels there, in pixels. */
const MARGIN = 350;
const SPIRE_SIZE = 6.4;
/** The furthest zoom, however large the base is. */
const FURTHEST = 0.1;
const LINES_ZOOM = 0.25;
/** How dark the fog is right beyond the signal, and where sight ends. */
const FOG = { from: 0.4, to: 0.94 };
/** Of a Stone Track, and how long one slab is, in world units. */
const STONE_WIDTH = 27;
const SLAB = 9;
const UNDER = 9;
/** A loose end stops this far before the edge of its tile, with a small ring in front of it (D93). */
const LOOSE_GAP = 9;
/** The hopper in the wall of a building where a track ends: how wide and deep it is. */
const DOCK = { width: 36, depth: 13 };
/** The chute between a machine and a Stockpile that touches it. */
const CHUTE = { width: 22, depth: 8 };
/** The mouth of an underpass: how wide it is, how long its ramp, and how deep the stone over it, which hides mites that go in or come out. */
const MOUTH = { width: 37, ramp: 24, depth: 8 };
/** Mites are out of sight this far before they are underground. */
const HIDE = 6;
/** Of a Brine Aqueduct and the brine in it, and the gap between two ripples. */
const TROUGH_WIDTH = 19;
const BRINE_WIDTH = 11;
/** Of a Steam Conduit. */
const PIPE_WIDTH = 13;
const RIPPLE = 15;
/** Milliseconds for the shuttle of a loom to go there and back. */
const SLIDE_MS = 1400;
const PICTURE_SIZE = 250 / 116;
/** Of a building two tiles long. Its picture lies between them, with the end where goods go in on the left. */
const LONG_SIZE = 450 / 116;
/** The way that mites walk inside a long machine: two straights with half a circle at each end, in world units. */
const ROUND = { half: (72 / 116) * HEX_SIZE, radius: (38 / 116) * HEX_SIZE };
const ROUND_LENGTH = 4 * ROUND.half + 2 * Math.PI * ROUND.radius;
/** In a machine of one tile a mite walks in a circle of this radius. */
const CIRCLE = (72 / 116) * HEX_SIZE;
/** For a mite at full speed to walk round once, and how far it goes for one turn of its legs. */
const ROUND_MS = 6000;
const PACE = HEX_SIZE * 0.5;
/** Of the mark on a machine that waits, in world units. */
const MARK_SIZE = 13;
const DOWN = Math.PI / 2;
/** How far two Rockies on one tile move apart, each to its side. */
const ELBOW = HEX_SIZE * 0.5;

const COLORS = {
  plan: '#7fc4ec', planPicked: '#d6efff',
  fog: '#0c0e0f', fogLine: '#151a1c', land: '#2a2b28', landLight: '#2f302c', line: '#3a3b36', border: '#7d735c',
  brine: '#1f5256', brineDeep: '#1a464b', shore: '#79b3a5', good: '#8ccf9a', bad: '#e0654f', chosen: '#ffffff', ring: '#f0a040', picked: 'rgb(255 255 255 / 0.55)', ringBack: 'rgb(0 0 0 / 0.55)',
  stone: '#565b57', stoneEdge: '#1c1f1e', arrow: 'rgb(226 205 160 / 0.5)', dock: '#3f484c', dockRim: '#7c8990', dockHole: '#0f1213', trough: '#8a4a32', troughLight: '#b96d49', brineFlow: '#2f8087', ripple: 'rgb(190 240 232 / 0.75)', pipe: '#8a6a3c', pipeLight: '#c79a55', pipeShine: '#ecd09a', steam: 'rgb(255 255 255 / 0.55)', mark: 'rgb(12 14 15 / 0.88)',
  below: 'rgb(226 205 160 / 0.45)', scorched: '#1b1513', place: 'rgb(226 205 160 / 0.75)', lava: ['#7a2413', '#d9501c', '#ffb347'],
};
/** Over a pictured ground. */
const PICTURED = { line: 'rgb(0 0 0 / 0.2)', shore: '#8f8676', wet: '#3b3026' };
/** Sides of a ground picture in pixels. The nearest one that is large enough is drawn. */
const GROUND_SIZES = [256, 512, 1024, 2048];
const FIND_GROUND: Readonly<Partial<Record<wasteland.FindKind, string>>> = { basalt: '#25292b', quartz: '#2e3133', grove: '#2b2a1e', burrow: '#2f2822', rift: '#241e1b' };

/** Pictures of a long building for each of its six directions, because light falls from one side only. */
interface Turned {
  readonly src: readonly string[];
  readonly glow: readonly string[];
}

export interface WasteArt {
  /** Seamless pictures of the ground and of brine, `side` world units wide. Without them both are plain. */
  readonly ground?: { readonly land: string; readonly brine: string; readonly side: number };
  /** Goods as they lie in a Stockpile. The others show their icon. */
  readonly piles?: Readonly<Partial<Record<wasteland.GoodId, string>>>;
  /** Pictures of finds, of which each tile takes one. Rifts and brine are drawn. */
  readonly finds: Readonly<Partial<Record<wasteland.FindKind, readonly string[]>>>;
  readonly clay: string;
  readonly spire: string;
  /** `glow` shows while it works. `part` turns then, or slides from side to side. */
  readonly buildings: Readonly<Record<wasteland.BuildingKind, { readonly src: string; readonly glow?: string; readonly part?: string; readonly slides?: true; readonly turned?: Turned }>>;
  readonly mite: CarrierArt;
  readonly goods: Readonly<Record<wasteland.GoodId, string>>;
  /** Of each Rocky. */
  readonly robots: readonly [RobotArt, RobotArt];
  /** The second Rocky, before it is free. */
  readonly shell: string;
}

/** What the player points at. */
export interface WasteMarks {
  readonly chosen: Axial | null;
  readonly hover: Axial | null;
  readonly ghost: { readonly kind: wasteland.BuildingKind; readonly hex: Axial; readonly facing: number; readonly isGood: boolean } | null;
  /** A track or an aqueduct that is being drawn, from where mites load or brine comes from. */
  /** `pins` are points that the player gave it, `joins` loose ends that a building would be joined to (D93). */
  readonly way: ({ readonly pins: readonly Axial[]; readonly line: wasteland.LineKind; readonly isGood: boolean } & wasteland.Ends & wasteland.Way) | null;
  readonly joins: readonly Axial[];
  /** The tiles of plans that were picked (D95). */
  readonly picked: readonly Axial[];
}

interface Hooks {
  onTap(hex: Axial): void;
  onHover(hex: Axial | null, at: Point): void;
  onRightClick(hex: Axial, at: Point): void;
  /** A drag with the left button begins here. True takes it, so that it does not move the map. */
  onGrab(hex: Axial, at: Point): boolean;
  onDrag(hex: Axial, at: Point): void;
  onDrop(): void;
  /** The map moved or zoomed, or the window has another size. */
  onMove(): void;
}

/** How much of the present job is done, from 0 to 1. Null while Rocky walks or has nothing to do. */
export function progressOf({ rocky, jobs, buildings }: wasteland.State): number | null {
  const job = jobs[0];
  if (job?.type === 'work' && wasteland.goodsIn(job.goods).length === 0) {
    const machine = buildings.find((b) => b.id === job.building)!;
    return (job.done + (machine.recipe === job.recipe ? machine.workedMs / wasteland.recipeDef(job.recipe)!.ms : 0)) / job.count;
  }
  if (!job || rocky.workMs === 0 && job.done === 0) return null;
  // Making by hand has no end that is known, so each piece counts by itself (D91).
  if (job.type === 'craft') return Math.min(1, rocky.workMs / wasteland.jobMs(job));
  return Math.min(1, (job.done + Math.min(1, rocky.workMs / wasteland.jobMs(job))) / ('count' in job ? job.count : 'hexes' in job ? job.hexes.length : 1));
}

const rockiesOf = ({ rocky, other }: wasteland.State): readonly wasteland.Rocky[] => (other ? [rocky, other.rocky] : [rocky]);

/** What holds a machine up: a good that is missing, one that it is full of, or a worker when all else is there. */
function waitOf(state: wasteland.State, building: wasteland.Building): { readonly good: wasteland.GoodId | 'rocky' | 'recipe'; readonly isFull: boolean } | null {
  const status = wasteland.statusNow(state, building);
  const missing = wasteland.missingIn(building)[0];
  if (status === 'needs-recipe') return { good: 'recipe', isFull: false };
  if (status === 'needs-goods') return { good: missing!, isFull: false };
  if (status === 'needs-worker') return missing ? null : { good: state.discoveries.includes('mites') ? 'worker' : 'rocky', isFull: false };
  return status === 'full' ? { good: wasteland.goodsIn(wasteland.recipeDef(building.recipe!)!.gives)[0]![0], isFull: true } : null;
}

/** Where the picture of a building goes: its middle, the way it points, and its size. */
function poseOf(building: Pick<wasteland.Building, 'kind' | 'hex' | 'facing'>): { readonly at: Point; readonly angle: number; readonly size: number } {
  const [a, b] = wasteland.tilesOf(building).map(hexToWorld) as [Point, Point?];
  return b ? { at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, angle: Math.atan2(b.y - a.y, b.x - a.x), size: LONG_SIZE } : { at: a, angle: 0, size: PICTURE_SIZE };
}

/** How long the way round inside a machine is, and a place on it. */
const roundOf = (kind: wasteland.BuildingKind): number => (wasteland.buildingDef(kind).isLong ? ROUND_LENGTH : 2 * Math.PI * CIRCLE);
function onWay(kind: wasteland.BuildingKind, way: number): Point & { readonly angle: number } {
  if (wasteland.buildingDef(kind).isLong) return onRound(way);
  const turn = way / CIRCLE;
  return { x: Math.sin(turn) * CIRCLE, y: -Math.cos(turn) * CIRCLE, angle: turn };
}

/** A place on the way round inside a long machine, which begins in the middle of its left side, seen from where goods go in. */
function onRound(way: number): Point & { readonly angle: number } {
  const { half, radius } = ROUND;
  const turn = Math.PI * radius;
  const rest = ((way % ROUND_LENGTH) + ROUND_LENGTH) % ROUND_LENGTH;
  const isBack = rest >= ROUND_LENGTH / 2;
  const at = rest - (isBack ? ROUND_LENGTH / 2 : 0);
  const bend = Math.max(0, Math.min(1, (at - half) / turn)) * Math.PI;
  const x = at < half ? at : at < half + turn ? half + Math.sin(bend) * radius : 2 * half + turn - at;
  const y = -Math.cos(bend) * radius;
  return isBack ? { x: -x, y: -y, angle: bend + Math.PI } : { x, y, angle: bend };
}

/** How a track or an aqueduct lies: all of it, its stretches above the ground, and its underpasses. */
interface Laid {
  readonly ends: readonly [Axial, Axial];
  readonly loose: wasteland.Ends['loose'];
  readonly whole: Drawn;
  readonly above: readonly { readonly from: number; readonly to: number; readonly drawn: Drawn }[];
  readonly tunnels: readonly { readonly from: number; readonly to: number; readonly mouths: readonly [Mouth, Mouth] }[];
}
/** The middle of the edge where it goes underground, and the way down. */
interface Mouth extends Point {
  readonly angle: number;
}

/** A number for each tile that looks random and never changes. For looks only. */
const pickOf = ({ q, r }: Axial): number => (Math.imul(q + 91, 0x9e3779b1) ^ Math.imul(r + 57, 0x85ebca6b)) >>> 16;

export function createWasteMap(root: HTMLElement, firstArt: WasteArt, hooks: Hooks, stepMs: number) {
  const make = () => {
    const canvas = document.createElement('canvas');
    root.append(canvas);
    return { canvas, ctx: canvas.getContext('2d')! };
  };
  let art = firstArt;
  const still = make();
  const rows = new Map<wasteland.GoodId | null, number>([[null, 0], ...wasteland.GOODS.map(({ id }, i) => [id, i + 1] as const)]);
  const mites = createMiteLayer([art.mite, ...wasteland.GOODS.map(({ id }) => ({ ...art.mite, badge: art.goods[id] }))], (text) => console.warn(text));
  root.append(mites.canvas);
  const moving = make();
  const places: number[] = [];
  let before: ReadonlyMap<number, wasteland.Track> = new Map();
  /** The state one step earlier, for what tracks share with their branches. */
  let beforeAll: wasteland.State | undefined;
  let steppedAt = 0;
  let hadMites = false;
  /** How far the crew of each machine has walked round in it. */
  const rounds = new Map<number, number>();
  const laid = new WeakMap<readonly Axial[], Laid>();
  let camera: Camera = HOME;
  let view = { width: 1, height: 1 };
  let ratio = 1;
  let state: wasteland.State | undefined;
  let marks: WasteMarks = { chosen: null, hover: null, ghost: null, way: null, joins: [], picked: [] };
  /** Of each Rocky, by its id. */
  const walkers = new Map<number, Walker>();
  let isStillStale = true;
  let isMovingStale = true;
  let last = 0;
  const invalidate = () => (isStillStale = isMovingStale = true);
  const sprites = createSprites(invalidate);

  const resize = () => {
    ratio = devicePixelRatio;
    view = { width: root.clientWidth, height: root.clientHeight };
    for (const { canvas } of [still, mites, moving]) {
      [canvas.width, canvas.height] = [Math.round(view.width * ratio), Math.round(view.height * ratio)];
      Object.assign(canvas.style, { width: `${view.width}px`, height: `${view.height}px` });
    }
    invalidate();
  };
  addEventListener('resize', () => {
    resize();
    hooks.onMove();
  });

  /** Far enough out for all that can be seen, within reason. */
  const minZoom = () => Math.max(FURTHEST, Math.min(MIN_ZOOM, view.height / (2 * Math.sqrt(3) * HEX_SIZE * (state ? wasteland.signalOf(state).far : wasteland.LAND_SIDE))));
  const moveCamera = (next: Camera) => {
    // Some of the land always stays in view.
    const limit = HEX_SIZE * 1.6 * (state ? wasteland.signalOf(state).far : wasteland.LAND_SIDE);
    camera = { ...next, x: Math.max(-limit, Math.min(limit, next.x)), y: Math.max(-limit, Math.min(limit, next.y)) };
    invalidate();
    hooks.onMove();
  };
  const hexAt = (point: Point) => worldToHex(screenToWorld(camera, view, point));
  attachCameraInput(root, {
    onPan: (dx, dy) => moveCamera(pan(camera, dx, dy)),
    onZoom: (anchor, factor) => moveCamera(zoomAt(camera, view, anchor, factor, minZoom())),
    onTap: (point) => hooks.onTap(hexAt(point)),
    onHover: (point) => hooks.onHover(point && hexAt(point), point ?? { x: 0, y: 0 }),
    onRightClick: (point) => hooks.onRightClick(hexAt(point), point),
    onGrab: (point) => hooks.onGrab(hexAt(point), point),
    onDrag: (point) => hooks.onDrag(hexAt(point), point),
    onDrop: () => hooks.onDrop(),
  });

  const enter = (ctx: CanvasRenderingContext2D) => {
    const scale = camera.zoom * ratio;
    ctx.setTransform(scale, 0, 0, scale, (view.width / 2 - camera.x * camera.zoom) * ratio, (view.height / 2 - camera.y * camera.zoom) * ratio);
  };
  const outline = (ctx: CanvasRenderingContext2D, { x, y }: Point, size = 1) => {
    HEX_CORNERS.forEach((c, i) => ctx[i === 0 ? 'moveTo' : 'lineTo'](x + c.x * size, y + c.y * size));
    // Not `closePath`: in Chrome it takes longer the more tiles a path holds already, far too long for a screen full of them.
    ctx.lineTo(x + HEX_CORNERS[0]!.x * size, y + HEX_CORNERS[0]!.y * size);
  };
  const polygon = (ctx: CanvasRenderingContext2D, points: readonly Point[], { x, y }: Point) => {
    points.forEach((p, i) => ctx[i === 0 ? 'moveTo' : 'lineTo'](x + p.x, y + p.y));
    ctx.closePath();
  };
  /** A picture around a point, `size` in units of HEX_SIZE. Nothing until it is loaded. */
  const picture = (ctx: CanvasRenderingContext2D, src: string, at: Point, size: number, angle = 0) => {
    if (!sprites.has(src)) return;
    const wide = size * HEX_SIZE;
    const px = Math.max(1, Math.round(wide * camera.zoom * ratio));
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(angle);
    ctx.drawImage(sprites.get(src, px, px, { isUnderLens: false }), -wide / 2, -wide / 2, wide, wide);
    ctx.restore();
  };

  /** A building, or its glow. */
  const drawBuilding = (ctx: CanvasRenderingContext2D, building: Pick<wasteland.Building, 'kind' | 'hex' | 'facing'>, layer: 'src' | 'glow' = 'src') => {
    const { turned, ...one } = art.buildings[building.kind];
    const { at, angle, size } = poseOf(building);
    // Two tiles lie at 30 degrees or any 60 more.
    const src = turned ? turned[layer][(Math.round(angle / (Math.PI / 3) - 0.5) + 6) % 6] : one[layer];
    if (src) picture(ctx, src, at, size, turned ? 0 : angle);
  };
  const patterns = new WeakMap<HTMLCanvasElement, CanvasPattern>();
  /** What the ground is filled with. Undefined until its picture is loaded. */
  const groundOf = (ctx: CanvasRenderingContext2D, which: 'land' | 'brine'): CanvasPattern | undefined => {
    if (!art.ground || !sprites.has(art.ground[which])) return undefined;
    const { side } = art.ground;
    const px = GROUND_SIZES.find((size) => size >= side * camera.zoom * ratio) ?? GROUND_SIZES.at(-1)!;
    const tile = sprites.get(art.ground[which], px, px, { isUnderLens: false });
    const pattern = patterns.get(tile) ?? ctx.createPattern(tile, 'repeat')!;
    patterns.set(tile, pattern);
    pattern.setTransform(new DOMMatrix().scale(side / px));
    return pattern;
  };

  /** How a line lies between the tiles of two buildings. It is worked out once. */
  const lay = (way: wasteland.Way, ends: readonly [Axial, Axial], loose?: wasteland.Ends['loose']): Laid => {
    const known = laid.get(way.hexes);
    // A building that comes to a loose end changes only the end.
    if (known && known.loose === loose && known.ends.every((hex, i) => equals(hex, ends[i]!))) return known;
    const all = [ends[0], ...way.hexes, ends[1]];
    const stretches = wasteland.stretchesOf(way);
    const above = stretches.filter((s) => !s.isUnder).map(({ from, to }) => ({ from, to, drawn: layOut(way.hexes.slice(from, to), [all[from]!, all[to + 1]!]) }));
    const tunnels = stretches.filter((s) => s.isUnder).map(({ from, to }) => {
      const [before, after] = [above.find((s) => s.to === from)!.drawn.path, above.find((s) => s.from === to)!.drawn.path];
      const [down, up] = [before.at(before.length), after.at(0)];
      return { from, to, mouths: [down, { ...up, angle: up.angle + Math.PI }] as const };
    });
    const drawn: Laid = { ends, loose, whole: layOut(way.hexes, ends), above, tunnels };
    laid.set(way.hexes, drawn);
    return drawn;
  };
  /** A branch is laid out from the start of the track that it leaves, because its mites walk all of that way (D92). */
  const laidOf = (state: wasteland.State, track: wasteland.Track): Laid => lay(wasteland.fullWay(state.tracks, track)!, wasteland.endsOf(state, track), wasteland.looseOf(wasteland.teamAt(state, track)[0]!.from.building === wasteland.NOWHERE, track.to.building === wasteland.NOWHERE).loose);
  /** Where the own part of a track begins: for a branch on the tile where it forks. */
  const ownFrom = (state: wasteland.State, track: wasteland.Track): number => (track.trunk ? wasteland.fullWay(state.tracks, track)!.hexes.length - track.hexes.length - 1 : 0);
  const troughOf = (state: wasteland.State, aqueduct: wasteland.Aqueduct): Laid => lay(aqueduct, wasteland.endsOf(state, aqueduct), wasteland.looseOf(aqueduct.from === wasteland.NOWHERE, aqueduct.to === wasteland.NOWHERE).loose);

  const strokeAlong = (ctx: CanvasRenderingContext2D, { path }: Drawn, from: number, to: number, strokes: readonly (readonly [number, string])[]) => {
    ctx.beginPath();
    for (let at = from; at < to + 2; at += 2) {
      const { x, y } = path.at(Math.min(at, to));
      ctx.lineTo(x, y);
    }
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    for (const [width, color] of strokes) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  };
  /** The brick trough of an aqueduct with brine in it. */
  const drawTrough = (ctx: CanvasRenderingContext2D, drawn: Drawn, from: number, to: number) => {
    strokeAlong(ctx, drawn, from, to,
      [[TROUGH_WIDTH + 3, COLORS.stoneEdge], [TROUGH_WIDTH, COLORS.trough], [TROUGH_WIDTH - 3, COLORS.troughLight], [BRINE_WIDTH + 2, COLORS.stoneEdge], [BRINE_WIDTH, COLORS.brineFlow]]);
  };
  /** The closed brass pipe of a conduit. */
  const drawPipe = (ctx: CanvasRenderingContext2D, drawn: Drawn, from: number, to: number) => {
    strokeAlong(ctx, drawn, from, to, [[PIPE_WIDTH + 3, COLORS.stoneEdge], [PIPE_WIDTH, COLORS.pipe], [PIPE_WIDTH - 5, COLORS.pipeLight], [2.5, COLORS.pipeShine]]);
    for (let at = Math.max(from, 0) + HEX_SIZE / 2; at < to; at += HEX_SIZE) strokeAlong(ctx, drawn, at, at + 3, [[PIPE_WIDTH + 5, COLORS.stoneEdge], [PIPE_WIDTH + 2, COLORS.pipe]]);
  };
  /** Ripples that run with the brine, or puffs of steam. */
  const drawRipples = (ctx: CanvasRenderingContext2D, drawn: Drawn, now: number, color: string) => {
    const { length } = drawn.path;
    for (let at = (now / 40) % RIPPLE; at < length; at += RIPPLE) strokeAlong(ctx, drawn, at, Math.min(length, at + 5), [[2.5, color]]);
  };
  /** What lies above the ground of a line, from one of its tiles up to another, and the ramps of its underpasses. */
  const drawLine = (ctx: CanvasRenderingContext2D, line: wasteland.LineKind, { above, tunnels, ...ends }: Laid, first = 0, last = Infinity) => {
    const [before, after] = (['from', 'to'] as const).map((end) => (wasteland.isLooseAt(ends, end) ? -LOOSE_GAP : UNDER)) as [number, number];
    above.forEach(({ from, to, drawn }, i) => {
      const { length } = drawn.path;
      const [start, end] = [first, last].map((tile) => Math.max(0, Math.min(1, (tile - from) / (to - from)))) as [number, number];
      if (end <= start) return;
      // At the buildings it reaches under the hoppers in the walls.
      (line === 'track' ? drawStone : line === 'conduit' ? drawPipe : drawTrough)(ctx, drawn, start === 0 && i === 0 ? -before : start * length, end === 1 && i === above.length - 1 ? length + after : end * length);
    });
    for (const { from, to, mouths } of tunnels) {
      mouths.forEach((mouth, i) => {
        if (i === 0 ? first >= from || last < from : first > to || last <= to) return;
        const width = line === 'track' ? STONE_WIDTH : BRINE_WIDTH;
        ctx.save();
        ctx.translate(mouth.x, mouth.y);
        ctx.rotate(mouth.angle);
        for (let step = 0; step < 6; step++) {
          ctx.fillStyle = `rgb(0 0 0 / ${0.14 * (step + 1)})`;
          ctx.fillRect(-MOUTH.ramp + (step * MOUTH.ramp) / 6, -width / 2, MOUTH.ramp / 6, width);
        }
        ctx.restore();
      });
    }
  };
  /** The stone over the mouths of underpasses. Mites go in below it. */
  const drawMouths = (ctx: CanvasRenderingContext2D, { tunnels }: Laid) => {
    for (const { x, y, angle } of tunnels.flatMap((t) => t.mouths)) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      const { width, depth } = MOUTH;
      for (const [from, to, wide, color] of [[-depth, depth / 2, width, COLORS.stoneEdge], [1.5 - depth, depth / 2 - 1.5, width - 3, COLORS.stone], [1.5 - depth, 4 - depth, width - 3, COLORS.dockRim]] as const) {
        ctx.fillStyle = color;
        ctx.fillRect(from, -wide / 2, to - from, wide);
      }
      ctx.restore();
    }
  };
  /** Where a line runs below the ground. */
  const drawTunnels = (ctx: CanvasRenderingContext2D, { tunnels }: Laid, color: string) => {
    ctx.beginPath();
    for (const { mouths: [a, b] } of tunnels) {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.setLineDash([7, 6]);
    ctx.lineCap = 'butt';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.setLineDash([]);
  };
  /** The stone slabs of a track. Mites walk both ways side by side on them. */
  const drawStone = (ctx: CanvasRenderingContext2D, drawn: Drawn, from: number, to: number) => {
    const { path } = drawn;
    strokeAlong(ctx, drawn, from, to, [[STONE_WIDTH + 3, COLORS.stoneEdge], [STONE_WIDTH, COLORS.stone]]);
    ctx.beginPath();
    const step = path.length / Math.round(path.length / SLAB);
    for (let i = Math.ceil(from / step - 0.01); i * step <= to + 0.01; i++) {
      const { x, y, angle } = path.at(i * step);
      const [nx, ny] = [(-Math.sin(angle) * STONE_WIDTH) / 2, (Math.cos(angle) * STONE_WIDTH) / 2];
      ctx.moveTo(x - nx, y - ny);
      ctx.lineTo(x + nx, y + ny);
    }
    ctx.strokeStyle = COLORS.stoneEdge;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };
  /** Chevrons along the way that full mites walk. */
  const drawWay = (ctx: CanvasRenderingContext2D, { above }: Laid, color: string, first = 0) => {
    ctx.beginPath();
    for (const { from, to, drawn: { path } } of above) for (let at = HEX_SIZE * 0.5; at < path.length; at += HEX_SIZE) {
      if (from + (at / path.length) * (to - from) < first) continue;
      const { x, y, angle } = path.at(at);
      const [cos, sin] = [Math.cos(angle) * 5, Math.sin(angle) * 5];
      ctx.moveTo(x - cos + sin, y - sin - cos);
      ctx.lineTo(x + cos * 0.4, y + sin * 0.4);
      ctx.lineTo(x - cos - sin, y - sin + cos);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  /** How many mites stand in a queue in each underpass, and where they went in. */
  const jamsOf = (state: wasteland.State): readonly (Point & { readonly count: number })[] => {
    // Branches share the underpasses that lead to them.
    const all = new Map<string, Point & { readonly count: number }>();
    for (const jam of state.tracks.flatMap((track) => jamsOn(state, track))) {
      const key = `${Math.round(jam.x)},${Math.round(jam.y)}`;
      all.set(key, { ...jam, count: jam.count + (all.get(key)?.count ?? 0) });
    }
    return [...all.values()];
  };
  const jamsOn = (state: wasteland.State, track: wasteland.Track): readonly (Point & { readonly count: number })[] => {
    const way = wasteland.fullWay(state.tracks, track)!;
    if (way.under.length === 0) return [];
    const ahead = aheadOf(state, track);
    const { whole, tunnels } = laidOf(state, track);
    const end = way.hexes.length * TILE;
    const gap = Math.min((QUEUE_GAP * end) / whole.path.length, end);
    const waiting = (mites: readonly wasteland.TrackMite[], from: number, to: number, before = 0) => mites.filter((m, i) => {
      const at = Math.max(0, end - (i + before) * gap);
      return m.at >= at && at >= from * TILE && at < to * TILE;
    }).length;
    const all = way.hexes.length;
    return tunnels.flatMap(({ from, to, mouths }) => [{ ...mouths[0], count: waiting(track.out, from, to) }, { ...mouths[1], count: waiting(track.back, all - to, all - from, ahead) }]).filter((jam) => jam.count > 0);
  };
  /** Mites that wait at the start in front of those of this track: those of the tracks that come before it. */
  const aheadOf = (state: wasteland.State, track: wasteland.Track): number => {
    if (!track.trunk) return 0;
    const team = wasteland.teamAt(state, track);
    return team.slice(0, team.findIndex((t) => t.id === track.id)).reduce((sum, t) => {
      const end = wasteland.fullWay(state.tracks, t)!.hexes.length * TILE;
      return sum + t.back.filter((m) => m.at >= end).length;
    }, 0);
  };

  /** A quiet mark at each loose end: one can go on there. */
  const drawLoose = (ctx: CanvasRenderingContext2D, { whole: { path }, ...ends }: Laid) => {
    for (const [end, at] of [['from', 3], ['to', path.length - 3]] as const) {
      if (!wasteland.isLooseAt(ends, end)) continue;
      const { x, y } = path.at(at);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, 2 * Math.PI);
      ctx.strokeStyle = COLORS.place;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  };
  /** What lies on the ground (D94): up to three of its goods. */
  const drawHeap = (ctx: CanvasRenderingContext2D, { hex, goods }: wasteland.Heap) => {
    const { x, y } = hexToWorld(hex);
    ctx.beginPath();
    ctx.ellipse(x, y + 4, HEX_SIZE * 0.52, HEX_SIZE * 0.4, 0, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgb(0 0 0 / 0.35)';
    ctx.fill();
    const all = wasteland.goodsIn(goods).slice(0, 3);
    all.forEach(([good], i) => {
      const turn = (i / all.length) * 2 * Math.PI - DOWN;
      const far = all.length === 1 ? 0 : HEX_SIZE * 0.27;
      picture(ctx, art.goods[good], { x: x + Math.cos(turn) * far, y: y + Math.sin(turn) * far }, all.length === 1 ? 0.8 : 0.62);
    });
  };

  /** The hoppers in the walls at both ends of a track. They stand on the tiles of the buildings. */
  const drawDocks = (ctx: CanvasRenderingContext2D, { whole: { path }, ...ends }: Laid) => {
    for (const [end, at, way] of [['from', 0, -1], ['to', path.length, 1]] as const) {
      if (wasteland.isLooseAt(ends, end)) continue;
      const { x, y, angle } = path.at(at);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(way < 0 ? angle + Math.PI : angle);
      const { width, depth } = DOCK;
      for (const [from, to, wide, color] of [[0, depth, width, COLORS.stoneEdge], [1.5, depth - 1.5, width - 3, COLORS.dockRim], [3.5, depth - 1.5, width - 8, COLORS.dock], [0, depth - 5, width - 14, COLORS.dockHole]] as const) {
        ctx.fillStyle = color;
        ctx.fillRect(from, -wide / 2, to - from, wide);
      }
      ctx.restore();
    }
  };

  /** The chute in the wall between a machine and a Stockpile that touches it. Its arrow shows which way goods pass. */
  const drawJoin = (ctx: CanvasRenderingContext2D, { pile, end, way, good }: wasteland.Join) => {
    const [from, to] = (way === 'in' ? [pile.hex, end] : [end, pile.hex]).map(hexToWorld) as [Point, Point];
    ctx.save();
    ctx.translate((from.x + to.x) / 2, (from.y + to.y) / 2);
    ctx.rotate(Math.atan2(to.y - from.y, to.x - from.x));
    if (!good) ctx.globalAlpha = 0.45;
    const { width, depth } = CHUTE;
    for (const [edge, color] of [[0, COLORS.stoneEdge], [1, COLORS.dockRim], [2.5, COLORS.dockHole]] as const) {
      ctx.fillStyle = color;
      ctx.fillRect(edge - depth, edge - width / 2, 2 * (depth - edge), width - 2 * edge);
    }
    if (good) {
      ctx.beginPath();
      ctx.moveTo(-2, -4.5);
      ctx.lineTo(2.5, 0);
      ctx.lineTo(-2, 4.5);
      ctx.strokeStyle = COLORS.place;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  };

  /** What is planned (D95): pale, with a blue line round it. */
  const drawPlan = (ctx: CanvasRenderingContext2D, state: wasteland.State) => {
    if (state.plan.length === 0) return;
    for (const line of wasteland.plannedLines(state)) {
      const drawn = lay(line, [line.from, line.to], line.loose);
      ctx.globalAlpha = 0.55;
      drawLine(ctx, line.type, drawn);
      ctx.globalAlpha = 1;
      drawWay(ctx, drawn, COLORS.plan);
      drawTunnels(ctx, drawn, COLORS.plan);
    }
    ctx.beginPath();
    for (const ghost of state.plan) {
      if (ghost.type !== 'build') continue;
      ctx.globalAlpha = 0.65;
      drawBuilding(ctx, ghost);
      ctx.globalAlpha = 1;
      for (const hex of wasteland.tilesOf(ghost)) outline(ctx, hexToWorld(hex), 0.9);
    }
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = COLORS.plan;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.setLineDash([]);
  };

  function drawStill(state: wasteland.State) {
    const { ctx, canvas } = still;
    const land = wasteland.landOf(state.seed);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.fog;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    enter(ctx);
    const fill = (hexes: readonly Axial[], color: string | CanvasPattern) => {
      ctx.beginPath();
      for (const hex of hexes) outline(ctx, hexToWorld(hex), 1.01);
      ctx.fillStyle = color;
      ctx.fill();
    };

    // Only what is on the screen: the land has no edge (D90).
    const { steps } = wasteland.signalOf(state);
    const [from, to] = [screenToWorld(camera, view, { x: 0, y: 0 }), screenToWorld(camera, view, { x: view.width, y: view.height })];
    /** From far away the lines between tiles are too fine to see. */
    const hasLines = camera.zoom > LINES_ZOOM;
    const seen: Axial[] = [];
    /** Those without signal, by how far they are from it. */
    const dim: Axial[][] = [];
    const finds: wasteland.Find[] = [];
    ctx.beginPath();
    for (let q = worldToHex(from).q - 1; q <= worldToHex(to).q + 1; q++) {
      const first = worldToHex({ x: HEX_SIZE * 1.5 * q, y: from.y }).r - 1;
      for (let r = first; hexToWorld({ q, r }).y < to.y + 2 * HEX_SIZE; r++) {
        const hex = { q, r };
        const past = steps.get(hexKey(hex));
        if (past === undefined) {
          if (hasLines) outline(ctx, hexToWorld(hex));
        } else {
          seen.push(hex);
          if (past > wasteland.SIGNAL.range) (dim[past - wasteland.SIGNAL.range - 1] ??= []).push(hex);
          const kind = land.findAt(hex);
          if (kind) finds.push({ hex, kind });
        }
      }
    }
    ctx.strokeStyle = COLORS.fogLine;
    ctx.lineWidth = 1;
    ctx.stroke();

    const ground = groundOf(ctx, 'land');
    if (ground) fill(seen, ground);
    else {
      fill(seen.filter((h) => pickOf(h) % 2 === 0), COLORS.land);
      fill(seen.filter((h) => pickOf(h) % 2 === 1), COLORS.landLight);
    }
    if (!ground) for (const [kind, color] of Object.entries(FIND_GROUND)) fill(finds.filter((f) => f.kind === kind).map((f) => f.hex), color);
    ctx.beginPath();
    if (hasLines) for (const hex of seen) outline(ctx, hexToWorld(hex));
    ctx.strokeStyle = ground ? PICTURED.line : COLORS.line;
    ctx.stroke();

    const brine = finds.filter((f) => f.kind === 'brine').map((f) => f.hex);
    const isBrine = (hex: Axial) => land.findAt(hex) === 'brine';
    const water = groundOf(ctx, 'brine');
    fill(brine, water ?? COLORS.brine);
    if (!water) fill(brine.filter((h) => neighbors(h).every(isBrine)), COLORS.brineDeep);
    const edges = (hexes: readonly Axial[], isIn: (hex: Axial) => boolean, color: string, width: number) => {
      ctx.beginPath();
      for (const hex of hexes) {
        const { x, y } = hexToWorld(hex);
        neighbors(hex).forEach((n, side) => {
          if (isIn(n)) return;
          const [a, b] = EDGES[side]!;
          ctx.moveTo(x + a.x, y + a.y);
          ctx.lineTo(x + b.x, y + b.y);
        });
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.stroke();
    };
    if (water) for (const [color, width] of [[PICTURED.wet, 11], [PICTURED.shore, 5]] as const) edges(brine, isBrine, color, width);
    else edges(brine, isBrine, COLORS.shore, 2.5);

    const rift = finds.filter((f) => f.kind === 'rift').map((f) => f.hex);
    const shapes = rift.map((hex) => ({
      at: hexToWorld(hex),
      shape: riftShape(hex, neighbors(hex).flatMap((n, side) => (land.findAt(n) === 'rift' ? [side] : [])).slice(0, 2)),
    }));
    for (const [width, color] of [[2.1, COLORS.scorched], [1.25, COLORS.lava[0]!], [0.85, COLORS.lava[1]!], [0.4, COLORS.lava[2]!]] as const) {
      ctx.beginPath();
      for (const { at, shape } of shapes) polygon(ctx, riftOutline(shape, width), at);
      ctx.fillStyle = color;
      ctx.fill();
    }

    for (const { hex, kind } of finds) {
      const choices = art.finds[kind];
      if (choices && !wasteland.buildingAt(state, hex)) picture(ctx, choices[pickOf(hex) % choices.length]!, hexToWorld(hex), PICTURE_SIZE);
    }
    const shore = new Map(brine.flatMap(neighbors).map((hex) => [hexKey(hex), hex]));
    for (const hex of shore.values()) {
      if (wasteland.gatherable(land, hex).includes('clay') && !wasteland.buildingAt(state, hex)) picture(ctx, art.clay, hexToWorld(hex), PICTURE_SIZE, (pickOf(hex) % 6) * (Math.PI / 3));
    }
    // Soft fog: dimmer with each tile beyond the signal. What was built there still shows.
    dim.forEach((hexes, i) => {
      ctx.globalAlpha = FOG.from + ((FOG.to - FOG.from) * i) / (wasteland.SIGNAL.sight - 1);
      fill(hexes, COLORS.fog);
    });
    ctx.globalAlpha = 1;
    const isClear = (hex: Axial) => (steps.get(hexKey(hex)) ?? Infinity) <= wasteland.SIGNAL.range;
    edges(seen.filter(isClear), isClear, COLORS.border, 2);
    if (state.shell) picture(ctx, art.shell, hexToWorld(state.shell), PICTURE_SIZE);
    ctx.globalAlpha = 0.72;
    picture(ctx, art.spire, hexToWorld(wasteland.SPIRE), SPIRE_SIZE);
    ctx.globalAlpha = 1;
    for (const aqueduct of state.aqueducts) drawLine(ctx, aqueduct.kind ?? 'aqueduct', troughOf(state, aqueduct));
    for (const track of state.tracks) {
      const first = ownFrom(state, track);
      drawLine(ctx, 'track', laidOf(state, track), first);
      drawWay(ctx, laidOf(state, track), COLORS.arrow, first);
    }
    for (const building of state.buildings) {
      const { kind, stock, crew } = building;
      const { at, angle } = poseOf(building);
      drawBuilding(ctx, building);
      // Places that no mite has taken.
      for (let i = crew?.mites ?? 0; crew && i < wasteland.buildingDef(kind).places!; i++) {
        const { x, y } = onWay(kind, (i * roundOf(kind)) / wasteland.buildingDef(kind).places!);
        ctx.beginPath();
        ctx.arc(at.x + x * Math.cos(angle) - y * Math.sin(angle), at.y + x * Math.sin(angle) + y * Math.cos(angle), 5.5, 0, 2 * Math.PI);
        ctx.setLineDash([3, 2.4]);
        ctx.strokeStyle = COLORS.place;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (building.isDeep) {
        ctx.beginPath();
        outline(ctx, at, 0.66);
        ctx.strokeStyle = COLORS.trough;
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      const held = kind === 'stockpile' && wasteland.goodsIn(stock)[0];
      const pile = held && art.piles?.[held[0]];
      if (pile) picture(ctx, pile, at, PICTURE_SIZE);
      else if (held) picture(ctx, art.goods[held[0]], at, 0.95);
    }
    for (const building of state.buildings) for (const join of wasteland.joinsOf(state, building)) drawJoin(ctx, join);
    for (const track of state.tracks) {
      drawDocks(ctx, laidOf(state, track));
      drawLoose(ctx, laidOf(state, track));
      drawTunnels(ctx, laidOf(state, track), COLORS.below);
    }
    for (const aqueduct of state.aqueducts) {
      drawLoose(ctx, troughOf(state, aqueduct));
      drawTunnels(ctx, troughOf(state, aqueduct), COLORS.ripple);
    }
    for (const heap of state.heaps) drawHeap(ctx, heap);
    drawPlan(ctx, state);
    isStillStale = false;
  }

  const ring = (ctx: CanvasRenderingContext2D, { x, y }: Point, share: number) => {
    for (const [end, color, width] of [[1, COLORS.ringBack, 6], [share, COLORS.ring, 3.5]] as const) {
      ctx.beginPath();
      ctx.arc(x, y, HEX_SIZE * 0.72, -DOWN, -DOWN + 2 * Math.PI * end);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  };

  function drawMoving(state: wasteland.State, now: number) {
    const { ctx, canvas } = moving;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    enter(ctx);
    for (const aqueduct of state.aqueducts) {
      const isRunning = state.buildings.some((b) => b.id === aqueduct.from && wasteland.statusOf(b) === 'working');
      if (isRunning) for (const { drawn } of troughOf(state, aqueduct).above) drawRipples(ctx, drawn, now, aqueduct.kind ? COLORS.steam : COLORS.ripple);
      drawMouths(ctx, troughOf(state, aqueduct));
    }
    for (const track of state.tracks) drawMouths(ctx, laidOf(state, track));
    for (const { x, y, count } of jamsOf(state)) {
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, 2 * Math.PI);
      ctx.fillStyle = COLORS.mark;
      ctx.fill();
      ctx.strokeStyle = COLORS.ring;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = COLORS.chosen;
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(count), x, y + 0.5);
    }
    for (const building of state.buildings) {
      if (wasteland.statusNow(state, building) !== 'working') continue;
      const { part, slides } = art.buildings[building.kind];
      const { at, angle, size } = poseOf(building);
      const slide = (Math.abs(((now / SLIDE_MS) % 1) * 2 - 1) - 0.5) * 24;
      if (part && slides) picture(ctx, part, { x: at.x + slide * Math.cos(angle), y: at.y + slide * Math.sin(angle) }, size, angle);
      else if (part) picture(ctx, part, at, PICTURE_SIZE, now / 500);
      ctx.globalAlpha = 0.8 + 0.2 * Math.sin(now / 110) * Math.sin(now / 173);
      drawBuilding(ctx, building, 'glow');
      ctx.globalAlpha = 1;
    }
    for (const building of state.buildings) {
      const { part } = art.buildings[building.kind];
      const { at, angle, size } = poseOf(building);
      if (part && wasteland.statusNow(state, building) !== 'working') picture(ctx, part, at, size, angle);
    }
    // What a machine waits for, or what it is full of.
    for (const building of state.buildings) {
      const waits = waitOf(state, building);
      if (!waits) continue;
      const { at } = poseOf(building);
      ctx.beginPath();
      ctx.arc(at.x, at.y, MARK_SIZE, 0, 2 * Math.PI);
      ctx.fillStyle = COLORS.mark;
      ctx.fill();
      ctx.strokeStyle = waits.isFull ? COLORS.ring : COLORS.bad;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      if (waits.good === 'recipe') {
        ctx.fillStyle = COLORS.chosen;
        ctx.font = '700 17px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', at.x, at.y + 1);
      } else picture(ctx, waits.good === 'rocky' ? art.robots[0].sprite.src : art.goods[waits.good], at, (MARK_SIZE * 1.7) / HEX_SIZE);
    }
    wasteland.allJobs(state).forEach((job, i) => {
      const share = i === 0 ? progressOf(state) : i === state.jobs.length ? progressOf(wasteland.switched(state)) : null;
      if (job.type === 'track' || job.type === 'aqueduct' || job.type === 'conduit') {
        // Laid tiles are whole, the others still to come.
        // A branch may reach its building without a tile of its own.
        if (job.hexes.length === 0) return;
        const drawn = lay(job, [job.from, job.to], job.loose);
        drawLine(ctx, job.type, drawn, 0, job.done);
        drawTunnels(ctx, drawn, COLORS.below);
        ctx.globalAlpha = 0.35;
        drawLine(ctx, job.type, drawn, job.done);
        drawMouths(ctx, drawn);
        if (job.type === 'track') drawDocks(ctx, drawn);
        ctx.globalAlpha = 1;
      }
      if (job.type === 'reroute') {
        const track = state.tracks.find((t) => t.id === job.line);
        const aqueduct = state.aqueducts.find((a) => a.id === job.line);
        const line = track ? 'track' : aqueduct!.kind ?? 'aqueduct';
        const drawn = lay(job, [job.from, job.to], job.loose);
        ctx.globalAlpha = 0.45;
        drawLine(ctx, line, drawn);
        ctx.globalAlpha = 1;
        drawTunnels(ctx, drawn, COLORS.below);
      }
      if (job.type !== 'build') return;
      ctx.globalAlpha = 0.3 + 0.6 * (share ?? 0);
      drawBuilding(ctx, job);
      ctx.globalAlpha = 1;
    });
    const mark = (hex: Axial, color: string, width: number, size = 0.95) => {
      ctx.beginPath();
      outline(ctx, hexToWorld(hex), size);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    if (marks.hover && !marks.ghost && wasteland.isSeen(state, marks.hover)) mark(marks.hover, 'rgb(255 255 255 / 0.35)', 1.5);
    if (marks.chosen) {
      const on = wasteland.trackAt(state, marks.chosen);
      const building = wasteland.buildingAt(state, marks.chosen);
      for (const track of on ? wasteland.teamAt(state, on) : building ? wasteland.tracksOf(state, building.id) : []) {
        drawWay(ctx, laidOf(state, track), 'rgb(255 255 255 / 0.7)');
        drawTunnels(ctx, laidOf(state, track), COLORS.chosen);
      }
      const aqueduct = wasteland.aqueductAt(state, marks.chosen);
      if (aqueduct) drawWay(ctx, troughOf(state, aqueduct), 'rgb(255 255 255 / 0.7)');
      for (const hex of building ? wasteland.tilesOf(building) : [marks.chosen]) mark(hex, COLORS.chosen, 2);
    }
    for (const hex of marks.picked) mark(hex, COLORS.planPicked, 2.5, 0.9);
    if (marks.way) {
      const { line, hexes, loose, isGood } = marks.way;
      // At a loose end the tile after the last one means nothing.
      const [from, to] = [wasteland.isLooseAt(marks.way, 'from') && hexes[0] || marks.way.from, wasteland.isLooseAt(marks.way, 'to') && hexes.at(-1) || marks.way.to];
      const color = isGood ? COLORS.good : COLORS.bad;
      mark(from, COLORS.good, 2.5);
      if (hexes.length > 0) {
        const drawn = lay(marks.way, [marks.way.from, marks.way.to], loose);
        ctx.globalAlpha = 0.65;
        drawLine(ctx, line, drawn);
        if (isGood && line === 'track') drawDocks(ctx, drawn);
        drawLoose(ctx, drawn);
        ctx.globalAlpha = 1;
        drawMouths(ctx, drawn);
        drawWay(ctx, drawn, color);
        drawTunnels(ctx, drawn, color);
      }
      mark(to, color, 2.5);
      for (const pin of marks.way.pins) {
        const { x, y } = hexToWorld(pin);
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, 2 * Math.PI);
        ctx.fillStyle = COLORS.mark;
        ctx.fill();
        ctx.strokeStyle = COLORS.ring;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    if (marks.ghost) {
      ctx.globalAlpha = 0.65;
      drawBuilding(ctx, marks.ghost);
      ctx.globalAlpha = 1;
      for (const hex of wasteland.tilesOf(marks.ghost)) mark(hex, marks.ghost.isGood ? COLORS.good : COLORS.bad, 2.5);
      for (const hex of marks.joins) mark(hex, COLORS.good, 2, 0.8);
    }
    if (state.other) drawRocky(ctx, wasteland.switched(state), false);
    drawRocky(ctx, state, state.other !== null);
    isMovingStale = false;
  }

  /** The Rocky that takes orders, with a ring round it if there are two. */
  function drawRocky(ctx: CanvasRenderingContext2D, state: wasteland.State, isMarked: boolean) {
    const walker = walkers.get(state.rocky.id);
    if (!walker) return;
    // Two on one tile stand side by side.
    const mate = state.other && walkers.get(state.other.rocky.id);
    const near = mate ? Math.max(0, 1 - Math.hypot(mate.at.x - walker.at.x, mate.at.y - walker.at.y) / (ELBOW * 2)) : 0;
    const spot = { x: walker.at.x + (state.rocky.id === 1 ? -1 : 1) * near * ELBOW, y: walker.at.y };
    if (isMarked) {
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, HEX_SIZE * 0.84, 0, 2 * Math.PI);
      ctx.strokeStyle = COLORS.picked;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const share = progressOf(state);
    const { sprite, walk: steps } = art.robots[state.rocky.id - 1]!;
    const angle = walker.heading - DOWN;
    const pose = steps && sprites.has(steps.src) ? strideFrame(walker, steps.stride * HEX_SIZE, steps.frames) : undefined;
    if (steps && pose !== undefined) {
      const wide = sprite.size * HEX_SIZE;
      const px = Math.max(1, Math.round(wide * camera.zoom * ratio));
      const sheet = sprites.get(steps.src, px, px, { isUnderLens: false }, steps.frames);
      ctx.save();
      ctx.translate(spot.x, spot.y);
      ctx.rotate(angle);
      ctx.drawImage(sheet, pose * px, 0, px, px, -wide / 2, -wide / 2, wide, wide);
      ctx.restore();
    } else picture(ctx, sprite.src, spot, sprite.size, angle);
    if (share !== null && walker.walked === 0) ring(ctx, spot, share);
  }

  function drawMites(state: wasteland.State, now: number, seconds: number) {
    const scale = camera.zoom * ratio;
    const [left, top] = [(view.width / 2 - camera.x * camera.zoom) * ratio, (view.height / 2 - camera.y * camera.zoom) * ratio];
    const share = Math.min(1, (now - steppedAt) / stepMs);
    places.length = 0;
    for (const track of state.tracks) {
      if (wasteland.mitesOn(track) === 0) continue;
      // A track that was just turned has nothing to walk on from.
      const was = before.get(track.id);
      const way = wasteland.fullWay(state.tracks, track)!;
      // Mites change between a track and its branches, so all of them are counted together.
      const old = was && beforeAll && wasteland.mitesOn(wasteland.wholeTrack(beforeAll, was)) === wasteland.mitesOn(wasteland.wholeTrack(state, track))
        && wasteland.fullWay(beforeAll.tracks, was)?.hexes === way.hexes ? { ...was, hexes: way.hexes, ahead: aheadOf(beforeAll, was) } : undefined;
      const isBelow = (x: number, y: number) => {
        const hex = worldToHex({ x, y });
        return way.under.some((h) => equals(h, hex));
      };
      eachMite({ ...track, hexes: way.hexes, ahead: aheadOf(state, track) }, old, laidOf(state, track).whole.path, share, art.mite.frames, (x, y, cos, sin, step, mite) => {
        if (way.under.length > 0 && (isBelow(x + cos * HIDE, y + sin * HIDE) || isBelow(x - cos * HIDE, y - sin * HIDE))) return;
        places.push(left + x * scale, top + y * scale, cos, sin, step, rows.get(mite.good)!);
      });
    }
    for (const building of state.buildings) {
      const { id, kind, crew } = building;
      if (!crew || crew.mites === 0) continue;
      const { at, angle } = poseOf(building);
      const before = rounds.get(id) ?? 0;
      const isWorking = wasteland.statusOf(building) === 'working';
      const way = before + (isWorking ? (Math.min(seconds, 0.1) * 1000 * roundOf(kind) * wasteland.percentOf(crew)) / 100 / ROUND_MS : 0);
      rounds.set(id, way);
      for (let i = 0; i < crew.mites; i++) {
        const own = way + (i * roundOf(kind)) / wasteland.buildingDef(kind).places!;
        const place = onWay(kind, own);
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const heading = angle + place.angle;
        places.push(left + (at.x + place.x * cos - place.y * sin) * scale, top + (at.y + place.x * sin + place.y * cos) * scale, Math.cos(heading), Math.sin(heading),
          isWorking ? Math.floor(((own % PACE) / PACE) * art.mite.frames) % art.mite.frames : 0, 0);
      }
    }
    // Once more after the last one is gone, to wipe it.
    if (places.length > 0 || hadMites) mites.draw(new Float32Array(places), places.length / MITE_FIELDS, HEX_SIZE * scale);
    hadMites = places.length > 0;
  }

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const seconds = (now - last) / 1000;
    last = now;
    if (!state) return;
    let isWalking = false;
    for (const { id, hex, next, stepMs } of rockiesOf(state)) {
      const [a, b] = [hexToWorld(hex), hexToWorld(next ?? hex)];
      const share = stepMs / wasteland.STEP_MS;
      const walker = walkers.get(id)!;
      const stepped = walk(walker, { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share }, seconds);
      if (stepped !== walker) isWalking = true;
      walkers.set(id, stepped);
    }
    if (isWalking || state.buildings.some((b) => wasteland.statusNow(state!, b) === 'working')) isMovingStale = true;
    if (isStillStale) drawStill(state);
    if (isMovingStale) drawMoving(state, now);
    drawMites(state, now, seconds);
  };
  /** The whole first land, between the panels. */
  const recenter = () => {
    const high = hexToWorld({ q: 0, r: 2 * wasteland.LAND_SIDE - 1 }).y;
    moveCamera({ ...HOME, zoom: Math.max(MIN_ZOOM, Math.min(2, (view.height - MARGIN) / high)) });
  };
  resize();
  recenter();
  requestAnimationFrame(frame);

  return {
    show(next: wasteland.State) {
      if (next === state) return;
      const old = state;
      state = next;
      if (old && old.tick !== next.tick) {
        before = new Map(old.tracks.map((t) => [t.id, t]));
        beforeAll = old;
        steppedAt = performance.now();
      }
      if (old?.rocky !== next.rocky || old.jobs !== next.jobs || old.other !== next.other || old.buildings.length !== next.buildings.length) isMovingStale = true;
      if (!old || old.seed !== next.seed || old.tick > next.tick) {
        walkers.clear();
        isStillStale = true;
      }
      for (const { id, hex } of rockiesOf(next)) {
        const walker = walkers.get(id);
        const was = old && rockiesOf(old).find((r) => r.id === id);
        if (!walker) walkers.set(id, newWalker(hexToWorld(hex)));
        else if (was && !equals(was.hex, hex)) walkers.set(id, passes(walker, hexToWorld(hex)));
      }
      if (old && (!old.shell !== !next.shell || old.heaps !== next.heaps || old.plan !== next.plan)) isStillStale = true;
      const looks = (s: wasteland.State) => `${s.buildings.map((b) => `${b.id}:${hexKey(b.hex)}:${b.facing ?? ''}:${b.crew?.mites ?? ''}${b.kind === 'stockpile' ? `${b.isDeep}${wasteland.goodsIn(b.stock)[0]?.[0]}` : wasteland.joinsOf(s, b).map((j) => `${j.way}${j.good}`)}`).join()} ${s.tracks.map((t) => `${t.id}-${t.from.building}-${t.to.building}`).join()} ${s.aqueducts.map((a) => `${a.id}-${a.from}-${a.to}`).join()}`;
      if (old && looks(old) !== looks(next)) isStillStale = true;
      // Another way for a line.
      const ways = (s: wasteland.State) => [...s.tracks, ...s.aqueducts].map((l) => l.hexes);
      if (old && (old.tracks !== next.tracks || old.aqueducts !== next.aqueducts) && ways(old).some((hexes, i) => hexes !== ways(next)[i])) isStillStale = true;
      const jams = (s: wasteland.State) => JSON.stringify(jamsOf(s));
      if (old && old.tracks !== next.tracks && jams(old) !== jams(next)) isMovingStale = true;
      const waits = (s: wasteland.State) => JSON.stringify(s.buildings.map((b) => waitOf(s, b)));
      if (old && old.buildings !== next.buildings && waits(old) !== waits(next)) isMovingStale = true;
    },
    mark(next: WasteMarks) {
      if (JSON.stringify(marks) !== JSON.stringify(next)) isMovingStale = true;
      marks = next;
    },
    /** Other pictures for the ground, the finds and the buildings. */
    dress(next: WasteArt) {
      art = next;
      invalidate();
    },
    panBy: (dx: number, dy: number) => moveCamera(pan(camera, dx, dy)),
    recenter,
    /** Where tiles are on the screen now, in pixels. */
    boxOf(hexes: readonly Axial[]): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } {
      const at = hexes.map((hex) => worldToScreen(camera, view, hexToWorld(hex)));
      const [wide, high] = [HEX_SIZE * camera.zoom, (HEX_SIZE * camera.zoom * Math.sqrt(3)) / 2];
      const [xs, ys] = [at.map((p) => p.x), at.map((p) => p.y)];
      return { left: Math.min(...xs) - wide, right: Math.max(...xs) + wide, top: Math.min(...ys) - high, bottom: Math.max(...ys) + high };
    },
  };
}
