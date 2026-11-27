/**
 * The rules of a swipe, with no DOM (design D5, «El gesto compartido»): when a move is a gesture and
 * when it is a scroll, how far along it is, how the card resists past the knee, and what it ends in.
 *
 * `use-swipe.ts` is the thin hook over these. Imports nothing: `modules/shared` depends on no module.
 */

export type Direction = 'left' | 'right' | 'up'
export type Axis = 'x' | 'y'

/** Neither axis is decided until one of them passes this (crit. 2.3). */
export const AXIS_SLOP_PX = 8
/** A gesture that starts closer than this to the left edge is the system's «back», not ours (crit. 2.3). */
export const EDGE_GUARD_PX = 16
/** The card follows the finger 1:1 up to this fraction of the row's width… */
export const RUBBER_FROM = 0.55
/** …and past it, only this much of what the finger adds (crit. 2.1). */
export const RUBBER_PAST = 0.35

/**
 * `undefined` while neither axis passes `AXIS_SLOP_PX`. Past it, the larger one; a tie is `y`, so a
 * gesture never takes a scroll it is not sure of.
 */
export function axisOf(dx: number, dy: number): Axis | undefined {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax <= AXIS_SLOP_PX && ay <= AXIS_SLOP_PX) return undefined
  return ax > ay ? 'x' : 'y'
}

/** How far along the gesture is: 0..1 up to the threshold (a fraction of `width`), past 1 beyond it. */
export function progressOf(d: number, width: number, threshold: number): number {
  const at = width * threshold
  if (!(at > 0)) return 0
  return Math.abs(d) / at
}

/** Where the card is drawn for a finger at `dx`: 1:1 up to the knee, then it resists. */
export function rubber(dx: number, width: number): number {
  const knee = Math.max(0, width) * RUBBER_FROM
  const ax = Math.abs(dx)
  if (ax <= knee) return dx
  return Math.sign(dx) * (knee + (ax - knee) * RUBBER_PAST)
}

/**
 * What a gesture let go at `dx, dy` ends in: a direction that is on and past the threshold, or nothing.
 * Down is never a direction: it is the scroll.
 */
export function outcomeOf(dx: number, dy: number, width: number, threshold: number, enabled: ReadonlySet<Direction>): Direction | undefined {
  const axis = axisOf(dx, dy)
  if (axis === undefined) return undefined
  const along = axis === 'x' ? dx : dy
  if (progressOf(along, width, threshold) < 1) return undefined
  const direction: Direction | undefined = axis === 'x' ? (dx > 0 ? 'right' : 'left') : dy < 0 ? 'up' : undefined
  return direction !== undefined && enabled.has(direction) ? direction : undefined
}

/** A start this close to the left edge is not a gesture (`EDGE_GUARD_PX`). */
export function fromEdge(clientX: number): boolean {
  return clientX < EDGE_GUARD_PX
}
