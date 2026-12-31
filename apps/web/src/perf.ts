/** What is timed. `sim`: a game step. `panel`: working out and writing the texts after it. `map` and `overlay`: script in one frame. */
export const TIMED = ['sim', 'panel', 'map', 'overlay'] as const;
export type Timed = (typeof TIMED)[number];

/** The readout looks back this far. */
const WINDOW_MS = 2000;
const REFRESH_MS = 500;
/** A frame this much longer than the usual one was late. */
const LATE = 1.5;

export interface Summary {
  readonly fps: number;
  readonly worstFrame: number;
  readonly late: number;
  readonly frames: number;
  /** Median and worst, in milliseconds. Null if nothing ran. */
  readonly times: Readonly<Record<Timed, { readonly usual: number; readonly worst: number } | null>>;
}

interface Sample {
  readonly at: number;
  readonly ms: number;
}

const usualOf = (samples: readonly Sample[]): number => samples.map((s) => s.ms).sort((a, b) => a - b)[samples.length >> 1] ?? 0;
const worstOf = (samples: readonly Sample[]): number => samples.reduce((worst, s) => Math.max(worst, s.ms), 0);

/** Keeps the times of the last two seconds. It has no clock of its own. */
export function createTimings() {
  const times: Record<Timed, Sample[]> = { sim: [], panel: [], map: [], overlay: [] };
  const frames: Sample[] = [];
  let lastFrame: number | undefined;
  const trim = (samples: Sample[], now: number) => {
    while (samples.length > 0 && samples[0]!.at < now - WINDOW_MS) samples.shift();
  };
  return {
    add(what: Timed, ms: number, now: number) {
      times[what].push({ at: now, ms });
    },
    /** A frame of the browser, whether or not anything was drawn in it. */
    frame(now: number) {
      if (lastFrame !== undefined) frames.push({ at: now, ms: now - lastFrame });
      lastFrame = now;
    },
    summary(now: number): Summary {
      for (const samples of [frames, ...Object.values(times)]) trim(samples, now);
      const usual = usualOf(frames);
      const total = frames.reduce((sum, f) => sum + f.ms, 0);
      return {
        fps: total > 0 ? Math.round((1000 * frames.length) / total) : 0,
        worstFrame: worstOf(frames),
        late: frames.filter((f) => f.ms > usual * LATE).length,
        frames: frames.length,
        times: Object.fromEntries(TIMED.map((what) =>
          [what, times[what].length > 0 ? { usual: usualOf(times[what]), worst: worstOf(times[what]) } : null])) as Summary['times'],
      };
    },
  };
}

export function describeTimings({ fps, worstFrame, late, frames, times }: Summary): string {
  const line = (label: string, text: string) => `${label.padEnd(8)}${text}`;
  return [
    line('fps', `${fps}, worst frame ${worstFrame.toFixed(1)} ms`),
    line('late', `${late} of ${frames} frames`),
    ...TIMED.map((what) => {
      const time = times[what];
      return line(what, time ? `${time.usual.toFixed(1)} ms, worst ${time.worst.toFixed(1)}` : 'nothing to do');
    }),
  ].join('\n');
}

/** Shows the readout. F3 hides and shows it. Returns how to add a time. */
export function showTimings(root: HTMLElement): (what: Timed, ms: number) => void {
  const timings = createTimings();
  const readout = document.createElement('pre');
  readout.className = 'perf';
  readout.setAttribute('aria-hidden', 'true');
  root.append(readout);
  let shownAt = 0;
  const step = (now: number) => {
    if (readout.hidden) return;
    timings.frame(now);
    if (now - shownAt >= REFRESH_MS) {
      shownAt = now;
      readout.textContent = describeTimings(timings.summary(now));
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  addEventListener('keydown', (e) => {
    if (e.code !== 'F3' || e.repeat) return;
    e.preventDefault();
    readout.hidden = !readout.hidden;
    if (!readout.hidden) requestAnimationFrame(step);
  });
  return (what, ms) => {
    if (!readout.hidden) timings.add(what, ms, performance.now());
  };
}
