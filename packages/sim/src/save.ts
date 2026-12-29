import { CHANNELS } from './channels.ts';
import { CORRIDOR_TIERS } from './corridors.ts';
import type { Axial } from './hex.ts';
import { isResourceId } from './resources.ts';
import type {
  CorridorStatus, GameMap, SimState, StructureStatus, TaskType,
} from './state.ts';
import { isStructureKind, structureDef } from './structures.ts';
import { terrainByCode } from './terrain.ts';
import { createInitialState, inMap } from './world.ts';

export const SAVE_FORMAT = 'hex-tycoon-save';
export const SAVE_VERSION = 2;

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

/** Never edit a migration that has shipped. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  // Phase 0 saves held only a clock and an empty map, so they get a new region from their seed.
  // This calls live code: before the state shape changes again, freeze what it returns today.
  1: (save) => {
    const old = save['state'];
    const seed = save['seed'];
    if (!isObject(old) || !isUint32(seed)) throw new SaveError(DAMAGED);
    const { tick, elapsedMs } = old;
    return { ...save, state: { ...createInitialState(seed), tick, elapsedMs } };
  },
};

export class SaveError extends Error {
  override readonly name = 'SaveError';
}

export function serialize(state: SimState, seed: number): string {
  const save: SaveFile = { format: SAVE_FORMAT, version: SAVE_VERSION, seed, state };
  return JSON.stringify(save);
}

/** Parses, migrates and validates a save. Throws SaveError on anything unusable. */
export function deserialize(json: string): SaveFile {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SaveError('The save is not valid JSON.');
  }
  if (!isObject(raw) || raw['format'] !== SAVE_FORMAT) {
    throw new SaveError('This file is not a save from this game.');
  }
  const save = migrate(raw);
  assertSave(save);
  return save;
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
  idle: true, running: true, 'short-input': true, 'output-full': true, 'waste-full': true,
};
const CORRIDOR_STATUS: Readonly<Record<CorridorStatus, true>> = {
  idle: true, flowing: true, limited: true, blocked: true,
};
const TASK_TYPES: Readonly<Record<TaskType, true>> = { move: true, build: true, claim: true };

function assertSave(save: Json): asserts save is Json & SaveFile {
  if (!isUint32(save['seed']) || !isState(save['state'])) throw new SaveError(DAMAGED);
}

function isState(state: unknown): state is SimState {
  if (!isObject(state)) return false;
  const { map, structures, corridors, bot, nextId } = state;
  if (!isCount(state['tick']) || !isCount(state['elapsedMs']) || !isCount(nextId)) return false;
  if (!isMap(map)) return false;

  const isHex = (hex: unknown): hex is Axial =>
    isObject(hex) && isInteger(hex['q']) && isInteger(hex['r']) &&
    inMap(map, { q: hex['q'], r: hex['r'] });
  const structureIds = new Set<number>();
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
        isHex(s['hex']) && isAmounts(stock) &&
        structureDef(s['kind']).slots.every((slot) => stock[slot.resource] !== undefined) &&
        isKey(STRUCTURE_STATUS, s['status']) && isCount(s['speed']) &&
        typeof s['venting'] === 'boolean'
      );
    }) &&
    Array.isArray(corridors) &&
    corridors.every((c: unknown) => {
      if (!isObject(c) || !isNewId(c['id'])) return false;
      const { from, to, channel, tier } = c;
      return (
        isCount(from) && structureIds.has(from) && isCount(to) && structureIds.has(to) &&
        CHANNELS.some(({ id }) => id === channel) &&
        isCount(tier) && tier < CORRIDOR_TIERS.length &&
        isCount(c['flow']) && isKey(CORRIDOR_STATUS, c['status'])
      );
    }) &&
    isObject(bot) && isHex(bot['hex']) &&
    (bot['next'] === null || isHex(bot['next'])) &&
    isCount(bot['stepMs']) && Array.isArray(bot['tasks']) &&
    bot['tasks'].every(
      (t: unknown) =>
        isObject(t) && isNewId(t['id']) && isKey(TASK_TYPES, t['type']) && isHex(t['hex']) &&
        (t['type'] === 'build' ? isStructureKind(t['kind']) : t['kind'] === null) &&
        isAmounts(t['paid']) && isCount(t['workMs']),
    )
  );
}

function isMap(map: unknown): map is GameMap {
  if (!isObject(map) || !isCount(map['chunkSize']) || map['chunkSize'] < 1) return false;
  const cells = map['chunkSize'] * map['chunkSize'];
  const isLayer = (text: unknown, valid: (char: string) => boolean) =>
    typeof text === 'string' && text.length === cells && [...text].every(valid);
  const isFlag = (char: string) => char === '0' || char === '1';
  return (
    Array.isArray(map['chunks']) &&
    map['chunks'].every(
      (c: unknown) =>
        isObject(c) && isInteger(c['cq']) && isInteger(c['cr']) &&
        isLayer(c['terrain'], (char) => terrainByCode(char) !== undefined) &&
        isLayer(c['seen'], isFlag) && isLayer(c['claimed'], isFlag),
    )
  );
}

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
