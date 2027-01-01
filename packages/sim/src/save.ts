import { CHANNELS } from './channels.ts';
import { CORRIDOR_TIERS } from './corridors.ts';
import { depositByCode, generateDeposits, NO_DEPOSIT } from './deposits.ts';
import { dropLongOrders, keepSides, layLongLinks, resolveSides } from './resolve.ts';
import { isStorage } from './ports.ts';
import { ECOLOGY, type EcologyField } from './ecology.ts';
import { FLEET, JOB_TICK_MS, TOOL_TIERS } from './fleet.ts';
import { distance, type Axial } from './hex.ts';
import { credit } from './economy.ts';
import { joinUp, mendSources, pruneJobs } from './jobs.ts';
import { isResourceId, scaleAmounts, sumAmounts, UNIT, type Amounts } from './resources.ts';
import type {
  CorridorStatus, GameMap, JobType, SimState, StructureStatus,
} from './state.ts';
import { isStructureKind, PICKUP_MODES, structureDef, type StructureKind } from './structures.ts';
import { isTechId, RESEARCH, techDef, type TechId } from './techs.ts';
import { terrainByCode, VOID } from './terrain.ts';
import { createInitialState, generateMap, inMap, LAND_RADIUS, ORIGIN, sourceAt, START } from './world.ts';

export const SAVE_FORMAT = 'hex-tycoon-save';
export const SAVE_VERSION = 29;

/**
 * Regions before version 24 have no sources of power (D58), and buildings before version 28 have sides
 * where there are plain walls now (D67). Before version 29 they are small (D68). Those games still load, for tests and tools, but `loadGame` refuses them. Marcin wants no migration of old games for now.
 */
export const OLDEST_PLAYABLE = 29;

export interface SaveFile {
  readonly format: typeof SAVE_FORMAT;
  readonly version: number;
  /** World seed. Saved because tick() needs the same seed to continue identically. */
  readonly seed: number;
  readonly state: SimState;
}

const DAMAGED = 'The save is damaged or incomplete.';

type Json = Record<string, unknown>;

/** Upgrades a save from version N (its key) to N + 1. The runner updates `version`. */
export type Migration = (save: Json) => Json;

/**
 * A save too old to hold a region. Migrations pass it through untouched, and once they are done
 * it gets a new region from its seed. So no migration has to know how regions are made.
 */
interface NewRegion {
  readonly newRegion: true;
  readonly tick: unknown;
  readonly elapsedMs: unknown;
}

const needsRegion = (state: unknown): state is NewRegion =>
  isObject(state) && state['newRegion'] === true;

/** Never edit a migration that has shipped. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  // Phase 0 saves held only a clock and an empty map.
  1: (save) => {
    const old = save['state'];
    if (!isObject(old)) throw new SaveError(DAMAGED);
    const { tick, elapsedMs } = old;
    return { ...save, state: { newRegion: true, tick, elapsedMs } satisfies NewRegion };
  },
  // Adds deposits, what each structure was bought for, and technologies.
  2: (save) => {
    const { state, seed } = save;
    if (needsRegion(state)) return save;
    const map = isObject(state) ? state['map'] : undefined;
    if (
      !isObject(state) || !isUint32(seed) || !isObject(map) || !isChunkSize(map['chunkSize']) ||
      !isListOf(map['chunks'], isChunkCoord) || !isListOf(state['structures'], isObject)
    ) {
      throw new SaveError(DAMAGED);
    }
    const chunks = map['chunks'];
    const deposits = generateDeposits(seed, { chunkSize: map['chunkSize'], chunks }, ORIGIN, { radius: LAND_RADIUS, rift: START.rift });
    return {
      ...save,
      state: {
        ...state,
        techs: [],
        map: {
          ...map,
          // Land the player has already seen stays as it was.
          chunks: chunks.map((chunk, c) => ({
            ...chunk,
            deposits: [...deposits[c]!]
              .map((code, i) => (String(chunk['seen'])[i] === '0' ? code : NO_DEPOSIT))
              .join(''),
          })),
        },
        structures: state['structures'].map((s) => ({ ...s, paid: paidInVersion2(s) })),
      },
    };
  },
  // One bot with paid tasks became bots with a shared queue, where a job is paid when it starts.
  3: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state)) throw new SaveError(DAMAGED);
    const { bot, structures, corridors, map, ...rest } = state;
    if (
      !isObject(bot) || !isListOf(bot['tasks'], isObject) || !isListOf(structures, isObject) ||
      !isListOf(corridors, isObject) || !isObject(map) || !isListOf(map['chunks'], isObject)
    ) {
      throw new SaveError(DAMAGED);
    }
    const refund = bot['tasks'].map((t) => t['paid']).filter(isAmounts) as Amounts[];
    const yard = structures.find((s) => s['kind'] === 'yard');
    const claimed = map['chunks'].map((c) => String(c['claimed'])).join('').split('1').length - 1;
    const beacons = structures.filter((s) => s['kind'] === 'beacon').length;
    return {
      ...save,
      state: {
        ...rest,
        map,
        structures: structures.map((s) =>
          s === yard && isAmounts(s['stock'])
            ? { ...s, stock: sumAmounts(s['stock'] as Amounts, ...refund) }
            : s,
        ),
        corridors: corridors.map((c) => ({ ...c, paid: paidInVersion3(c, structures) })),
        bots: [{ hex: bot['hex'], next: bot['next'], stepTicks: 0, spareMs: 0, job: null }],
        jobs: bot['tasks'].map(({ id, type, hex, kind }) => ({
          id, hex, staged: false, paid: {}, remainingTicks: 0,
          type: type === 'move' ? 'scout' : type,
          ...(type === 'build' ? { kind } : {}),
        })),
        tooling: 0,
        // The region opens with 7 hexes and one beacon.
        expansion: { claims: Math.max(0, claimed - 7), beacons: Math.max(0, beacons - 1) },
      },
    };
  },
  // Claim beacons were retired. What was paid for them comes back, and only claims count.
  4: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state)) throw new SaveError(DAMAGED);
    const { structures, bots, jobs, expansion } = state;
    if (
      !isListOf(structures, isObject) || !isListOf(bots, isObject) || !isListOf(jobs, isObject) ||
      !isObject(expansion)
    ) {
      throw new SaveError(DAMAGED);
    }
    const isBeacon = (s: Json) => s['kind'] === 'beacon';
    const beacons = structures.filter(isBeacon);
    const ids = beacons.map((s) => s['id']);
    // A beacon had no corridors, so only these two kinds of job can be about one.
    const isRetired = (job: unknown): job is Json =>
      isObject(job) && (isBeacon(job) || (job['type'] === 'relocate' && ids.includes(job['structure'])));
    const refund = [...beacons, ...bots.map((b) => b['job']), ...jobs]
      .flatMap((x) => (isObject(x) && (isBeacon(x) || isRetired(x)) ? [x['paid']] : []))
      .filter(isAmounts) as Amounts[];
    const yard = structures.find((s) => s['kind'] === 'yard');
    return {
      ...save,
      state: {
        ...state,
        structures: structures.filter((s) => !isBeacon(s)).map((s) =>
          s === yard && isAmounts(s['stock'])
            ? { ...s, stock: sumAmounts(s['stock'] as Amounts, ...refund) }
            : s,
        ),
        bots: bots.map((b) => (isRetired(b['job']) ? { ...b, job: null } : b)),
        jobs: jobs.filter((j) => !isRetired(j)),
        expansion: { claims: expansion['claims'] },
      },
    };
  },
  // Scouting got a range. Old scout jobs may lie beyond it, and dropping them costs nothing.
  5: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['bots'], isObject) || !isListOf(state['jobs'], isObject)) {
      throw new SaveError(DAMAGED);
    }
    const isScout = (job: unknown) => isObject(job) && job['type'] === 'scout';
    return {
      ...save,
      state: {
        ...state,
        bots: state['bots'].map((b) => ({
          ...b, maxStepTicks: null, job: isScout(b['job']) ? null : b['job'],
        })),
        jobs: state['jobs'].filter((j) => !isScout(j)),
      },
    };
  },
  // The EU bank starts empty. Goods stay in storage, where the player can send them to a depot.
  6: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (
      !isObject(state) || !isListOf(state['bots'], isObject) || !isListOf(state['jobs'], isObject) ||
      !isListOf(state['structures'], isObject) || !isObject(state['expansion'])
    ) {
      throw new SaveError(DAMAGED);
    }
    const withEu = (job: unknown) => (isObject(job) ? { ...job, paidEu: 0 } : job);
    return {
      ...save,
      state: {
        ...state,
        structures: state['structures'].map((s) => ({ ...s, refuses: [] })),
        bots: state['bots'].map((b) => ({ ...b, job: withEu(b['job']) })),
        jobs: state['jobs'].map(withEu),
        expansion: { ...state['expansion'], bankedEu: 0 },
      },
    };
  },
  // A yard stores one good. Scrap comes first, because it pays for another yard. What else a yard
  // held stays there to be spent. `deserialize` then clears corridors that cross buildings.
  7: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['structures'], isObject)) throw new SaveError(DAMAGED);
    const goodOf = ({ kind, stock }: Json) =>
      kind === 'yard' && isObject(stock)
        ? (['scrap', 'metal'].find((r) => Number(stock[r]) > 0) ?? null)
        : null;
    return {
      ...save,
      state: {
        ...state,
        structures: state['structures'].map((s) => ({ ...s, stores: goodOf(s), cutOff: false })),
      },
    };
  },
  // Adds ecology, which starts neutral everywhere.
  8: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    const map = isObject(state) ? state['map'] : undefined;
    if (!isObject(state) || !isMap(map)) throw new SaveError(DAMAGED);
    const levels = Array<number>(map.chunkSize * map.chunkSize).fill(50_000);
    return { ...save, state: { ...state, ecology: map.chunks.map(() => [...levels]) } };
  },
  // A job is paid when it is ordered. Those that waited for their price become a plan, which is
  // free until the player starts it. What a bot was working on is paid already.
  9: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['jobs'], isObject)) throw new SaveError(DAMAGED);
    return { ...save, state: { ...state, jobs: state['jobs'].map((j) => ({ ...j, staged: true })) } };
  },
  // Adds the backpack. A bot that is on a job has everything there already.
  10: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['jobs'], isObject) || !isListOf(state['bots'], isObject)) {
      throw new SaveError(DAMAGED);
    }
    const bots = state['bots'].map((bot) => {
      const { job } = bot;
      if (!isObject(job)) return bot;
      if (!isAmounts(job['paid'])) throw new SaveError(DAMAGED);
      const delivered = Object.values(job['paid']).reduce<number>((sum, n) => sum + Number(n), 0);
      return { ...bot, job: { ...job, carried: 0, delivered } };
    });
    const jobs = state['jobs'].map((job) => ({ ...job, carried: 0, delivered: 0 }));
    return { ...save, state: { ...state, bots, jobs } };
  },
  // The Scrap Burner became the Crystal Focus, which needs no fuel, makes no waste and takes no
  // corridors. Its fuel and everything paid for its corridors go back to storage.
  11: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (
      !isObject(state) || !isListOf(state['structures'], isObject) || !isListOf(state['corridors'], isObject) ||
      !isListOf(state['bots'], isObject) || !isListOf(state['jobs'], isObject) || !isObject(state['expansion'])
    ) {
      throw new SaveError(DAMAGED);
    }
    const { structures, corridors, bots, jobs } = state;
    const isBurner = (x: Json) => x['kind'] === 'burner';
    const active = bots.flatMap((b) => (isObject(b['job']) ? [b['job']] : []));
    const all = [...active, ...jobs];
    const burners = structures.filter(isBurner);
    const ids = [...burners, ...all.filter(isBurner)].map((x) => x['id']);
    const joins = ({ from, to }: Json) => ids.includes(from) || ids.includes(to);
    const cut = corridors.filter(joins);
    const cutIds = cut.map((c) => c['id']);
    const isGone = (job: unknown): boolean =>
      isObject(job) &&
      ((job['type'] === 'link' && joins(job)) || (job['type'] === 'upgrade' && cutIds.includes(job['corridor'])));
    const fuel = burners.map(({ stock }) => ({ scrap: isObject(stock) ? stock['scrap'] : 0 }));
    const back = sumAmounts(
      ...([...fuel, ...[...cut, ...all.filter(isGone)].map((x) => x['paid'])].filter(isAmounts) as Amounts[]),
    );
    const replaced = (x: Json) => (isBurner(x) ? { ...x, kind: 'focus' } : x);
    const knowsPower =
      Number(state['expansion']['claims']) >= 5 ||
      [...structures, ...all].some((x) => isBurner(x) || x['kind'] === 'pylon');
    return {
      ...save,
      state: {
        ...state,
        structures: storeInVersion12(
          structures.map((s) => (isBurner(s) ? { ...replaced(s), stock: {}, venting: false, cutOff: false } : s)),
          back,
        ),
        corridors: corridors.filter((c) => !cut.includes(c)),
        bots: bots.map((b) => {
          const { job } = b;
          return isObject(job) ? { ...b, job: isGone(job) ? null : replaced(job) } : b;
        }),
        jobs: jobs.filter((j) => !isGone(j)).map(replaced),
        techs: knowsPower ? ['power-network', ...(Array.isArray(state['techs']) ? state['techs'] : [])] : state['techs'],
      },
    };
  },
  // Adds water, but only where the player has not looked yet. Pumps that stand somewhere else run on.
  12: (save) => {
    const { state, seed } = save;
    if (needsRegion(state)) return save;
    const map = isObject(state) ? state['map'] : undefined;
    if (
      !isObject(state) || !isUint32(seed) || !isObject(map) || !isChunkSize(map['chunkSize']) ||
      !isListOf(map['chunks'], isChunkCoord)
    ) {
      throw new SaveError(DAMAGED);
    }
    const { chunkSize, chunks } = map;
    const fresh = generateMap(seed, chunkSize, chunks).chunks;
    const flood = (chunk: Json, c: number): Json => ({
      ...chunk,
      terrain: [...String(chunk['terrain'])]
        .map((code, i) => {
          const isHidden = String(chunk['seen'])[i] === '0' && String(chunk['claimed'])[i] === '0';
          return isHidden && fresh[c]!.terrain[i] === 'w' ? 'w' : code;
        })
        .join(''),
    });
    return { ...save, state: { ...state, map: { ...map, chunks: chunks.map(flood) } } };
  },
  // Buildings can be turned, and the sides of storage forced. All sides start on Auto. `deserialize`
  // then turns each building to fit its corridors.
  13: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (
      !isObject(state) || !isListOf(state['structures'], isObject) || !isListOf(state['bots'], isObject) ||
      !isListOf(state['jobs'], isObject)
    ) {
      throw new SaveError(DAMAGED);
    }
    const isStorageInVersion13 = ({ kind }: Json) => kind === 'yard' || kind === 'hub';
    const turned = (job: unknown) => (isObject(job) && job['type'] === 'build' ? { ...job, facing: 0 } : job);
    return {
      ...save,
      state: {
        ...state,
        structures: state['structures'].map((s) => ({
          ...s, facing: 0, forced: isStorageInVersion13(s) ? Array<null>(6).fill(null) : [],
        })),
        bots: state['bots'].map((b) => ({ ...b, job: turned(b['job']) })),
        jobs: state['jobs'].map(turned),
      },
    };
  },
  // Adds the speed a structure wants (D38). The first tick measures it, so until then nothing is short.
  14: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['structures'], isObject)) throw new SaveError(DAMAGED);
    return { ...save, state: { ...state, structures: state['structures'].map((s) => ({ ...s, wants: s['speed'] })) } };
  },
  // Corridors cost nothing any more (D41). What was paid for them, and for ordered links, upgrades and
  // moves, is noted as `owed`. `deserialize` puts it into storage once the save is checked.
  15: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (
      !isObject(state) || !isListOf(state['corridors'], isObject) || !isListOf(state['bots'], isObject) ||
      !isListOf(state['jobs'], isObject)
    ) {
      throw new SaveError(DAMAGED);
    }
    const owed: Amounts[] = [];
    const take = (paid: unknown) => {
      if (!isAmounts(paid)) throw new SaveError(DAMAGED);
      owed.push(paid as Amounts);
    };
    const freed = (job: unknown) => {
      if (!isObject(job) || !['link', 'upgrade', 'relocate'].includes(String(job['type']))) return job;
      take(job['paid']);
      return { ...job, paid: {}, carried: 0, delivered: 0 };
    };
    const corridors = state['corridors'].map(({ paid, ...corridor }) => {
      take(paid);
      return corridor;
    });
    const bots = state['bots'].map((b) => ({ ...b, job: freed(b['job']) }));
    const jobs = state['jobs'].map(freed);
    return { ...save, owed: sumAmounts(...owed), state: { ...state, corridors, bots, jobs } };
  },
  // Adds the pieces of longer corridors (D42). `deserialize` then lays them where long links were. A
  // Crystal Focus has a ring of its own now, so it is never without a grid.
  16: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['corridors'], isObject) || !isListOf(state['structures'], isObject)) {
      throw new SaveError(DAMAGED);
    }
    return {
      ...save,
      state: {
        ...state,
        pieces: [],
        structures: state['structures'].map((s) => (s['status'] === 'not-connected' ? { ...s, status: 'idle' } : s)),
        corridors: state['corridors'].map((c) => ({ ...c, pieces: [] })),
      },
    };
  },
  // Goods for a job are set aside at a building, and a backpack can hold goods without a job (D45).
  // Before, goods left storage when a job was ordered, and nobody noted from where. What was not
  // brought yet now waits in the oldest storage that keeps such goods. Each switch starts on.
  17: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (
      !isObject(state) || !isListOf(state['structures'], isObject) || !isListOf(state['bots'], isObject) ||
      !isListOf(state['jobs'], isObject)
    ) {
      throw new SaveError(DAMAGED);
    }
    const storage = state['structures'].filter(({ kind }) => kind === 'yard' || kind === 'hub');
    const placed = (job: unknown) => {
      if (!isObject(job)) return job;
      const { paid, carried, delivered } = job;
      if (!isAmounts(paid) || !isCount(carried) || !isCount(delivered)) throw new SaveError(DAMAGED);
      // Goods went in this order, so the numbers say which ones are where.
      const goods = ['scrap', 'metal', 'water', 'slag'].flatMap((id) => (paid[id] ? [[id, Number(paid[id])] as const] : []));
      const between = (from: number, to: number) => {
        let at = 0;
        return goods.flatMap(([id, n]) => {
          const part = Math.min(at + n, to) - Math.max(at, from);
          at += n;
          return part > 0 ? [[id, part] as const] : [];
        });
      };
      const sources = between(delivered + carried, Infinity).map(([resource, amount]) => ({
        from: (storage.find((s) => s['stores'] === resource) ?? storage[0])?.['id'] ?? null, resource, amount,
      }));
      return {
        ...job, sources, delivered: Object.fromEntries(between(0, delivered)),
        carried: Object.fromEntries(between(delivered, delivered + carried)),
      };
    };
    return {
      ...save,
      state: {
        ...state,
        pickup: {},
        jobs: state['jobs'].map(placed),
        bots: state['bots'].map((b) => ({ ...b, job: placed(b['job']), cargo: {} })),
      },
    };
  },
  // The core of the crash site gives no power any more (D48). `deserialize` pays for a Crystal Focus instead.
  18: (save) => save,
  // The order to unload the robot is new (D50). Nothing in older saves changes.
  19: (save) => save,
  // Three technologies replace the first ones, and Belt and Trunk need one of them (D53).
  20: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    const { techs, expansion, corridors, pieces, jobs, bots } = isObject(state) ? state : {} as Json;
    if (
      !isObject(state) || !Array.isArray(techs) || !isObject(expansion) || !isCount(expansion['bankedEu']) ||
      !isListOf(corridors, isObject) || !isListOf(pieces, isObject) || !isListOf(jobs, isObject) || !isListOf(bots, isObject)
    ) {
      throw new SaveError(DAMAGED);
    }
    const old = ['better-processing', 'better-venting', 'high-flow-recycling'];
    const upgraded = [...corridors, ...pieces].some((c) => c['tier'] !== 0) ||
      [...jobs, ...bots.map((b) => b['job'])].some((j) => isObject(j) && j['type'] === 'upgrade');
    return {
      ...save,
      state: {
        ...state,
        techs: [
          ...techs.filter((t) => !old.includes(t)),
          ...(techs.includes(old[0]) || techs.includes(old[1]) ? ['waste-relief'] : []),
          ...(upgraded ? ['logistic-channel'] : []),
        ],
        // Nothing takes the place of High-flow Recycling, so its price comes back.
        expansion: { ...expansion, bankedEu: expansion['bankedEu'] + (techs.includes(old[2]) ? 1_200_000_000 : 0) },
      },
    };
  },
  // Studios use up Components, and one technology at a time is worked on (D54). What was bought stays known.
  21: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['structures'], isObject)) throw new SaveError(DAMAGED);
    return {
      ...save,
      state: {
        ...state,
        research: { active: null, progress: {} },
        structures: state['structures'].map((s) => (s['kind'] === 'studio' ? { ...s, stock: { metal: 0 } } : s)),
      },
    };
  },
  // An order to unload can have an amount, and there are orders to load (D55).
  22: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['jobs'], isObject) || !isListOf(state['bots'], isObject)) throw new SaveError(DAMAGED);
    const whole = (job: Json) => (job['type'] === 'unload' ? { ...job, amount: null } : job);
    return {
      ...save,
      state: {
        ...state,
        jobs: state['jobs'].map(whole),
        bots: state['bots'].map((b) => (isObject(b['job']) ? { ...b, job: whole(b['job']) } : b)),
      },
    };
  },
  // A tap notes the source that it stands on (D58). An older region has none.
  23: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['structures'], isObject)) throw new SaveError(DAMAGED);
    return { ...save, state: { ...state, structures: state['structures'].map((s) => ({ ...s, source: null })) } };
  },
  // Pairs that the player unlinked are remembered (D61). Older saves do not know them.
  24: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state)) throw new SaveError(DAMAGED);
    return { ...save, state: { ...state, unlinked: [] } };
  },
  // A corridor notes which goods it moved in the last tick (D64). The next tick fills it in.
  25: (save) => {
    const { state } = save;
    if (needsRegion(state)) return save;
    if (!isObject(state) || !isListOf(state['corridors'], isObject)) throw new SaveError(DAMAGED);
    return { ...save, state: { ...state, corridors: state['corridors'].map((c) => ({ ...c, moved: {} })) } };
  },
  // There are orders to walk somewhere (D65). Nothing in an older save changes.
  26: (save) => save,
  // Walls lost their ports, and the Basalt Extractor is gone (D67). `loadGame` refuses games from before, so nothing is fitted.
  27: (save) => save,
  // Regions are large hexagons (D68). An older one keeps its shape, and `loadGame` refuses it.
  28: (save) => save,
};

/** Fixed prices of version 2, in micro-units. Ids 1 and 2 came free with the region. */
function paidInVersion2({ id, kind }: Json): Json {
  const prices: Record<string, Json> = {
    smelter: { scrap: 30_000_000 }, yard: { scrap: 20_000_000 }, beacon: { metal: 20_000_000 },
  };
  return id === 1 || id === 2 ? {} : (prices[String(kind)] ?? {});
}

/** Puts each good in the oldest yard that stores it, else in a free one, else in the oldest. */
function storeInVersion12(structures: readonly Json[], amounts: Amounts): Json[] {
  const list = [...structures];
  for (const [good, amount] of Object.entries(amounts)) {
    if (amount === 0) continue;
    const yards = list.filter((s) => s['kind'] === 'yard');
    const yard =
      yards.find((s) => s['stores'] === good) ?? yards.find((s) => s['stores'] === null) ?? yards[0];
    if (!yard || !isAmounts(yard['stock'])) throw new SaveError(DAMAGED);
    const stock = sumAmounts(yard['stock'] as Amounts, { [good]: amount });
    list[list.indexOf(yard)] = { ...yard, stock, stores: yard['stores'] ?? good };
  }
  return list;
}

/** Corridor prices of version 3 per hex, tier by tier, in micro-units. */
function paidInVersion3({ from, to, tier }: Json, structures: readonly Json[]): Amounts {
  const [a, b] = [from, to].map((id) => structures.find((s) => s['id'] === id)?.['hex']);
  if (!isAxial(a) || !isAxial(b) || !isCount(tier)) throw new SaveError(DAMAGED);
  const length = distance(a, b);
  const metal = [0, 1, 4][tier] ?? 0;
  return {
    scrap: length * 1_000_000,
    ...(metal > 0 ? { metal: metal * length * 1_000_000 } : {}),
  };
}

export class SaveError extends Error {
  override readonly name: string = 'SaveError';
}

/** The save is fine, but its game cannot go on in this build. */
export class OutdatedError extends SaveError {
  override readonly name = 'OutdatedError';
}

export function serialize(state: SimState, seed: number): string {
  const save: SaveFile = { format: SAVE_FORMAT, version: SAVE_VERSION, seed, state };
  return JSON.stringify(save);
}

function parse(json: string): Json {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SaveError('The save is not valid JSON.');
  }
  if (!isObject(raw) || raw['format'] !== SAVE_FORMAT) {
    throw new SaveError('This file is not a save from this game.');
  }
  return raw;
}

/** Parses, migrates and validates a save. Throws SaveError on anything unusable. */
export function deserialize(json: string): SaveFile {
  const raw = parse(json);
  let save = migrate(raw);
  const { state, seed } = save;
  if (needsRegion(state)) {
    if (!isUint32(seed)) throw new SaveError(DAMAGED);
    const { tick, elapsedMs } = state;
    save = { ...save, state: { ...createInitialState(seed), tick, elapsedMs } };
  }
  assertSave(save);
  const version = raw['version'] as number;
  const { format, seed: world } = save;
  let { state: loaded } = save;
  // Before version 16 corridors had a price. All of it comes back here, once: the next save is a new one (D41).
  if (version < 16) loaded = credit(loaded, (save['owed'] ?? {}) as Amounts);
  // Before version 17 a link could join buildings apart from each other (D42).
  if (version < 17) loaded = dropLongOrders(loaded);
  // Before version 13 a pump could be ordered anywhere. What was paid for such an order comes back.
  if (version < 13) loaded = pruneJobs(loaded);
  // Before version 14 buildings had no fixed sides (D33). This runs once: the next save is a new one.
  if (version < 14) loaded = resolveSides(loaded);
  // Before version 25 Grinders and Extractors had other sides (D62).
  else if (version < 25) loaded = keepSides(loaded);
  // Links side by side come first, so that they do not hide the warning of one that is cut.
  if (version < 17) loaded = layLongLinks(joinUp(loaded));
  loaded = joinUp(loaded);
  // Before version 18 nobody noted where goods for a job came from. The place it got may not reach the site (D45).
  if (version < 18) loaded = mendSources(loaded);
  // Before version 19 the core made power. A base that used any gets the price of a Crystal Focus, so it never stands still for good (D48).
  if (version < 19 && loaded.structures.some((s) => structureDef(s.kind).power?.uses)) {
    loaded = credit(loaded, scaleAmounts(structureDef('focus').cost, UNIT));
  }
  return { format, version: SAVE_VERSION, seed: world, state: loaded };
}

/** Loads a game to play on. Throws SaveError on anything unusable, and on a game from before the large regions of D68. */
export function loadGame(json: string): SaveFile {
  // The version comes first: such a game may hold buildings that are gone.
  const { version } = parse(json);
  if (isCount(version) && version < OLDEST_PLAYABLE) {
    throw new OutdatedError('That game is from before the large map and cannot go on');
  }
  return deserialize(json);
}

/** The last two arguments exist so tests can exercise migrations before one ships. */
export function migrate(
  save: Json,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  target: number = SAVE_VERSION,
): Json {
  const start = save['version'];
  if (!isCount(start) || start < 1) throw new SaveError('The save has no valid version.');
  if (start > target) {
    throw new SaveError(`The save is version ${start}, newer than this build (${target}).`);
  }
  let current = save;
  for (let version = start; version < target; version++) {
    const step = migrations[version];
    if (!step) throw new SaveError(`No migration from save version ${version}.`);
    current = { ...step(current), version: version + 1 };
  }
  return current;
}

const STRUCTURE_STATUS: Readonly<Record<StructureStatus, true>> = {
  idle: true, packed: true, running: true, 'short-input': true, 'output-full': true, 'waste-full': true,
  'off-grid': true, 'short-power': true, 'spare-power': true,
};
const CORRIDOR_STATUS: Readonly<Record<CorridorStatus, true>> = {
  idle: true, flowing: true, limited: true, blocked: true, filtered: true,
};

type Check = (value: unknown) => boolean;

/** What each type of job has to carry. Ids may point to structures that are still planned. */
const JOB_FIELDS: Readonly<
  Record<JobType, (job: Json, is: Record<'hex' | 'site' | 'structure' | 'corridor', Check>) => boolean>
> = {
  scout: (job, is) => is.hex(job['hex']),
  signal: (job, is) => is.hex(job['hex']),
  gather: (job, is) => is.hex(job['hex']),
  grind: (job, is) => is.hex(job['hex']),
  claim: (job, is) => is.hex(job['hex']),
  walk: (job, is) => is.hex(job['hex']),
  build: (job, is) => is.hex(job['hex']) && isStructureKind(job['kind']) && isSide(job['facing']),
  lay: ({ hex, in: takes, out, channel }, is) => is.hex(hex) && isBend(takes, out) && isChannel(channel),
  relocate: (job, is) => is.hex(job['hex']) && is.structure(job['structure']),
  link: ({ from, to, channel }, is) => is.site(from) && is.site(to) && isChannel(channel),
  load: (job, is) => is.structure(job['structure']) && isResourceId(job['resource']),
  unload: ({ structure, resource, amount }, is) => is.structure(structure) && isResourceId(resource) && (amount === null || isCount(amount)),
  upgrade: (job, is) => is.corridor(job['corridor']),
  retool: () => true,
};

/** Null, or a good that a structure limited to one good can take. */
const isGoodFor = (kind: StructureKind, good: unknown): boolean => {
  const { singleItem, slots } = structureDef(kind);
  return good === null || (singleItem === true && slots.some((s) => s.accepts && s.resource === good));
};

const isSide = (value: unknown): boolean => isCount(value) && value < 6;

const isBend = (takes: unknown, out: unknown): boolean => isSide(takes) && isSide(out) && takes !== out;

/** One entry per side for storage, and none for other buildings. */
const isForced = (kind: StructureKind, sides: unknown): boolean =>
  Array.isArray(sides) && sides.length === (isStorage(kind) ? 6 : 0) &&
  sides.every((way) => way === null || way === 'in' || way === 'out');

/** Only what can be researched and is not known yet, with less used up than it needs. */
const isResearch = (research: unknown, techs: readonly unknown[]): boolean => {
  const isOpen = (id: unknown): id is TechId => RESEARCH.some((t) => t === id) && !techs.includes(id);
  return isObject(research) && (research['active'] === null || isOpen(research['active'])) &&
    isObject(research['progress']) && Object.entries(research['progress']).every(([id, used]) =>
    isOpen(id) && isCount(used) && used < techDef(id).components! * UNIT);
};

const isTier = (value: unknown): boolean => isCount(value) && value < CORRIDOR_TIERS.length;

const isChannel = (value: unknown): boolean => CHANNELS.some(({ id }) => id === value);

function assertSave(save: Json): asserts save is Json & SaveFile {
  if (!isUint32(save['seed']) || !isState(save['state'])) throw new SaveError(DAMAGED);
}

function isState(state: unknown): state is SimState {
  if (!isObject(state)) return false;
  const { map, structures, pieces, corridors, bots, jobs, tooling, expansion, nextId, techs } = state;
  if (!isCount(state['tick']) || !isCount(state['elapsedMs']) || !isCount(nextId)) return false;
  if (!isMap(map) || !isEcology(state['ecology'], map)) return false;

  const isHex = (hex: unknown): hex is Axial =>
    isAxial(hex) && inMap(map, hex);
  const structureIds = new Set<unknown>();
  const pieceIds = new Set<unknown>();
  const corridorIds = new Set<unknown>();
  const taken = new Set<number>();
  /** Ids are unique and below nextId, so a new one can never collide. */
  const isNewId = (id: unknown): id is number => {
    if (!isCount(id) || id >= nextId || taken.has(id)) return false;
    taken.add(id);
    return true;
  };

  return (
    Array.isArray(structures) &&
    structures.every((s: unknown) => {
      if (!isObject(s) || !isNewId(s['id']) || !isStructureKind(s['kind'])) return false;
      structureIds.add(s['id']);
      const { stock } = s;
      return (
        isHex(s['hex']) && s['source'] === (structureDef(s['kind']).taps ? sourceAt(map, s['hex']) : null) && isAmounts(stock) && isAmounts(s['paid']) &&
        isListOf(s['refuses'], isResourceId) && isGoodFor(s['kind'], s['stores']) &&
        structureDef(s['kind']).slots.every((slot) => stock[slot.resource] !== undefined) &&
        isKey(STRUCTURE_STATUS, s['status']) && isCount(s['speed']) && isCount(s['wants']) &&
        typeof s['venting'] === 'boolean' && typeof s['cutOff'] === 'boolean' &&
        isSide(s['facing']) && isForced(s['kind'], s['forced'])
      );
    }) &&
    Array.isArray(pieces) &&
    pieces.every((p: unknown) => {
      if (!isObject(p) || !isNewId(p['id'])) return false;
      pieceIds.add(p['id']);
      const { hex, in: takes, out, channel, tier } = p;
      return isHex(hex) && isBend(takes, out) && isChannel(channel) && isTier(tier);
    }) &&
    Array.isArray(corridors) &&
    corridors.every((c: unknown) => {
      if (!isObject(c) || !isNewId(c['id'])) return false;
      corridorIds.add(c['id']);
      const { from, to, channel, tier } = c;
      return (
        structureIds.has(from) && structureIds.has(to) && isChannel(channel) &&
        isTier(tier) && Array.isArray(c['pieces']) && c['pieces'].every((p: unknown) => pieceIds.has(p)) &&
        isCount(c['flow']) && isAmounts(c['moved']) && isKey(CORRIDOR_STATUS, c['status'])
      );
    }) &&
    Array.isArray(state['unlinked']) && state['unlinked'].every((pair: unknown) =>
      Array.isArray(pair) && pair.length === 2 && pair[0] < pair[1] && pair.every((id) => structureIds.has(id))) &&
    isObject(state['pickup']) && Object.entries(state['pickup']).every(([kind, mode]) =>
      isStructureKind(kind) && PICKUP_MODES.some((m) => m === mode)) &&
    isListOf(techs, isTechId) && new Set(techs).size === techs.length && isResearch(state['research'], techs) &&
    isObject(expansion) && isCount(expansion['claims']) && isCount(expansion['bankedEu']) &&
    isCount(tooling) && tooling < TOOL_TIERS.length &&
    isListOf(bots, isObject) && bots.length >= 1 && bots.length <= FLEET.maxBots &&
    bots.every(
      (bot) =>
        isHex(bot['hex']) && (bot['next'] === null || isHex(bot['next'])) &&
        isCount(bot['stepTicks']) &&
        (bot['maxStepTicks'] === null || (isCount(bot['maxStepTicks']) && bot['maxStepTicks'] >= 1)) && isCount(bot['spareMs']) && bot['spareMs'] < JOB_TICK_MS &&
        isAmounts(bot['cargo']),
    ) &&
    isListOf(jobs, isObject) &&
    areJobs([...bots.flatMap((bot) => (bot['job'] === null ? [] : [bot['job']])), ...jobs])
  );

  function areJobs(list: unknown[]): boolean {
    if (!isListOf(list, isObject)) return false;
    const planned = new Set(list.filter((j) => j['type'] === 'build').map((j) => j['id']));
    const is = {
      hex: isHex,
      structure: (id: unknown) => structureIds.has(id),
      site: (id: unknown) => structureIds.has(id) || planned.has(id),
      corridor: (id: unknown) => corridorIds.has(id),
    };
    return list.every(
      (job) =>
        isNewId(job['id']) && isKey(JOB_FIELDS, job['type']) &&
        JOB_FIELDS[job['type'] as JobType](job, is) &&
        typeof job['staged'] === 'boolean' && isAmounts(job['paid']) && isCount(job['paidEu']) &&
        isCount(job['remainingTicks']) && isAmounts(job['carried']) && isAmounts(job['delivered']) &&
        isListOf(job['sources'], isObject) && job['sources'].every(({ from, resource, amount }) =>
          (from === null || structureIds.has(from)) && isResourceId(resource) && isCount(amount)),
    );
  }
}

function isMap(map: unknown): map is GameMap {
  if (!isObject(map) || !isChunkSize(map['chunkSize'])) return false;
  const cells = map['chunkSize'] * map['chunkSize'];
  const isLayer = (text: unknown, valid: (char: string) => boolean) =>
    typeof text === 'string' && text.length === cells && [...text].every(valid);
  const isFlag = (char: string) => char === '0' || char === '1';
  return (
    Array.isArray(map['chunks']) &&
    map['chunks'].every(
      (c: unknown) =>
        isChunkCoord(c) &&
        isLayer(c['terrain'], (char) => char === VOID || terrainByCode(char) !== undefined) &&
        isLayer(c['deposits'], (char) => char === NO_DEPOSIT || depositByCode(char) !== undefined) &&
        isLayer(c['seen'], (char) => isFlag(char) || char === '2') && isLayer(c['claimed'], isFlag),
    )
  );
}

const isEcology = (field: unknown, { chunks, chunkSize }: GameMap): field is EcologyField =>
  Array.isArray(field) && field.length === chunks.length &&
  field.every(
    (levels: unknown) =>
      Array.isArray(levels) && levels.length === chunkSize * chunkSize &&
      levels.every((n) => isCount(n) && n <= ECOLOGY.max),
  );

const isAxial = (value: unknown): value is Axial =>
  isObject(value) && isInteger(value['q']) && isInteger(value['r']);

const isChunkSize = (value: unknown): value is number => isCount(value) && value >= 1;

const isChunkCoord = (value: unknown): value is Json & { cq: number; cr: number } =>
  isObject(value) && isInteger(value['cq']) && isInteger(value['cr']);

const isListOf = <T>(value: unknown, valid: (item: unknown) => item is T): value is T[] =>
  Array.isArray(value) && value.every(valid);

function isAmounts(value: unknown): value is Json {
  return isObject(value) && Object.entries(value).every(([id, n]) => isResourceId(id) && isCount(n));
}

function isKey(record: object, value: unknown): boolean {
  return typeof value === 'string' && Object.hasOwn(record, value);
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isUint32(value: unknown): value is number {
  return isCount(value) && value <= 0xffffffff;
}
