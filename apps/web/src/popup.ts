/** Where the panel of the chosen tile goes: beside the tile, without covering it, and never off the screen (D83). */

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
export type Side = 'left' | 'right';

/** Between the tile and its panel, in pixels. */
export const GAP = 10;

const clamp = (n: number, least: number, most: number) => Math.max(least, Math.min(n, most));

/** The room beside a tile, to its left or right. */
export const roomAt = (side: Side, tile: Box, free: Box): number => (side === 'left' ? tile.left - free.left : free.right - tile.right) - GAP;

/**
 * `free` is the part of the screen between the bars, and `goal` a card at its top that the panel passes below if it fits there.
 * `was` is the side that it is on already: it stays there while it has room, so that it does not jump as the map moves.
 */
export function placePopup(tile: Box, size: Size, free: Box, goal: Box, was: Side | null): { readonly x: number; readonly y: number; readonly side: Side } {
  const other = roomAt('left', tile, free) > roomAt('right', tile, free) ? 'left' : 'right';
  const side = was && roomAt(was, tile, free) >= size.width ? was : other;
  const most = { x: Math.max(free.left, free.right - size.width), y: Math.max(free.top, free.bottom - size.height) };
  const beside = side === 'left' ? tile.left - GAP - size.width : tile.right + GAP;
  let x = clamp(beside, free.left, most.x);
  let y = clamp((tile.top + tile.bottom - size.height) / 2, free.top, most.y);
  const isOnScreen = tile.right > free.left && tile.left < free.right && tile.bottom > free.top && tile.top < free.bottom;
  if (x !== beside && isOnScreen) {
    // Neither side is wide enough. Above or below may still be free.
    const [above, below] = [tile.top - GAP - size.height, tile.bottom + GAP];
    if (below <= most.y || above >= free.top) {
      x = clamp((tile.left + tile.right - size.width) / 2, free.left, most.x);
      return { x, y: below <= most.y ? below : above, side };
    }
  }
  const isUnderGoal = x < goal.right + GAP && x + size.width > goal.left - GAP;
  if (isUnderGoal && goal.bottom + GAP <= most.y) y = Math.max(y, goal.bottom + GAP);
  return { x, y, side };
}
