import type { ArtManifest, CarrierArt, ChannelShape, Sprite } from '@hex/render';
import type { ResourceId, StructureKind } from '@hex/sim';

/**
 * Which file shows what. To add a picture, put an SVG, WebP or PNG with a transparent background in
 * `public/art/` and name it here instead of a null. Everything that is null is drawn as a shape.
 * An SVG needs a width and a height, and no ports or arrows. Others should have about 1024 pixels for
 * each side: at the closest zoom the edge of a hex is 200 pixels long, and twice that on a screen with
 * double density.
 * A vector picture is only the machine, so that the tile of the map shows around it.
 */

const file = (name: string): string => `art/${name}.webp`;
const vector = (name: string): string => `art/${name}.svg`;

/**
 * Vector pictures are 250 wide. The tile they are drawn for has a radius of 116, and gets 0.97 of a hex on
 * the map, where the walls with the ports are.
 */
const VECTOR_SIZE = (0.97 * 250) / 116;

/** The hex of a track is exactly a hex of the map, so that rails meet. */
const TRACK_SIZE = 2;

/** Tracks for Cargo Mites (D64). All tiers share them until one has pictures of its own. */
const TRACK: Readonly<Record<ChannelShape, Sprite | null>> = {
  straight: { src: file('track'), size: TRACK_SIZE },
  bend: { src: file('track-bend'), size: TRACK_SIZE },
  // Not in the game yet: connectors with several ways in or out come with later research.
  'junction-y': null, 'junction-fan': null, 'junction-left': null, 'junction-right': null,
  'junction-4-fan': null, 'junction-4-skew': null, 'junction-4-cross': null,
};

/** Made from the sheet of Cargo Mites. Its four stances are nearly alike, so the legs were moved for each frame. */
const mite = (good: string): CarrierArt => ({ src: file(`mite-${good}`), frames: 4, width: 0.96, height: 0.672 });

export const ART: ArtManifest = {
  buildings: {
    extractor: {
      tiers: [{
        base: {
          src: vector('extractor'), size: VECTOR_SIZE,
          motion: { src: vector('extractor-arm'), frames: 8, ticks: 2, box: [90 / 250, 10 / 250, 80 / 250, 105 / 250] },
        },
        // A state gets a picture of its own like this: states: { no_power: { src: vector('extractor-no-power'), size: VECTOR_SIZE } }
      }],
    },
    smelter: {
      tiers: [{
        base: {
          src: vector('grinder'), size: VECTOR_SIZE,
          motion: { src: vector('grinder-rollers'), frames: 6, ticks: 1, box: [95 / 250, 95 / 250, 60 / 250, 60 / 250] },
        },
      }],
    },
    clamp: {
      tiers: [{
        base: {
          src: vector('clamp'), size: VECTOR_SIZE,
          motion: { src: vector('clamp-core'), frames: 6, ticks: 3, box: [110 / 250, 110 / 250, 30 / 250, 30 / 250] },
        },
      }],
    },
    depot: { tiers: [{ base: { src: vector('depot'), size: VECTOR_SIZE } }] },
    yard: null, hub: null, processor: null, focus: null, pylon: null,
    pump: null, recycler: null, wetland: null, studio: null, basalt: null, junction: null,
  },
  channels: [TRACK, TRACK, TRACK], // Haul, Belt, Trunk
  carriers: { scrap: mite('scrap'), metal: mite('metal'), slag: mite('slag'), water: null },
  robots: [null, null, null], // for 1, 2 and 3 hexes. The game has only the first so far.
};

/** Small square pictures for buttons and slots. */
export const THUMBS: {
  readonly buildings: Readonly<Partial<Record<StructureKind, string>>>;
  readonly goods: Readonly<Partial<Record<ResourceId, string>>>;
  readonly robot: string | null;
} = {
  buildings: {
    extractor: vector('extractor-thumb'), smelter: vector('grinder-thumb'),
    clamp: vector('clamp-thumb'), depot: vector('depot-thumb'),
  },
  goods: { scrap: file('scrap-thumb'), metal: file('metal-thumb'), slag: file('slag-thumb') },
  robot: null,
};
