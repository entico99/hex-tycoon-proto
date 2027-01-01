import { screenToWorld, type Camera, type Size } from './camera.ts';
import type { Point } from './layout.ts';

/** Every layer is this much larger than the screen on each side, in screen pixels. */
export const MARGIN = 192;
/** Once the view is this far off the middle of a layer, the layer moves along. */
export const SHIFT_AT = 64;
/** How far whatever belongs to one hex can reach from its centre, names and flow rates included. In world units. */
export const REACH: Size = { width: 76, height: 60 };
/** Above this share of a layer, painting all of it is cheaper than many boxes. */
const MAX_SHARE = 0.4;

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** What a layer was painted for: where the world has its origin on it, in whole pixels of the layer, and the zoom. */
export interface Frame extends Point {
  readonly zoom: number;
}

/** The part of a layer that the screen shows now, in pixels of the layer. */
export function shownPart(frame: Frame, camera: Camera, view: Size, ratio: number): Box {
  const scale = frame.zoom * ratio;
  const corner = screenToWorld(camera, view, { x: 0, y: 0 });
  const [left, top] = [frame.x + corner.x * scale, frame.y + corner.y * scale];
  const size = scale / camera.zoom;
  return { left, top, right: left + view.width * size, bottom: top + view.height * size };
}

/** A frame with the view in the middle of the layer. */
export function centered(camera: Camera, view: Size, ratio: number): Frame {
  const at = shownPart({ x: 0, y: 0, zoom: camera.zoom }, camera, view, ratio);
  const margin = Math.round(MARGIN * ratio);
  return { x: Math.round(margin - at.left), y: Math.round(margin - at.top), zoom: camera.zoom };
}

/** What comes into sight on a layer of this size once its content has moved. Null if nothing of it can stay. */
export function uncovered(dx: number, dy: number, { width, height }: Size): Box[] | null {
  if (Math.abs(dx) >= width || Math.abs(dy) >= height) return null;
  return [
    ...(dx === 0 ? [] : [{ left: dx > 0 ? 0 : width + dx, right: dx > 0 ? dx : width, top: 0, bottom: height }]),
    ...(dy === 0 ? [] : [{ left: 0, right: width, top: dy > 0 ? 0 : height + dy, bottom: dy > 0 ? dy : height }]),
  ];
}

/** Something drawn around a point, with a text that changes whenever it looks different. */
export interface Part extends Point {
  readonly look: string;
}

/** Where the picture changed: around every part that is new, gone or looks different. */
export function changedAt(before: ReadonlyMap<string, Part>, after: ReadonlyMap<string, Part>): Point[] {
  const changed: Point[] = [];
  for (const [id, part] of after) {
    const old = before.get(id);
    if (old && old.look === part.look && old.x === part.x && old.y === part.y) continue;
    changed.push(part);
    if (old && (old.x !== part.x || old.y !== part.y)) changed.push(old);
  }
  for (const [id, old] of before) if (!after.has(id)) changed.push(old);
  return changed;
}

/** Tells whether something around a point has to be drawn now. The rest is left out. */
export type Within = (at: Point) => boolean;

/** How much a layer needs to be painted. `now`: a part of the screen would stay empty. */
export type Need = 'nothing' | 'little' | 'much' | 'now';

export interface Layer {
  readonly canvas: HTMLCanvasElement;
  resize(view: Size, ratio: number): void;
  /** All of it looks different. */
  changeAll(): void;
  /** Only what is around these points of the world looks different. */
  changeAt(points: readonly Point[]): void;
  needs(camera: Camera, isZooming: boolean): Need;
  /** Brings the layer up to date. While zooming it keeps its size where it can. */
  update(camera: Camera, isZooming: boolean): void;
  /** Puts the layer where the camera wants it. It costs no painting. */
  place(camera: Camera): void;
}

/**
 * A canvas larger than the screen, which the camera moves as a whole. Only strips that come into sight
 * and places that changed are painted. While zooming it is scaled, and painted sharp afterwards.
 */
export function createLayer(
  parent: HTMLElement,
  /** Draws whatever lies within, in world units. The rest is cut off. `near` says the same as boxes, to look only at what may lie there. */
  paint: (ctx: CanvasRenderingContext2D, zoom: number, within: Within, near: readonly Box[]) => void,
  { background, isEmpty = () => false, reach = REACH }: {
    background?: string;
    isEmpty?: () => boolean;
    /** Less than usual, for a layer where a change concerns little around it. */
    reach?: Size;
  } = {},
): Layer {
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', transformOrigin: '0 0', willChange: 'transform' });
  parent.append(canvas);
  const ctx = canvas.getContext('2d', { alpha: background === undefined })!;
  let view: Size = { width: 0, height: 0 };
  let ratio = 1;
  let frame: Frame | null = null;
  /** Centres of what changed since it was painted, or everything. */
  let changed: Point[] | 'all' = 'all';
  let isBlank = true;
  let placed = '';

  const whole = (): Box => ({ left: 0, top: 0, right: canvas.width, bottom: canvas.height });
  const covers = ({ left, top, right, bottom }: Box) =>
    left > -0.5 && top > -0.5 && right < canvas.width + 0.5 && bottom < canvas.height + 0.5;

  const boxAround = ({ x, y }: Point, { x: left, y: top, zoom }: Frame): Box => {
    const scale = zoom * ratio;
    return {
      left: Math.max(0, Math.floor(left + (x - reach.width) * scale)),
      top: Math.max(0, Math.floor(top + (y - reach.height) * scale)),
      right: Math.min(canvas.width, Math.ceil(left + (x + reach.width) * scale)),
      bottom: Math.min(canvas.height, Math.ceil(top + (y + reach.height) * scale)),
    };
  };

  const areaOf = (boxes: readonly Box[]) =>
    boxes.reduce((sum, b) => sum + (b.right - b.left) * (b.bottom - b.top), 0) / (canvas.width * canvas.height);

  /** The boxes to paint for what changed, or null for all of it. */
  const boxesOf = (points: readonly Point[], on: Frame): Box[] | null => {
    const boxes = points.map((p) => boxAround(p, on)).filter((b) => b.left < b.right && b.top < b.bottom);
    return areaOf(boxes) > MAX_SHARE ? null : boxes;
  };

  function paintBoxes(boxes: readonly Box[], on: Frame) {
    if (boxes.length === 0) return;
    const scale = on.zoom * ratio;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Whole pixels, so that what is painted again fits what stays without a seam.
    ctx.beginPath();
    for (const { left, top, right, bottom } of boxes) ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();
    if (background === undefined) ctx.clearRect(0, 0, canvas.width, canvas.height);
    else {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    isBlank = isEmpty();
    if (!isBlank) {
      const near = boxes.map((b) => ({
        left: (b.left - on.x) / scale - reach.width, right: (b.right - on.x) / scale + reach.width,
        top: (b.top - on.y) / scale - reach.height, bottom: (b.bottom - on.y) / scale + reach.height,
      }));
      ctx.setTransform(scale, 0, 0, scale, on.x, on.y);
      paint(ctx, on.zoom, ({ x, y }) => near.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom), near);
    }
    ctx.restore();
  }

  function paintAll(camera: Camera) {
    frame = centered(camera, view, ratio);
    changed = [];
    paintBoxes([whole()], frame);
  }

  return {
    canvas,
    resize(nextView, nextRatio) {
      view = nextView;
      ratio = nextRatio;
      const margin = 2 * Math.round(MARGIN * ratio);
      canvas.width = Math.round(view.width * ratio) + margin;
      canvas.height = Math.round(view.height * ratio) + margin;
      canvas.style.width = `${canvas.width / ratio}px`;
      canvas.style.height = `${canvas.height / ratio}px`;
      frame = null;
      placed = '';
    },
    changeAll() {
      changed = 'all';
    },
    changeAt(points) {
      if (changed !== 'all') changed.push(...points);
    },
    needs(camera, isZooming) {
      if (!frame) return 'now';
      // An empty layer is brought into place for free.
      if (isBlank && isEmpty()) return 'little';
      const shown = shownPart(frame, camera, view, ratio);
      const isSameZoom = frame.zoom === camera.zoom;
      if (!covers(shown)) return isSameZoom ? 'now' : 'much';
      if (!isSameZoom && !isZooming) return 'much';
      const margin = MARGIN * ratio;
      if (isSameZoom && Math.max(Math.abs(shown.left - margin), Math.abs(shown.top - margin)) > SHIFT_AT * ratio) return 'much';
      if (changed === 'all') return 'much';
      if (changed.length === 0) return 'nothing';
      return boxesOf(changed, frame) ? 'little' : 'much';
    },
    update(camera, isZooming) {
      if (frame && isBlank && isEmpty()) {
        frame = centered(camera, view, ratio);
        changed = [];
        return;
      }
      if (!frame) return paintAll(camera);
      const shown = shownPart(frame, camera, view, ratio);
      if (frame.zoom !== camera.zoom && !(isZooming && covers(shown))) return paintAll(camera);
      if (changed === 'all') {
        // Zooming goes on, so it keeps its size: another one would have to be painted again right away.
        changed = [];
        return paintBoxes([whole()], frame);
      }
      let boxes: Box[] = [];
      const margin = MARGIN * ratio;
      if (frame.zoom === camera.zoom && Math.max(Math.abs(shown.left - margin), Math.abs(shown.top - margin)) > SHIFT_AT * ratio) {
        const [dx, dy] = [Math.round(margin - shown.left), Math.round(margin - shown.top)];
        const strips = uncovered(dx, dy, canvas);
        if (!strips) return paintAll(camera);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'copy';
        ctx.drawImage(canvas, dx, dy);
        ctx.restore();
        frame = { x: frame.x + dx, y: frame.y + dy, zoom: frame.zoom };
        boxes = strips;
      }
      const more = boxesOf(changed, frame);
      changed = [];
      paintBoxes(more ? [...boxes, ...more] : [whole()], frame);
    },
    place(camera) {
      if (!frame) return;
      // The browser need not blend a layer with nothing on it.
      if (canvas.hidden !== isBlank) canvas.hidden = isBlank;
      if (isBlank) return;
      const { left, top } = shownPart(frame, camera, view, ratio);
      const scale = camera.zoom / frame.zoom;
      // On whole pixels of the screen, so that nothing blurs while the map moves.
      const at = (n: number) => (scale === 1 ? Math.round(-n) : -n * scale) / ratio;
      const transform = `translate(${at(left)}px, ${at(top)}px) scale(${scale})`;
      if (transform !== placed) canvas.style.transform = placed = transform;
    },
  };
}
