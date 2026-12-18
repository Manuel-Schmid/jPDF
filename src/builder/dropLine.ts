/** The part of a rect the drop line needs (DOMRect fits). */
export interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

/** Where the drop line of a page drag is drawn: x and its vertical extent (client px). */
export interface DropLine {
  x: number
  top: number
  bottom: number
}

/**
 * The one drop line for a gap between two tiles: `prev` is the tile before
 * the gap, `next` the tile after it (null at either end). In one row it sits
 * halfway between them, so either half of either tile shows the same line.
 * Where the gap wraps to the next row, it goes beside the tile the pointer
 * is on (`onPrev`), at the end of one row or the start of the next.
 */
export function dropLine(prev: Box | null, next: Box | null, onPrev: boolean): DropLine | null {
  const sameRow = prev && next && Math.abs(prev.top - next.top) < 1
  if (sameRow) return { x: (prev.right + next.left) / 2, top: prev.top, bottom: prev.bottom }
  if (prev && (onPrev || !next)) return { x: prev.right, top: prev.top, bottom: prev.bottom }
  if (next) return { x: next.left, top: next.top, bottom: next.bottom }
  return null
}
