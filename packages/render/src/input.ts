import type { Point } from './layout.ts';

export interface CameraInput {
  onPan(dx: number, dy: number): void;
  onZoom(anchor: Point, factor: number): void;
}

/** One-finger or mouse drag pans, two fingers pan and pinch, the wheel zooms. */
export function attachCameraInput(element: HTMLElement, input: CameraInput): () => void {
  const pointers = new Map<number, Point>();
  const controller = new AbortController();
  const { signal } = controller;

  const local = (e: MouseEvent): Point => {
    const box = element.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  /** Middle and spread of the active pointers. */
  const gesture = () => {
    const [a, b] = [...pointers.values()];
    if (!a) return undefined;
    if (!b) return { x: a.x, y: a.y, spread: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  element.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    element.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
  }, { signal });

  element.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const before = gesture();
    pointers.set(e.pointerId, local(e));
    const after = gesture();
    if (!before || !after) return;
    input.onPan(after.x - before.x, after.y - before.y);
    if (before.spread > 0 && after.spread > 0) input.onZoom(after, after.spread / before.spread);
  }, { signal });

  const release = (e: PointerEvent) => pointers.delete(e.pointerId);
  element.addEventListener('pointerup', release, { signal });
  element.addEventListener('pointercancel', release, { signal });
  element.addEventListener('lostpointercapture', release, { signal });

  element.addEventListener('wheel', (e) => {
    e.preventDefault();
    // Firefox can report lines instead of pixels.
    const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
    input.onZoom(local(e), Math.exp(-pixels * 0.0015));
  }, { passive: false, signal });

  return () => controller.abort();
}
