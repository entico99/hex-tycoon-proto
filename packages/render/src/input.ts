import type { Point } from './layout.ts';

export interface CameraInput {
  onPan(dx: number, dy: number): void;
  onZoom(anchor: Point, factor: number): void;
  onTap(point: Point): void;
  /** Where the mouse is while no button is down, or null once it left or drags. Touch never hovers. */
  onHover(point: Point | null): void;
  /** Right click. */
  onRightClick(point: Point): void;
  /** A drag with the left button of a mouse begins here. True takes it, so that it does not pan. */
  onGrab(point: Point): boolean;
  /** Where the mouse is during a drag that was taken. */
  onDrag(point: Point): void;
  /** The end of that drag. It is not done if the browser broke it off. */
  onDrop(isDone: boolean): void;
}

/** A press that moves less than this many pixels is a tap, not a drag. */
const TAP_SLOP = 8;

/** A drag of the left button may be taken for something else. Otherwise the left or middle button or one finger pans, two fingers pan and pinch, the wheel zooms, a short press taps. */
export function attachCameraInput(element: HTMLElement, input: CameraInput): () => void {
  const pointers = new Map<number, Point>();
  /** Where a press began, while it can still become a tap. */
  let tap: Point | undefined;
  let isGrabbed = false;
  const controller = new AbortController();
  const { signal } = controller;

  /** Asking for it on every move of the mouse would make the browser lay out the page each time. */
  let box = element.getBoundingClientRect();
  const measure = () => (box = element.getBoundingClientRect());
  addEventListener('resize', measure, { signal });
  element.addEventListener('pointerenter', measure, { signal });

  const local = (e: MouseEvent): Point => {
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
    if (e.button > 1 || pointers.size >= 2) return;
    measure();
    element.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    tap = pointers.size === 1 && e.button === 0 ? local(e) : undefined;
  }, { signal });

  element.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType !== 'touch') input.onHover(local(e));
      return;
    }
    if (isGrabbed) return input.onDrag(local(e));
    const before = gesture();
    pointers.set(e.pointerId, local(e));
    const after = gesture();
    if (!before || !after) return;
    if (tap) {
      if (Math.hypot(after.x - tap.x, after.y - tap.y) < TAP_SLOP) return;
      // Now it is a drag.
      if (e.pointerType !== 'touch' && input.onGrab(tap)) {
        isGrabbed = true;
        tap = undefined;
        return input.onDrag(after);
      }
      // Catch up with the distance it already covered.
      input.onHover(null);
      input.onPan(after.x - tap.x, after.y - tap.y);
      tap = undefined;
      return;
    }
    input.onPan(after.x - before.x, after.y - before.y);
    if (before.spread > 0 && after.spread > 0) input.onZoom(after, after.spread / before.spread);
  }, { signal });

  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    tap = undefined;
    if (!isGrabbed) return;
    isGrabbed = false;
    input.onDrop(e.type === 'pointerup');
  };
  element.addEventListener('pointerup', (e) => {
    const point = pointers.has(e.pointerId) ? tap : undefined;
    release(e);
    if (point) input.onTap(point);
  }, { signal });
  element.addEventListener('pointerleave', () => input.onHover(null), { signal });
  // The middle button would start the scrolling of the browser.
  element.addEventListener('mousedown', (e) => {
    if (e.button === 1) e.preventDefault();
  }, { signal });
  element.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    tap = undefined; // Ctrl and click on a Mac is a right click too
    input.onRightClick(local(e));
  }, { signal });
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
