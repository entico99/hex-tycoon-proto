import { HEX_SIZE, type Point } from './layout.ts';

/** How far out the view always goes. In a region that is larger than the screen then, it goes on until all of it shows. */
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

export const worldToScreen = (camera: Camera, view: Size, p: Point): Point => ({
  x: (p.x - camera.x) * camera.zoom + view.width / 2,
  y: (p.y - camera.y) * camera.zoom + view.height / 2,
});

/** Moves the view by a screen-space drag. */
export const pan = (camera: Camera, dx: number, dy: number): Camera => ({
  ...camera,
  x: camera.x - dx / camera.zoom,
  y: camera.y - dy / camera.zoom,
});

/** The smallest zoom for a region of this size in world units: all of it fits on the screen, with some space around it (D68). */
export const minZoomFor = (region: Size, view: Size): number =>
  Math.min(MIN_ZOOM, (0.94 * view.width) / region.width, (0.94 * view.height) / region.height);

/** Zooms while keeping the world point under `anchor` in place. */
export function zoomAt(camera: Camera, view: Size, anchor: Point, factor: number, minZoom = MIN_ZOOM): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(minZoom, camera.zoom * factor));
  const before = screenToWorld(camera, view, anchor);
  const after = screenToWorld({ ...camera, zoom }, view, anchor);
  return { x: camera.x + before.x - after.x, y: camera.y + before.y - after.y, zoom };
}
