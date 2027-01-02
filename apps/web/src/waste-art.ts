import type { WasteArt } from '@hex/render';
import { wasteland } from '@hex/sim';
import { ART, MITE_ART } from './art.ts';

/** Pictures of the wasteland (D72), all in `public/art`. Buildings have no rails, because a track can end at any wall. */
const vector = (name: string): string => `art/${name}.svg`;
const two = (name: string): readonly string[] => [0, 1].map((i) => vector(`find-${name}-${i}`));

export const GOOD_ICONS = Object.fromEntries(wasteland.GOODS.map(({ id }) => [id, vector(`good-${id}`)])) as Record<wasteland.GoodId, string>;

/** For the build bar. The map draws tracks and aqueducts itself. */
export const LINE_ICONS: Readonly<Record<wasteland.LineKind, string>> = { track: vector('waste-track'), aqueduct: vector('waste-aqueduct'), conduit: vector('waste-conduit') };

export const WASTE_ART: WasteArt = {
  finds: { basalt: two('basalt'), quartz: two('quartz'), grove: two('grove'), burrow: two('burrow') },
  clay: vector('find-clay'),
  spire: vector('spire'),
  buildings: {
    lab: { src: vector('waste-lab') },
    stockpile: { src: vector('waste-stockpile') },
    kiln: { src: vector('waste-kiln'), glow: vector('waste-kiln-fire') },
    grinder: { src: vector('waste-grinder'), part: vector('waste-grinder-part') },
    rig: { src: vector('waste-rig'), part: vector('waste-rig-part') },
    harvester: { src: vector('waste-harvester'), glow: vector('waste-harvester-glow') },
    loom: { src: vector('waste-loom'), part: vector('waste-loom-part'), slides: true },
    wheel: { src: vector('waste-wheel'), part: vector('waste-wheel-part') },
    vat: { src: vector('waste-vat'), glow: vector('waste-vat-glow') },
    nursery: { src: vector('waste-nursery'), glow: vector('waste-nursery-glow') },
    cap: { src: vector('waste-cap'), glow: vector('waste-cap-glow') },
    furnace: { src: vector('waste-furnace'), glow: vector('waste-furnace-glow') },
    cistern: { src: vector('waste-cistern') },
  },
  mite: MITE_ART.empty,
  goods: GOOD_ICONS,
  robots: [ART.robots[0]!, { ...ART.robots[0]!, sprite: { ...ART.robots[0]!.sprite, src: vector('robot-2') }, walk: { ...ART.robots[0]!.walk!, src: vector('robot-walk-2') } }],
  shell: vector('waste-shell'),
};

/** A trial of pictures rendered from 3D models (Marcin, D96). What is not in it keeps its drawing. See `tools/look3d`. */
const solid = (name: string): string => `art/3d/${name}.webp`;
const pair = (name: string): readonly string[] => [0, 1].map((i) => solid(`find-${name}-${i}`));
const six = (name: string): readonly string[] => Array.from({ length: 6 }, (_, i) => solid(`${name}-${i}`));
const PILES = ['basalt', 'block', 'brick', 'clay', 'peat', 'quartz'] as const;

export const SOLID_ART: WasteArt = {
  ...WASTE_ART,
  ground: { land: solid('ground'), brine: solid('brine'), side: 14 * 32 },
  finds: { basalt: pair('basalt'), quartz: pair('quartz'), grove: pair('grove'), burrow: pair('burrow') },
  clay: solid('find-clay'),
  buildings: { ...WASTE_ART.buildings, stockpile: { src: solid('stockpile') }, kiln: { src: solid('kiln-0'), turned: { src: six('kiln'), glow: six('kiln-glow') } } },
  piles: Object.fromEntries(PILES.map((good) => [good, solid(`pile-${good}`)])),
};
