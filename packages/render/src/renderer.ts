import { chunkHexes, type Axial, type SimState } from '@hex/sim';
import { HOME, pan, screenToWorld, zoomAt, type Camera } from './camera.ts';
import { attachCameraInput } from './input.ts';
import { BOT_POINTS, HEX_CORNERS, HEX_SIZE, hexToWorld, type Point } from './layout.ts';

/** Colours are the hook for cosmetic themes later. Themes never touch the sim. */
export interface Theme {
  readonly background: string;
  readonly chunkFills: readonly [string, string];
  readonly grid: string;
  readonly label: string;
  readonly bot: string;
  readonly botOutline: string;
}

export const DEFAULT_THEME: Theme = {
  background: '#14181a',
  chunkFills: ['#2b3330', '#353d36'],
  grid: '#55615a',
  label: '#b9c4bb',
  bot: '#d98a3d',
  botOutline: '#2a1a0c',
};

/** Below this zoom the coordinates are too small to read, so they are not drawn. */
const MIN_LABEL_ZOOM = 0.7;
const MAX_PIXEL_RATIO = 2;

export interface Renderer {
  setMap(map: SimState['map']): void;
  setDebugCoords(visible: boolean): void;
  zoomBy(factor: number): void;
  recenter(): void;
  destroy(): void;
}

interface Cell {
  readonly hex: Axial;
  readonly center: Point;
  readonly fill: string;
}

/** Draws only when something changed, so an idle map costs no battery. */
export function createRenderer(
  canvas: HTMLCanvasElement,
  bot: Axial,
  theme: Theme = DEFAULT_THEME,
): Renderer {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas 2D is not available in this browser.');
  const ctx = context;

  let camera: Camera = HOME;
  let cells: readonly Cell[] = [];
  let debugCoords = true;
  let view = { width: 0, height: 0 };
  let frame = 0;

  const invalidate = () => {
    frame ||= requestAnimationFrame(draw);
  };
  const setCamera = (next: Camera) => {
    camera = next;
    invalidate();
  };

  function resize() {
    view = { width: canvas.clientWidth, height: canvas.clientHeight };
    const ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO);
    canvas.width = Math.round(view.width * ratio);
    canvas.height = Math.round(view.height * ratio);
    invalidate();
  }

  function tracePolygon(center: Point, points: readonly Point[]) {
    ctx.beginPath();
    for (const p of points) ctx.lineTo(center.x + p.x, center.y + p.y);
    ctx.closePath();
  }

  function draw() {
    frame = 0;
    if (view.width === 0 || view.height === 0) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const sx = canvas.width / view.width;
    const sy = canvas.height / view.height;
    ctx.setTransform(
      sx * camera.zoom, 0, 0, sy * camera.zoom,
      sx * (view.width / 2 - camera.x * camera.zoom),
      sy * (view.height / 2 - camera.y * camera.zoom),
    );

    const min = screenToWorld(camera, view, { x: 0, y: 0 });
    const max = screenToWorld(camera, view, { x: view.width, y: view.height });
    const visible = cells.filter(
      ({ center: c }) =>
        c.x > min.x - HEX_SIZE && c.x < max.x + HEX_SIZE &&
        c.y > min.y - HEX_SIZE && c.y < max.y + HEX_SIZE,
    );

    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 1;
    for (const { center, fill } of visible) {
      tracePolygon(center, HEX_CORNERS);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.stroke();
    }

    tracePolygon(hexToWorld(bot), BOT_POINTS);
    ctx.fillStyle = theme.bot;
    ctx.strokeStyle = theme.botOutline;
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();

    if (debugCoords && camera.zoom >= MIN_LABEL_ZOOM) {
      ctx.font = '10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const { hex, center } of visible) {
        const underBot = hex.q === bot.q && hex.r === bot.r;
        ctx.fillStyle = underBot ? theme.botOutline : theme.label;
        ctx.fillText(`${hex.q},${hex.r}`, center.x, center.y);
      }
    }
  }

  const detachInput = attachCameraInput(canvas, {
    onPan: (dx, dy) => setCamera(pan(camera, dx, dy)),
    onZoom: (anchor, factor) => setCamera(zoomAt(camera, view, anchor, factor)),
  });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return {
    setMap(map) {
      cells = map.chunks.flatMap((chunk) => {
        const fill = theme.chunkFills[(chunk.cq + chunk.cr) % 2 === 0 ? 0 : 1];
        return chunkHexes(chunk, map.chunkSize).map((hex) => ({
          hex,
          center: hexToWorld(hex),
          fill,
        }));
      });
      invalidate();
    },
    setDebugCoords(visible) {
      debugCoords = visible;
      invalidate();
    },
    zoomBy: (factor) =>
      setCamera(zoomAt(camera, view, { x: view.width / 2, y: view.height / 2 }, factor)),
    recenter: () => setCamera(HOME),
    destroy() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      detachInput();
    },
  };
}
