import type { Point } from './layout.ts';

/**
 * How a robot walks on the screen: always head first, turning on the spot where its way turns. It is a
 * picture of what the sim did and goes a little behind it, so turning never costs the robot any time.
 */
export interface Walker {
  readonly at: Point;
  /** Where its head points, in radians clockwise from the right, like the angles of a canvas. */
  readonly heading: number;
  /** How far its legs went since it last stood, in world units. */
  readonly walked: number;
  /** Middles of hexes it still has to pass before it makes straight for the robot of the sim. */
  readonly way: readonly Point[];
}

/** Pictures show robots that walk down. */
const DOWN = Math.PI / 2;
/** Radians a second: 60 degrees in less than a fifth of one. */
const TURN_RATE = 6;
/** It stands while it has more than this left to turn, in radians, and turns the rest as it walks. */
const TURNS_ON_THE_SPOT = 0.5;
/** Seconds it is behind the sim while both go at the same pace. */
const BEHIND = 0.3;
/** World units a second at least, so that it arrives. */
const MIN_PACE = 20;
/** Closer than this it has arrived, in world units. */
const NEAR = 0.3;
/** Feet are so far from the middle that a turn moves them like a walk does, in world units for each radian. */
const TURN_REACH = 14;
/** A frame after a pause counts for no more than this, in seconds. */
const MAX_FRAME = 0.1;
/** With more hexes to pass it is too far behind, and starts again where the robot is. */
const MAX_WAY = 4;

export const newWalker = (at: Point, heading = DOWN): Walker => ({ at, heading, walked: 0, way: [] });

/** Notes the middle of a hex that the robot reached in the sim. */
export const passes = (walker: Walker, hex: Point): Walker => ({ ...walker, way: [...walker.way, hex] });

/** From one heading to another the short way round, between -PI and PI. */
const turnTo = (from: number, to: number): number => {
  const turn = (to - from) % (2 * Math.PI);
  return turn > Math.PI ? turn - 2 * Math.PI : turn < -Math.PI ? turn + 2 * Math.PI : turn;
};

/** Takes it toward the robot of the sim for so many seconds. It returns the same walker once that stands still. */
export function walk(walker: Walker, target: Point, seconds: number): Walker {
  if (walker.way.length > MAX_WAY) return newWalker(target, walker.heading);
  const way = [...walker.way, target];
  let { at, heading, walked } = walker;
  let left = 0;
  way.forEach((p, i) => {
    const from = way[i - 1] ?? at;
    left += Math.hypot(p.x - from.x, p.y - from.y);
  });
  let time = Math.min(seconds, MAX_FRAME);
  const pace = Math.max(MIN_PACE, left / BEHIND);
  for (;;) {
    const [x, y] = [way[0]!.x - at.x, way[0]!.y - at.y];
    const far = Math.hypot(x, y);
    if (far < NEAR) {
      at = way[0]!;
      if (way.length === 1) break;
      way.shift();
      continue;
    }
    if (time <= 0) break;
    const aim = Math.atan2(y, x);
    const turn = turnTo(heading, aim);
    const spot = Math.min(time, Math.max(0, Math.abs(turn) - TURNS_ON_THE_SPOT) / TURN_RATE);
    const part = Math.min(time - spot, far / pace);
    const turned = Math.min(Math.abs(turn), (spot + part) * TURN_RATE);
    heading = turned === Math.abs(turn) ? aim : heading + Math.sign(turn) * turned;
    at = { x: at.x + (x / far) * pace * part, y: at.y + (y / far) * pace * part };
    walked += spot * TURN_RATE * TURN_REACH + pace * part;
    time -= spot + part;
  }
  const rest = way.slice(0, -1);
  if (at !== target || rest.length > 0) return { at, heading, walked, way: rest };
  // It stands, so its next walk begins with the same legs.
  return walker.at === target && walker.walked === 0 && walker.way.length === 0 ? walker : { at, heading, walked: 0, way: [] };
}

/** The frame for its legs, or none while it stands. */
export const strideFrame = ({ walked }: Walker, stride: number, frames: number): number | undefined =>
  // Half a frame on and a quarter of a stride in, all legs are as if it stood.
  walked === 0 ? undefined : Math.floor((walked / stride + 0.25) * frames + 0.5) % frames;
