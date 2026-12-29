import type { SimState } from './state.ts';

export const SAVE_FORMAT = 'hex-tycoon-save';
export const SAVE_VERSION = 1;

export interface SaveFile {
  readonly format: typeof SAVE_FORMAT;
  readonly version: number;
  /** World seed. Saved because tick() needs the same seed to continue identically. */
  readonly seed: number;
  readonly state: SimState;
}

type Json = Record<string, unknown>;

/** Upgrades a save from version N (its key) to N + 1. The runner updates `version`. */
export type Migration = (save: Json) => Json;

/** Empty until SAVE_VERSION first goes up. Never edit a migration that has shipped. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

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

function assertSave(save: Json): asserts save is Json & SaveFile {
  const state = save['state'];
  const map = isObject(state) ? state['map'] : undefined;
  const valid =
    isUint32(save['seed']) &&
    isObject(state) &&
    isCount(state['tick']) &&
    isCount(state['elapsedMs']) &&
    isUint32(state['probe']) &&
    isObject(map) &&
    isCount(map['chunkSize']) &&
    map['chunkSize'] > 0 &&
    Array.isArray(map['chunks']) &&
    map['chunks'].every(
      (c: unknown) =>
        isObject(c) && Number.isSafeInteger(c['cq']) && Number.isSafeInteger(c['cr']),
    );
  if (!valid) throw new SaveError('The save is damaged or incomplete.');
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isUint32(value: unknown): value is number {
  return isCount(value) && value <= 0xffffffff;
}
