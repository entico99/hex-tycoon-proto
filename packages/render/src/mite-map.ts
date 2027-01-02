import { add, DIRECTIONS, hexKey, miteCount, sideToward, TILE, type Axial, type MiteTrack } from '@hex/sim';
import { channelPiece, type CarrierArt, type ChannelShape, type Sprite } from './art.ts';
import { HOME, MIN_ZOOM, pan, screenToWorld, zoomAt, type Camera } from './camera.ts';
import { attachCameraInput } from './input.ts';
import { EDGES, HEX_CORNERS, HEX_SIZE, hexToWorld, worldToHex, type Point } from './layout.ts';
import { pathOf, type Path } from './mites.ts';
import { createMiteLayer, MITE_FIELDS } from './mite-layer.ts';
import { createSprites } from './sprites.ts';

/** The map of the test page for Worker Mites (D71). The game does not use it yet. */

/** From one waiting mite to the next, in world units. */
export const QUEUE_GAP = 11;
/** Mites keep to the right of the track, this far from its middle, so that both ways can be told apart. */
const LANE = 7;
/** How far a mite gets in one round of its legs. */
const STRIDE = 8.7;
/** Below this zoom the hexes have no outlines. */
const GRID_ZOOM = 0.35;

/** After the last turn of the wheel the ground is painted anew in this time. Until then it is only stretched. */
const SETTLE_MS = 120;
/** It is painted earlier if it has shrunk to this share, before its edges show too much. */
const MIN_STRETCH = 0.7;

const COLORS = {
  ground: '#0d1011', grid: '#222a2c', hopper: '#3b464a', outline: '#8fa39f', selected: '#ffffff', text: '#e6ebe4',
  loaded: '#d79b70', empty: '#9aa9ad',
};

export interface MiteArt {
  readonly track: Readonly<Record<ChannelShape, Sprite | null>>;
  readonly empty: CarrierArt;
  readonly loaded: CarrierArt;
}

/** What stands at the two ends of a track. */
export interface Ends {
  readonly from: string;
  readonly to: string;
}

export interface MiteScene {
  readonly tracks: readonly MiteTrack[];
  /** Counts up with each step. */
  readonly tick: number;
}

interface Hooks {
  onTap(track: number | null): void;
  /** Script time in one frame, in milliseconds. */
  onFrame(mites: number): void;
}

/** The two hexes with the hoppers of a track. It goes straight on at both ends. */
export function hoppersOf(hexes: readonly Axial[]): readonly [Axial, Axial] {
  const beyond = (end: Axial, inner: Axial | undefined): Axial => add(end, DIRECTIONS[inner ? sideToward(inner, end) : 0]!);
  const [first, last] = [hexes[0]!, hexes.at(-1)!];
  return [hexes.length > 1 ? beyond(first, hexes[1]) : add(first, DIRECTIONS[3]!), beyond(last, hexes.at(-2))];
}

/**
 * Where each mite of one way is shown, as a share of a tile from its start. Those that wait stand in a
 * queue behind the hopper. In the sim they all stand at its door, because there they are never in each other's way.
 */
export const shownAt = (mite: { readonly at: number; readonly load?: number }, place: number, end: number, gap: number): number =>
  Math.max(0, Math.min(mite.at, end - place * gap));

/**
 * Where the mite in this place was one step earlier. `gone` of those in front of it were served since.
 * One that was served itself starts at the hopper, where it had waited.
 */
export function shownBefore(before: readonly { readonly at: number; readonly load?: number }[], place: number, gone: number, end: number, gap: number, ahead = 0): number {
  const mite = before[place + gone];
  return mite ? shownAt(mite, place + gone + ahead, end, gap) : 0;
}

/** A track as far as drawing its mites goes. */
export interface Walked<M extends { readonly at: number }> {
  readonly hexes: readonly Axial[];
  readonly out: readonly M[];
  readonly back: readonly M[];
  readonly from: { readonly served: number };
  readonly to: { readonly served: number };
  /** So many others wait at the start in front of its own (D92). */
  readonly ahead?: number;
}

/**
 * Where each mite of a track is, `share` of a step after `old`: its place in world units, where it heads,
 * the frame of its legs, and the mite itself. Leave `old` out after the player added or took some: nobody knows then which is which.
 */
export function eachMite<M extends { readonly at: number }>(
  track: Walked<M>, old: Walked<M> | undefined, path: Path, share: number, frames: number,
  draw: (x: number, y: number, cos: number, sin: number, frame: number, mite: M) => void,
): void {
  const end = track.hexes.length * TILE;
  const perUnit = path.length / end;
  const gap = Math.min(QUEUE_GAP / perUnit, end);
  for (const [mites, was, gone, isBack] of [
    [track.out, old?.out, old ? track.to.served - old.to.served : 0, false],
    [track.back, old?.back, old ? track.from.served - old.from.served : 0, true],
  ] as const) {
    const [ahead, wasAhead] = isBack ? [track.ahead ?? 0, old?.ahead ?? 0] : [0, 0];
    for (let i = 0; i < mites.length; i++) {
      const shown = shownAt(mites[i]!, i + ahead, end, gap);
      const from = was ? shownBefore(was, i, gone, end, gap, wasAhead) : shown;
      const way = (from + (shown - from) * share) * perUnit;
      const place = path.at(isBack ? path.length - way : way);
      const angle = isBack ? place.angle + Math.PI : place.angle;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      // One that stands still has all legs on the ground.
      const frame = shown === from ? 0 : Math.floor(((way % STRIDE) / STRIDE) * frames) % frames;
      draw(place.x - sin * LANE, place.y + cos * LANE, cos, sin, frame, mites[i]!);
    }
  }
}

export interface Drawn {
  readonly path: Path;
  readonly hoppers: readonly [Axial, Axial];
  readonly pieces: readonly { readonly hex: Axial; readonly shape: ChannelShape; readonly turns: number }[];
  readonly box: readonly [left: number, top: number, right: number, bottom: number];
}

const edgeMiddle = (hex: Axial, side: number): Point => {
  const [a, b] = EDGES[side]!;
  const center = hexToWorld(hex);
  return { x: center.x + (a.x + b.x) / 2, y: center.y + (a.y + b.y) / 2 };
};

/** What follows from where a track lies. */
export function layOut(hexes: readonly Axial[], hoppers: readonly [Axial, Axial] = hoppersOf(hexes)): Drawn {
  const all = [hoppers[0], ...hexes, hoppers[1]];
  const sides = hexes.map((hex, i) => [sideToward(hex, all[i]!), sideToward(hex, all[i + 2]!)] as const);
  const path = pathOf(hexes.map((hex, i) => {
    const [a, c, b] = [edgeMiddle(hex, sides[i]![0]), hexToWorld(hex), edgeMiddle(hex, sides[i]![1])];
    return (t: number) => ({
      x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t ** 2 * b.x,
      y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t ** 2 * b.y,
    });
  }));
  const centers = all.map(hexToWorld);
  const [xs, ys] = [centers.map((p) => p.x), centers.map((p) => p.y)];
  return {
    path, hoppers,
    pieces: hexes.flatMap((hex, i) => {
      const piece = channelPiece(sides[i]!);
      return piece ? [{ hex, ...piece }] : [];
    }),
    box: [Math.min(...xs) - HEX_SIZE, Math.min(...ys) - HEX_SIZE, Math.max(...xs) + HEX_SIZE, Math.max(...ys) + HEX_SIZE],
  };
}

export function createMiteMap(root: HTMLElement, art: MiteArt, ends: (track: MiteTrack) => Ends, hooks: Hooks, stepMs: number) {
  const canvas = document.createElement('canvas');
  const still = { canvas, ctx: canvas.getContext('2d')! };
  const moving = createMiteLayer([art.empty, art.loaded], (text) => console.warn(text));
  root.append(still.canvas, moving.canvas);
  let places = new Float32Array(0);
  let camera: Camera = HOME;
  let view = { width: 1, height: 1 };
  let ratio = 1;
  let scene: MiteScene = { tracks: [], tick: 0 };
  let before: ReadonlyMap<number, MiteTrack> = new Map();
  let steppedAt = 0;
  let selected: number | null = null;
  let isStillStale = true;
  let zoomedAt = -Infinity;
  /** The camera that the ground was painted for. */
  let painted: Camera | undefined;
  const laid = new Map<readonly Axial[], Drawn>();
  const sprites = createSprites(() => (isStillStale = true));

  const drawnOf = (track: MiteTrack): Drawn => {
    let drawn = laid.get(track.hexes);
    if (!drawn) laid.set(track.hexes, drawn = layOut(track.hexes));
    return drawn;
  };

  const resize = () => {
    ratio = devicePixelRatio;
    view = { width: root.clientWidth, height: root.clientHeight };
    for (const { canvas } of [still, moving]) {
      [canvas.width, canvas.height] = [Math.round(view.width * ratio), Math.round(view.height * ratio)];
      Object.assign(canvas.style, { width: `${view.width}px`, height: `${view.height}px` });
    }
    isStillStale = true;
    painted = undefined;
  };
  addEventListener('resize', resize);

  const moveCamera = (next: Camera) => {
    if (next.zoom !== camera.zoom) zoomedAt = performance.now();
    camera = next;
    isStillStale = true;
  };
  attachCameraInput(root, {
    onPan: (dx, dy) => moveCamera(pan(camera, dx, dy)),
    onZoom: (anchor, factor) => moveCamera(zoomAt(camera, view, anchor, factor, MIN_ZOOM)),
    onTap(point) {
      const key = hexKey(worldToHex(screenToWorld(camera, view, point)));
      const hit = scene.tracks.find((t) => [...t.hexes, ...drawnOf(t).hoppers].some((hex) => hexKey(hex) === key));
      hooks.onTap(hit?.id ?? null);
    },
    onHover() {}, onRightClick() {}, onGrab: () => false, onDrag() {}, onDrop() {},
  });

  /** Top left corner in world units, and pixels for each of them. */
  const frameOf = () => {
    const scale = camera.zoom * ratio;
    const corner = screenToWorld(camera, view, { x: 0, y: 0 });
    return { scale, left: Math.round(-corner.x * scale), top: Math.round(-corner.y * scale) };
  };
  const sees = ([x1, y1, x2, y2]: Drawn['box'], { scale, left, top }: ReturnType<typeof frameOf>): boolean =>
    left + x2 * scale > 0 && top + y2 * scale > 0 && left + x1 * scale < still.canvas.width && top + y1 * scale < still.canvas.height;

  function drawStill() {
    const { ctx, canvas } = still;
    const frame = frameOf();
    const { scale, left, top } = frame;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.ground;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, left, top);
    const outline = ({ x, y }: Point) => {
      HEX_CORNERS.forEach((c, i) => ctx[i === 0 ? 'moveTo' : 'lineTo'](x + c.x, y + c.y));
      ctx.closePath();
    };

    // Each hex draws three of its edges. Its neighbours draw the others.
    const [from, to] = [screenToWorld(camera, view, { x: 0, y: 0 }), screenToWorld(camera, view, { x: view.width, y: view.height })];
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1 / camera.zoom;
    if (camera.zoom > GRID_ZOOM) {
      for (let q = worldToHex(from).q - 1; q <= worldToHex(to).q + 1; q++) {
        ctx.beginPath();
        const first = worldToHex({ x: HEX_SIZE * 1.5 * q, y: from.y }).r - 1;
        for (let r = first; hexToWorld({ q, r }).y < to.y + 2 * HEX_SIZE; r++) {
          const { x, y } = hexToWorld({ q, r });
          HEX_CORNERS.slice(0, 4).forEach((c, i) => ctx[i === 0 ? 'moveTo' : 'lineTo'](x + c.x, y + c.y));
        }
        ctx.stroke();
      }
    }

    const px = HEX_SIZE * scale;
    for (const track of scene.tracks) {
      const drawn = drawnOf(track);
      if (!sees(drawn.box, frame)) continue;
      const isSelected = track.id === selected;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const { hex, shape, turns } of drawn.pieces) {
        const picture = art.track[shape];
        if (!picture || !sprites.has(picture.src)) continue;
        // Pictures are kept in a few sizes and fitted from those, because a new one is slow to make.
        const kept = 2 ** Math.ceil(Math.log2(picture.size * px));
        const size = picture.size * px;
        const { x, y } = hexToWorld(hex);
        ctx.drawImage(sprites.get(picture.src, kept, kept, { isUnderLens: false, turns }), left + x * scale - size / 2, top + y * scale - size / 2, size, size);
      }
      ctx.setTransform(scale, 0, 0, scale, left, top);
      const names = ends(track);
      drawn.hoppers.forEach((hex, i) => {
        const at = hexToWorld(hex);
        ctx.beginPath();
        HEX_CORNERS.forEach((c, k) => ctx[k === 0 ? 'moveTo' : 'lineTo'](at.x + c.x * 0.8, at.y + c.y * 0.8));
        ctx.closePath();
        ctx.fillStyle = COLORS.hopper;
        ctx.fill();
        ctx.lineWidth = isSelected ? 2.5 : 1.2;
        ctx.strokeStyle = isSelected ? COLORS.selected : COLORS.outline;
        ctx.stroke();
        // A funnel: it opens up where it loads, and down where it unloads.
        const way = i === 0 ? 1 : -1;
        ctx.beginPath();
        for (const [x, y] of [[-9, -7], [9, -7], [3, 1], [3, 8], [-3, 8], [-3, 1]] as const) ctx.lineTo(at.x + x, at.y - 2 + y * way);
        ctx.closePath();
        ctx.fillStyle = i === 0 ? COLORS.loaded : COLORS.empty;
        ctx.fill();
        if (camera.zoom < 0.7) return;
        ctx.fillStyle = COLORS.text;
        ctx.font = '7px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(i === 0 ? names.from : names.to, at.x, at.y + 19);
      });
      if (isSelected) {
        ctx.beginPath();
        for (const hex of track.hexes) outline(hexToWorld(hex));
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    canvas.style.transform = '';
    painted = camera;
    isStillStale = false;
  }

  /** Stretches the painted ground to where the camera is now. */
  function stretchStill(from: Camera) {
    const stretch = camera.zoom / from.zoom;
    const [x, y] = [(from.x - camera.x) * camera.zoom, (from.y - camera.y) * camera.zoom];
    still.canvas.style.transform = `translate(${x}px, ${y}px) scale(${stretch})`;
  }

  function drawMites(now: number) {
    const { scale, left, top } = frameOf();
    const { canvas } = moving;
    const share = Math.min(1, (now - steppedAt) / stepMs);
    const reach = HEX_SIZE * scale * 0.5;
    const total = scene.tracks.reduce((sum, t) => sum + miteCount(t), 0);
    if (places.length < total * MITE_FIELDS) places = new Float32Array(total * 2 * MITE_FIELDS);
    let count = 0;
    for (const track of scene.tracks) {
      const { path, box } = drawnOf(track);
      if (miteCount(track) === 0 || !sees(box, { scale, left, top })) continue;
      const old = before.get(track.id);
      eachMite(track, old && miteCount(old) === miteCount(track) ? old : undefined, path, share, art.empty.frames, (worldX, worldY, cos, sin, frame, mite) => {
        const [x, y] = [left + worldX * scale, top + worldY * scale];
        if (x < -reach || y < -reach || x > canvas.width + reach || y > canvas.height + reach) return;
        places.set([x, y, cos, sin, frame, mite.load > 0 ? 1 : 0], count++ * MITE_FIELDS);
      });
    }
    moving.draw(places, count, HEX_SIZE * scale);
  }

  const frame = (now: number) => {
    const began = performance.now();
    if (isStillStale) {
      const isZooming = painted && now - zoomedAt < SETTLE_MS && camera.zoom / painted.zoom > MIN_STRETCH;
      if (isZooming) stretchStill(painted!);
      else drawStill();
    }
    drawMites(now);
    hooks.onFrame(performance.now() - began);
    requestAnimationFrame(frame);
  };
  resize();
  requestAnimationFrame(frame);

  return {
    /** Shows a new state. Mites glide to it from the last one. */
    show(next: MiteScene) {
      if (next.tick !== scene.tick) {
        before = new Map(scene.tracks.map((t) => [t.id, t]));
        steppedAt = performance.now();
      }
      if (next.tracks.length !== scene.tracks.length) isStillStale = true;
      scene = next;
    },
    select(track: number | null) {
      selected = track;
      isStillStale = true;
    },
    /** Moves and zooms until all tracks fit, with room for the panel on the left. */
    fit(margin: number) {
      const boxes = scene.tracks.map((t) => drawnOf(t).box);
      const [x1, y1, x2, y2] = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...boxes.map((b) => b[i]!))) as [number, number, number, number];
      const zoom = Math.max(MIN_ZOOM, Math.min(1.6, (view.width - margin) / (x2 - x1), view.height / (y2 - y1)) * 0.96);
      moveCamera({ x: (x1 + x2) / 2 - margin / 2 / zoom, y: (y1 + y2) / 2, zoom });
    },
  };
}
