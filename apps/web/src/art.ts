import type { ArtManifest, CarrierArt, ChannelShape, Sprite } from '@hex/render';
import type { ResourceId, StructureKind } from '@hex/sim';

/**
 * Which file shows what. To add a picture, put a WebP or PNG with a transparent background in
 * `public/art/` and name it here instead of a null. Everything that is null is drawn as a shape.
 * It should have about 1024 pixels for each side: at the closest zoom the edge of a hex is 200 pixels
 * long, and twice that on a screen with double density.
 * A picture of a building includes the hex it stands on, with a flat top like the hexes of the map (D57).
 */

const file = (name: string): string => `art/${name}.webp`;

/** With this size the hex on both pictures is 0.97 of a hex on the map. It is exactly regular, so it fits however it is turned. */
const PICTURE_SIZE = 1.964;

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
          src: file('extractor'), size: PICTURE_SIZE,
          motion: { src: file('extractor-arm'), frames: 8, ticks: 2, box: [792 / 1024, 259 / 1024, 186 / 1024, 336 / 1024] },
        },
        // A state gets a picture of its own like this: states: { no_power: { src: file('extractor-no-power'), size: PICTURE_SIZE } }
      }],
    },
    smelter: {
      tiers: [{
        base: {
          src: file('grinder'), size: PICTURE_SIZE,
          motion: { src: file('grinder-rollers'), frames: 6, ticks: 1, box: [403 / 1024, 346 / 1024, 219 / 1024, 157 / 1024] },
        },
      }],
    },
    yard: null, hub: null, processor: null, depot: null, focus: null, clamp: null, pylon: null,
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
  buildings: { extractor: file('extractor-thumb'), smelter: file('grinder-thumb') },
  goods: { scrap: file('scrap-thumb'), metal: file('metal-thumb'), slag: file('slag-thumb') },
  robot: null,
};
