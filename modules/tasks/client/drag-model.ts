/**
 * The rules of the drag with physics (design D5, «El arrastre, drag.ts»; crit. 2.7), with no DOM, so
 * they have tests (requirements §0.13). `drag.ts` measures and paints; this decides.
 *
 *  - THE TILT: the copy leans with the horizontal speed of the pointer, smoothed over the last two
 *    frames, up to `MAX_TILT_DEG` either way.
 *  - THE LIFT: the copy grows to `LIFT_SCALE` in `MS.lift`, frame by frame in the drag's own rAF, so
 *    no animation fights the transform that follows the pointer.
 *  - THE GAP: the cards from the drop on carry `--t-shift` and a transition set from JS (design D2).
 *  - THE LANDING: the copy lands where the card will be, on the drop line (crit. 1.6b).
 */

import type { Task } from '../types.ts'
import { LIFT_SCALE, MAX_TILT_DEG, MS } from './motion.ts'
import { neighbours, isSamePlace, type Column, type Drop } from './model.ts'

/** Degrees of tilt per px the pointer moves in a frame: 2° at ~13 px a frame, a brisk move. */
export const TILT_PER_PX = 0.15
/** Frames kept: three x positions give the last two moves. */
const SAMPLES = 3

export interface Dragging {
  readonly id: string
  readonly drop: Drop | undefined
  /** How far the cards from the drop open, in px. Absent under reduced-motion: no gap (crit. 2.9). */
  readonly shift?: number
  /** Released: the copy is landing. With a drop, the flight hides the card until it lets go (D1). */
  readonly landing?: true
  /** Going back to where it was (Escape, or a drop that sends nothing): nothing is hidden. */
  readonly home?: true
}

/** The last `SAMPLES` x positions, the newest last. A new array: the old one is left as it was. */
export function sampled(xs: readonly number[], x: number): readonly number[] {
  return [...xs, x].slice(-SAMPLES)
}

/** Px per frame: the mean of the last two frame-to-frame moves (one if only one, 0 if none). */
export function velocityOf(xs: readonly number[]): number {
  const moves = xs.slice(1).map((x, i) => x - (xs[i] ?? x))
  if (moves.length === 0) return 0
  return moves.reduce((sum, m) => sum + m, 0) / moves.length
}

/** θ = clamp(vx · k, ±MAX_TILT_DEG) (crit. 2.7). */
export function tiltOf(vx: number): number {
  return Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, vx * TILT_PER_PX))
}

/** The scale `ms` after the lift began: from 1 to `LIFT_SCALE`, easing out (a cubic). */
export function liftScaleAt(elapsed: number, ms: number = MS.lift): number {
  const t = Math.max(0, Math.min(1, elapsed / ms))
  return 1 + (LIFT_SCALE - 1) * (1 - (1 - t) ** 3)
}

export function liftTransform(dx: number, dy: number, deg: number, scale: number): string {
  return `translate(${dx}px, ${dy}px) rotate(${deg}deg) scale(${scale})`
}

/**
 * A card's inline style while a drag with a copy is on: its shift and the transition to it. The
 * opacity keeps the card's own fade (`t-dragged`), which the shorthand would otherwise drop.
 */
export function shiftStyleOf(px: number, ms: number, curve: string): string {
  return `--t-shift: ${px}px; transition: transform ${ms}ms ${curve}, opacity var(--dur-fade)`
}

/**
 * The drag the lists paint, or none. A landing drag is painted only while its flight hides the card:
 * the frame the flight lets go, the card shows in its place and the line and the gap go with it —
 * one render, so there are never two cards and nothing jumps (crit. 1.6b, 1.6c).
 */
export function liveDrag(dragging: Dragging | undefined, isHidden: (id: string) => boolean): Dragging | undefined {
  if (dragging === undefined) return undefined
  if (dragging.landing === true && dragging.home !== true && !isHidden(dragging.id)) return undefined
  return dragging
}

interface LineBox {
  readonly left: number
  readonly top: number
  readonly height: number
}

/**
 * Where the copy's top-left lands: on the line, where the card will be. In its own column below where
 * it was, the place moves up by the card and a gap, because its old place closes as it lands.
 */
export function landingOf(line: LineBox, origin: { readonly top: number; readonly height: number }, sameColumn: boolean, gap: number) {
  const top = line.top + line.height / 2
  const above = sameColumn && origin.top < line.top
  return { left: line.left, top: above ? top - origin.height - gap : top }
}

export interface Move {
  readonly from: Column
  readonly path: string
  readonly body: { readonly status: Column; readonly before?: string; readonly after?: string }
}

/** What a drop sends, or nothing: the place it holds, a card no longer shown, a Triage card. */
export function moveOf(shown: readonly Task[], columns: Readonly<Record<Column, readonly Task[]>>, id: string, drop: Drop): Move | undefined {
  const card = shown.find((task) => task.id === id)
  if (card === undefined || card.status === 'triage') return undefined
  if (isSamePlace(columns[card.status].map((task) => task.id), id, card.status, drop)) return undefined
  const ids = columns[drop.status].filter((task) => task.id !== id).map((task) => task.id)
  return { from: card.status, path: `tasks/${encodeURIComponent(id)}/move`, body: { status: drop.status, ...neighbours(ids, drop.index) } }
}
