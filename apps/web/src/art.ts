import type { ArtManifest, BuildingArt, CarrierArt, ChannelShape, Motion, Sprite } from '@hex/render';
import { RESOURCES, STRUCTURES, type ResourceId, type StructureKind } from '@hex/sim';

/**
 * Which file shows what. To add a picture, put an SVG, WebP or PNG with a transparent background in
 * `public/art/` and name it here instead of a null. Everything that is null is drawn as a shape.
 * An SVG needs a width and a height, rails to the walls with ports, and no arrows. Others should have about 1024 pixels for
 * each side: at the closest zoom the edge of a hex is 200 pixels long, and twice that on a screen with
 * double density.
 * A vector picture is only the machine, so that the tile of the map shows around it.
 */

const vector = (name: string): string => `art/${name}.svg`;

/**
 * Vector pictures are 250 wide. The tile they are drawn for has a radius of 116, and gets 0.97 of a hex on
 * the map, where the walls with the ports are.
 */
const VECTOR_SIZE = (0.97 * 250) / 116;

/** A track goes from wall to wall and a little over them, on to the belts of buildings. */
const TRACK_SIZE = 250 / 116;

/** Belts for Cargo Mites (D64), as wide as those that buildings bring, so that both make one line. All tiers share them until one has pictures of its own. */
const TRACK: Readonly<Record<ChannelShape, Sprite | null>> = {
  straight: { src: vector('track'), size: TRACK_SIZE },
  bend: { src: vector('track-bend'), size: TRACK_SIZE },
  // Not in the game yet: connectors with several ways in or out come with later research.
  'junction-y': null, 'junction-fan': null, 'junction-left': null, 'junction-right': null,
  'junction-4-fan': null, 'junction-4-skew': null, 'junction-4-cross': null,
};

/** Three legs step while the other three push. */
const mite = (good: string): CarrierArt => ({ src: vector(`mite-${good}`), frames: 4, width: 0.76, height: 0.6587 });

/** Worker Mites on the test page (D71): with empty bags, and with full ones. */
export const MITE_ART = { empty: mite('empty'), loaded: mite('clay') };

/** A building where nothing moves. */
const still = (name: string): BuildingArt => ({ tiers: [{ base: { src: vector(name), size: VECTOR_SIZE } }] });

/** A building with a part that moves, in a file of its own. The box is where it goes, in units of the drawing. */
const running = (name: string, frames: number, ticks: number, [left, top, width, height]: Motion['box']): BuildingArt => ({
  tiers: [{
    base: {
      src: vector(name), size: VECTOR_SIZE,
      motion: { src: vector(`${name}-part`), frames, ticks, box: [left / 250, top / 250, width / 250, height / 250] },
    },
  }],
});

/** It digs in Scrap and in Basalt Rock. */
const EXTRACTOR = running('extractor', 8, 2, [56, 29.2, 138, 138]);

export const ART: ArtManifest = {
  buildings: {
    // A state gets a picture of its own like this: { tiers: [{ base, states: { no_power: { src: vector('extractor-no-power'), size: VECTOR_SIZE } } }] }
    extractor: EXTRACTOR,
    smelter: running('grinder', 6, 1, [74.3, 92.5, 101.4, 65]),
    clamp: {
      tiers: [{
        base: {
          src: vector('clamp'), size: VECTOR_SIZE,
          motion: { src: vector('clamp-core'), frames: 6, ticks: 3, box: [105.5 / 250, 105.5 / 250, 39 / 250, 39 / 250] },
        },
      }],
    },
    depot: still('depot'),
    yard: still('yard'), hub: still('hub'), pylon: still('pylon'), junction: still('junction'),
    processor: running('processor', 8, 2, [89.9, 89.9, 70.2, 70.2]),
    pump: running('pump', 6, 1, [88.6, 88.6, 72.8, 72.8]),
    recycler: running('recycler', 6, 1, [69.1, 89.9, 83.2, 70.2]),
    wetland: running('wetland', 6, 4, [92.5, 99, 72.8, 54.6]),
    studio: running('studio', 8, 2, [86, 86, 61.1, 61.1]),
    focus: running('focus', 6, 3, [91.2, 91.2, 67.6, 67.6]),
  },
  channels: [TRACK, TRACK, TRACK], // Haul, Belt, Trunk
  carriers: { scrap: mite('scrap'), metal: mite('metal'), slag: mite('slag'), water: null },
  // For 1, 2 and 3 hexes. The game has only the first so far.
  robots: [{ hexes: 1, sprite: { src: vector('robot'), size: 1.9 }, walk: { src: vector('robot-walk'), frames: 8, stride: 0.75 } }, null, null],
};

/** Buildings whose files have another name than their id. */
const THUMB_NAMES: Readonly<Partial<Record<StructureKind, string>>> = { smelter: 'grinder' };

/** Small square pictures for buttons and slots. */
export const THUMBS: {
  readonly buildings: Readonly<Partial<Record<StructureKind, string>>>;
  readonly goods: Readonly<Partial<Record<ResourceId, string>>>;
  readonly robot: string | null;
} = {
  buildings: Object.fromEntries(STRUCTURES.map(({ id }) => [id, vector(`${THUMB_NAMES[id] ?? id}-thumb`)])),
  goods: Object.fromEntries(RESOURCES.map(({ id }) => [id, vector(`${id}-thumb`)])),
  robot: vector('robot-thumb'),
};
