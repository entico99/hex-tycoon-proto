/** Most ticks one update may run. Longer gaps are dropped: offline catch-up is parked. */
export const MAX_STEPS = 5;

/** Turns real elapsed time into a whole number of fixed steps. */
export function takeSteps(
  pendingMs: number,
  stepMs: number,
  maxSteps: number = MAX_STEPS,
): { steps: number; pendingMs: number } {
  const due = Math.floor(pendingMs / stepMs);
  return { steps: Math.min(due, maxSteps), pendingMs: pendingMs - due * stepMs };
}

/** Calls `onStep` at a fixed rate while the page is visible. */
export function startLoop(stepMs: number, onStep: (steps: number) => void): void {
  let last = performance.now();
  let pending = 0;
  setInterval(() => {
    const now = performance.now();
    const elapsed = now - last;
    last = now;
    if (document.hidden) return;
    const result = takeSteps(pending + elapsed, stepMs);
    pending = result.pendingMs;
    if (result.steps > 0) onStep(result.steps);
  }, stepMs);
}
