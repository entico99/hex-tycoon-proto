import type { WasteArt } from '@hex/render';
import { wasteland } from '@hex/sim';
import { ART } from './art.ts';

/** Pictures of the wasteland (D72), all in `public/art`. Buildings have no rails, because a hopper fits any side. */
const vector = (name: string): string => `art/${name}.svg`;
const two = (name: string): readonly string[] => [0, 1].map((i) => vector(`find-${name}-${i}`));

export const GOOD_ICONS = Object.fromEntries(wasteland.GOODS.map(({ id }) => [id, vector(`good-${id}`)])) as Record<wasteland.GoodId, string>;

export const WASTE_ART: WasteArt = {
  finds: { basalt: two('basalt'), quartz: two('quartz'), grove: two('grove'), burrow: two('burrow') },
  clay: vector('find-clay'),
  spire: vector('spire'),
  buildings: {
    lab: { src: vector('waste-lab') },
    stockpile: { src: vector('waste-stockpile') },
    kiln: { src: vector('waste-kiln'), glow: vector('waste-kiln-fire') },
    grinder: { src: vector('waste-grinder'), part: vector('waste-grinder-part') },
  },
  goods: GOOD_ICONS,
  robot: ART.robots[0]!,
};
