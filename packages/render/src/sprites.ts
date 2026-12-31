import type { ArtState, Sprite } from './art.ts';

/** How a picture is changed for a state that has none of its own. Shares from 0 to 1. */
interface Tone {
  readonly grey: number;
  readonly dark: number;
  readonly tint?: readonly [color: string, share: number];
}

const TONES: Readonly<Record<ArtState, Tone>> = {
  working: { grey: 0, dark: 0 },
  throttled: { grey: 0.3, dark: 0.12 },
  no_power: { grey: 0.9, dark: 0.5 },
  waste_jammed: { grey: 0.2, dark: 0.1, tint: ['#8a9a1e', 0.18] },
  paused: { grey: 0.5, dark: 0.25 },
};

/** Under a lens all pictures step back alike, so that its colours stand out. Badges still tell the state. */
const LENS_TONE: Tone = { grey: 0.6, dark: 0.3 };

export interface Look {
  /** Undefined for a picture that was made for its state. */
  readonly state?: ArtState | undefined;
  readonly isUnderLens: boolean;
  /** Counterclockwise turns by 60 degrees. */
  readonly turns?: number;
}

/** Pixels of all pictures that are kept. Enough for every kind and state at the closest zoom, at four bytes each. */
const MAX_PIXELS = 24_000_000;

function applyTone(ctx: CanvasRenderingContext2D, { width, height }: HTMLCanvasElement, { grey, dark, tint }: Tone) {
  const fill = (mode: GlobalCompositeOperation, color: string, share: number) => {
    if (share === 0) return;
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = share;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
  };
  fill('saturation', '#808080', grey);
  if (tint) fill('color', ...tint);
  fill('source-atop', '#000000', dark);
}

export interface Sprites {
  /** Whether the picture can be drawn. The first question starts to load it. */
  has(src: string): boolean;
  /**
   * The picture at exactly this size in pixels, toned. It is made once and kept, so drawing it only
   * copies pixels. Of several `frames` side by side each is turned in a cell of its own, which is
   * then as large as it takes. All cells are alike.
   */
  get(src: string, width: number, height: number, look: Look, frames?: number): HTMLCanvasElement;
}

/** Loads pictures, and keeps them scaled to the zoom. `onLoad` runs whenever one more can be drawn. */
export function createSprites(onLoad: () => void): Sprites {
  const images = new Map<string, { readonly image: HTMLImageElement; isReady: boolean }>();
  const kept = new Map<string, HTMLCanvasElement>();
  let pixels = 0;

  function load(src: string) {
    const entry = { image: new Image(), isReady: false };
    images.set(src, entry);
    entry.image.src = src;
    entry.image.decode().then(() => {
      entry.isReady = true;
      onLoad();
    }, () => console.warn(`No picture at ${src}, so its shape is drawn instead`));
    return entry;
  }

  return {
    has: (src) => (images.get(src) ?? load(src)).isReady,
    get(src, width, height, look, frames = 1) {
      const key = [src, width, height, look.isUnderLens || look.state, look.turns ?? 0].join('|');
      const old = kept.get(key);
      // The one used last goes to the end, so that the first is the oldest.
      kept.delete(key);
      const picture = old ?? document.createElement('canvas');
      kept.set(key, picture);
      if (old) return old;
      const angle = ((look.turns ?? 0) * -Math.PI) / 3;
      const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
      // A picture of its own is turned in place: its corners are empty.
      const [cellWidth, cellHeight] = frames === 1 ? [width, height]
        : [Math.ceil(width * cos + height * sin - 0.001), Math.ceil(width * sin + height * cos - 0.001)];
      picture.width = cellWidth * frames;
      picture.height = cellHeight;
      pixels += picture.width * picture.height;
      for (const [oldest, canvas] of kept) {
        if (pixels <= MAX_PIXELS || canvas === picture) break;
        pixels -= canvas.width * canvas.height;
        kept.delete(oldest);
      }
      const ctx = picture.getContext('2d')!;
      const { image } = images.get(src)!;
      const drawImage = () => {
        const share = image.width / frames;
        for (let i = 0; i < frames; i++) {
          ctx.setTransform(1, 0, 0, 1, (i + 0.5) * cellWidth, cellHeight / 2);
          ctx.rotate(angle);
          ctx.drawImage(image, i * share, 0, share, image.height, -width / 2, -height / 2, width, height);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      };
      ctx.imageSmoothingQuality = 'high';
      drawImage();
      const tone = look.isUnderLens ? LENS_TONE : look.state && look.state !== 'working' ? TONES[look.state] : undefined;
      if (!tone) return picture;
      const outline = document.createElement('canvas');
      [outline.width, outline.height] = [picture.width, picture.height];
      outline.getContext('2d')!.drawImage(picture, 0, 0);
      applyTone(ctx, picture, tone);
      // Some modes fill what was transparent, so the outline is cut again.
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(outline, 0, 0);
      return picture;
    },
  };
}

/** The files of a sprite. It is drawn only once all of them are there. */
export const filesOf = ({ src, motion }: Sprite): readonly string[] => (motion ? [src, motion.src] : [src]);
