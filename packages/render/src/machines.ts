import { isThrottled, type Structure } from '@hex/sim';
import type { Motion } from './art.ts';

/**
 * What the moving parts of buildings do: they turn while a building works, and stand still where they are
 * while something holds it up (Marcin). Only a picture, so nothing of it is in the sim.
 */
export interface Machine {
  readonly isOn: boolean;
  /** Share of full speed over the last second or so. Goods come in bits, and no part should stutter for that. */
  readonly pace: number;
  /** How far its parts turned, in ticks at full speed. */
  readonly turned: number;
}

/** A starved or backed up building that still gets this share of its work done counts as working (Claude). */
const STARTS_AT = 0.55;
/** One that turns stops below this, so that none flickers between both. */
const STOPS_AT = 0.45;
/** Parts never turn slower than this share, or they would only twitch. */
const MIN_PACE = 1 / 3;
/** How much of a new speed each tick takes over. */
const EASE = 0.1;
/** After a pause of the page or the map, parts go on from where they were. */
const MAX_TICKS = 5;

/** One with nothing to do stops at this pace, about a second later, in case more comes right away. */
const RESTS_AT = 0.25;

const STANDS = new Set<Structure['status']>(['packed', 'off-grid']);
const HELD_UP = new Set<Structure['status']>(['short-input', 'output-full', 'waste-full']);

const isHeldUp = ({ status, venting }: Structure): boolean => venting || HELD_UP.has(status);

/** What makes power is at work however little of it is used. */
const paceOf = ({ status, speed }: Structure): number => (status === 'spare-power' ? 1 : speed / 1000);

/** Some ticks later. `before` is undefined for a building that was not there yet. */
export function turn(before: Machine | undefined, structure: Structure, ticks: number): Machine {
  const now = paceOf(structure);
  const pace = before ? now + (before.pace - now) * (1 - EASE) ** Math.max(0, ticks) : now;
  const wasOn = before?.isOn ?? false;
  const isOn = !STANDS.has(structure.status) && (isHeldUp(structure)
    // In a shortage of power it works slowly, which is no reason to stop, unless it is held up too.
    ? (isThrottled(structure) ? structure.wants / 1000 : pace) >= (wasOn ? STOPS_AT : STARTS_AT)
    : structure.speed > 0 || (wasOn && pace >= RESTS_AT));
  const turned = (before?.turned ?? 0) + (isOn ? Math.min(MAX_TICKS, Math.max(0, ticks)) * Math.max(MIN_PACE, pace) : 0);
  return { isOn, pace, turned };
}

/** The frame to show. It stays the same while the building stands still. */
export const frameOf = ({ frames, ticks }: Motion, { turned }: Machine): number => Math.floor(turned / ticks + 1e-6) % frames;
