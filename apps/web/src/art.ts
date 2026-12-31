import type { ArtManifest, ChannelShape, Sprite } from '@hex/render';
import type { ResourceId, StructureKind } from '@hex/sim';

/**
 * Which file shows what. To add a picture, put a WebP or PNG with a transparent background in
 * `public/art/` and name it here instead of a null. Everything that is null is drawn as a shape.
 * It should have about 1024 pixels for each side: at the closest zoom the edge of a hex is 200 pixels
 * long, and twice that on a screen with double density.
 * Hexes on the map have a corner at the top, so a picture shows only the machine, without a hex below it.
 */

const file = (name: string): string => `art/${name}.webp`;

/** Both sheets were cut at the same scale, so that the machines fit each other. */
const MACHINE_SIZE = 1.78;

/** No channel has a picture yet. A tier is one more of these. */
const NO_CHANNEL: Readonly<Record<ChannelShape, Sprite | null>> = {
  straight: null, bend: null, 'sharp-bend': null,
  // Not in the game yet: connectors with several ways in or out come with later research.
  'junction-y': null, 'junction-fan': null, 'junction-left': null, 'junction-right': null,
  'junction-4-fan': null, 'junction-4-skew': null, 'junction-4-cross': null,
};

export const ART: ArtManifest = {
  buildings: {
    extractor: {
      tiers: [{
        base: {
          src: file('extractor'), size: MACHINE_SIZE,
          motion: { src: file('extractor-arm'), frames: 8, ticks: 2, box: [802 / 1024, 226 / 1024, 207 / 1024, 384 / 1024] },
        },
        // A state gets a picture of its own like this: states: { no_power: { src: file('extractor-no-power'), size: MACHINE_SIZE } }
      }],
    },
    smelter: {
      tiers: [{
        base: {
          src: file('grinder'), size: MACHINE_SIZE,
          motion: { src: file('grinder-rollers'), frames: 6, ticks: 1, box: [392 / 1024, 354 / 1024, 241 / 1024, 179 / 1024] },
        },
      }],
    },
    yard: null, hub: null, processor: null, depot: null, focus: null, pylon: null,
    pump: null, recycler: null, wetland: null, studio: null, basalt: null,
  },
  channels: [NO_CHANNEL, NO_CHANNEL, NO_CHANNEL], // Haul, Belt, Trunk
  robots: [null, null, null], // for 1, 2 and 3 hexes. The game has only the first so far.
};

/** Small square pictures for buttons and slots. */
export const THUMBS: {
  readonly buildings: Readonly<Partial<Record<StructureKind, string>>>;
  readonly goods: Readonly<Partial<Record<ResourceId, string>>>;
  readonly robot: string | null;
} = {
  buildings: { extractor: file('extractor-thumb'), smelter: file('grinder-thumb') },
  goods: { scrap: file('scrap-thumb'), metal: file('metal-thumb') },
  robot: null,
};
