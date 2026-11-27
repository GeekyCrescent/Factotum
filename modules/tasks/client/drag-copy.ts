/**
 * The floating copy of a dragged card (design D5, «La tarjeta flotante»; crit. 2.7): its lift, and
 * where it lands. The DOM side of `drag.ts`; the rules are in `drag-model.ts`.
 *
 * The copy is `flyerOf`'s (`t-flyer`, inert, on `body`) with `t-lift`: `--shadow-lift`, faded in over
 * `MS.lift`. Its scale and tilt are written by the drag's rAF, never by an animation, so nothing
 * fights the transform that follows the pointer. On release it lands — on the drop line, or back home —
 * upright and at scale 1, in `MS.lift`, and is held there until it is removed.
 */

import type { Drop } from './model.ts'
import { landingOf } from './drag-model.ts'
import { easing, flyerOf, MS, shadow } from './motion.ts'

export interface Lifted {
  readonly copy: HTMLElement
  /** The card's box when it was lifted: where the copy's untransformed box is. */
  readonly box: DOMRect
  /** When it was lifted (`performance.now()`): how far its scale has grown. */
  readonly since: number
}

export interface Point {
  readonly left: number
  readonly top: number
  /** Into a folded rail or a pin, which has no line: the copy shrinks and fades into it. */
  readonly into?: true
}

/** How small, and how faint, a copy gets as it goes into a rail. */
const INTO_SCALE = 0.2
const INTO_OPACITY = 0.2

export function liftCopy(card: HTMLElement): Lifted {
  const box = card.getBoundingClientRect()
  const copy = flyerOf(card)
  try {
    copy.classList.add('t-lift')
    copy.animate([{ boxShadow: shadow('--shadow') }, { boxShadow: shadow('--shadow-lift') }], { duration: MS.lift, easing: easing('--ease-out') })
  } catch (cause) {
    // A copy half made is not left on `body`: the drag goes on without one (`drag.ts`).
    copy.remove()
    throw cause
  }
  return { copy, box, since: performance.now() }
}

/** The copy, from where the pointer left it to `to` (its top-left in the viewport). */
export async function settle(lifted: Lifted, to: Point | undefined): Promise<void> {
  if (to === undefined) return
  const { copy, box } = lifted
  const from = copy.style.transform === '' ? 'none' : copy.style.transform
  const end = `translate(${to.left - box.left}px, ${to.top - box.top}px) rotate(0deg) scale(${to.into === true ? INTO_SCALE : 1})`
  copy.style.transform = end
  const frames = [
    { transform: from, boxShadow: shadow('--shadow-lift'), opacity: 1 },
    { transform: end, boxShadow: shadow('--shadow'), opacity: to.into === true ? INTO_OPACITY : 1 },
  ]
  await copy.animate(frames, { duration: MS.lift, easing: easing('--ease-out'), fill: 'forwards' }).finished
}

/**
 * Where the card will be: the drop line of `board`, read once on release, or the rail it goes into.
 * In its own column below where it was, the place is one card and a gap higher: its old place closes.
 */
export function lineTarget(board: HTMLElement, card: HTMLElement, lifted: Lifted, drop: Drop): Point | undefined {
  const line = board.querySelector<HTMLElement>('[data-drop-line]')
  if (line === null) return railTarget(board, lifted, drop)
  const r = line.getBoundingClientRect()
  const list = line.parentElement
  const gap = list === null ? 0 : Number.parseFloat(getComputedStyle(list).rowGap) || 0
  const sameColumn = card.dataset['status'] === drop.status
  const origin = { top: card.getBoundingClientRect().top, height: lifted.box.height }
  return landingOf({ left: r.left, top: r.top, height: r.height }, origin, sameColumn, gap)
}

/** A drop on a folded rail or a pin: no line, so the copy goes into the middle of it. */
function railTarget(board: HTMLElement, lifted: Lifted, drop: Drop): Point | undefined {
  const rail = board.querySelector<HTMLElement>(`[data-column="${drop.status}"]`)
  if (rail === null) return undefined
  const r = rail.getBoundingClientRect()
  const { width, height } = lifted.box
  return { left: r.left + r.width / 2 - width / 2, top: r.top + r.height / 2 - height / 2, into: true }
}
