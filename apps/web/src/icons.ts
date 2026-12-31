import { BOT_BODY, BOT_FEET, DEFAULT_THEME, GLYPHS, HEX_SIZE } from '@hex/render';
import type { ResourceId, StructureKind, TechId } from '@hex/sim';
import { THUMBS } from './art.ts';

const { structure, structureOutline, bot, botOutline, corridor, waves } = DEFAULT_THEME;

const svg = (content: string): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.6 -0.6 1.2 1.2" stroke-linejoin="round" stroke-linecap="round">${content}</svg>`)}`;

const pointsOf = (points: readonly (readonly [number, number])[]): string => points.map((p) => p.join()).join(' ');

/** The same shape as on the map. */
const shapeOf = (kind: StructureKind): string =>
  svg(`<polygon points="${pointsOf(GLYPHS[kind])}" fill="${structure}" stroke="${structureOutline}" stroke-width="0.08" paint-order="stroke"/>`);

const legs = BOT_FEET.map(({ x, y }) => `M0 0L${x / HEX_SIZE * 0.85} ${y / HEX_SIZE * 0.85}`).join('');
const ROBOT = svg(
  `<path d="${legs}" stroke="${botOutline}" stroke-width="0.2"/><path d="${legs}" stroke="${bot}" stroke-width="0.1"/>`
  + `<polygon points="${pointsOf(BOT_BODY.map(({ x, y }) => [x / HEX_SIZE * 0.85, y / HEX_SIZE * 0.85]))}" fill="${bot}" stroke="${botOutline}" stroke-width="0.06"/>`,
);

/** A corridor with its arrow. */
const CORRIDOR = svg(
  `<path d="M-0.5 0.25Q0 0.25 0.1 0T0.5 -0.25" fill="none" stroke="${corridor.flowing}" stroke-width="0.22"/>`
  + `<polygon points="0.2,-0.12 -0.12,-0.1 0,0.02 -0.02,0.18" fill="${structureOutline}"/>`,
);

/** Goods without a picture: a drop and a barrel. */
const GOODS: Readonly<Partial<Record<ResourceId, string>>> = {
  water: svg(`<path d="M0 -0.45C0.2 -0.1 0.32 0 0.32 0.16A0.32 0.32 0 0 1 -0.32 0.16C-0.32 0 -0.2 -0.1 0 -0.45Z" fill="${waves}"/>`),
  slag: svg('<rect x="-0.28" y="-0.4" width="0.56" height="0.8" rx="0.08" fill="#8a9a1e"/><path d="M-0.28 -0.14H0.28M-0.28 0.14H0.28" stroke="#3d450f" stroke-width="0.06"/>'),
};

const shapes = new Map<StructureKind, string>();

/** The small picture of a building, or its shape. */
export function buildingIcon(kind: StructureKind): string {
  const known = THUMBS.buildings[kind] ?? shapes.get(kind);
  if (known) return known;
  const shape = shapeOf(kind);
  shapes.set(kind, shape);
  return shape;
}

export const goodsIcon = (resource: ResourceId): string | undefined => THUMBS.goods[resource] ?? GOODS[resource];

export const ROBOT_ICON: string = THUMBS.robot ?? ROBOT;

/** What each technology is about. */
const TECH_ICONS: Readonly<Partial<Record<TechId, () => string>>> = {
  'logistic-channel': () => CORRIDOR,
  'waste-relief': () => buildingIcon('processor'),
  'basalt-extractor': () => buildingIcon('extractor'),
  'crystal-harness': () => buildingIcon('focus'),
};

export const techIcon = (tech: TechId): string | undefined => TECH_ICONS[tech]?.();
