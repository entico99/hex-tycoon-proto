import { HEX_SIZE, type Point } from './layout.ts';

export const MIN_ZOOM = 0.25;
/** Close enough that the edge of a hex is 200 pixels long, the size that art is made for (D56). */
export const MAX_ZOOM = 200 / HEX_SIZE;

/** World point at the centre of the screen, plus a scale factor. */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export const HOME: Camera = { x: 0, y: 0, zoom: 1 };

export const screenToWorld = (camera: Camera, view: Size, p: Point): Point => ({
  x: camera.x + (p.x - view.width / 2) / camera.zoom,
  y: camera.y + (p.y - view.height / 2) / camera.zoom,
});

/** Moves the view by a screen-space drag. */
export const pan = (camera: Camera, dx: number, dy: number): Camera => ({
  ...camera,
  x: camera.x - dx / camera.zoom,
  y: camera.y - dy / camera.zoom,
});

/** Zooms while keeping the world point under `anchor` in place. */
export function zoomAt(camera: Camera, view: Size, anchor: Point, factor: number): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * factor));
  const before = screenToWorld(camera, view, anchor);
  const after = screenToWorld({ ...camera, zoom }, view, anchor);
  return { x: camera.x + before.x - after.x, y: camera.y + before.y - after.y, zoom };
}
