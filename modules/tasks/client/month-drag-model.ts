/**
 * The month's drag (spec 2026-11-28-calendario, design D7; crit. 2.5, 2.9), PURE so `node --test`
 * reaches it. `month-drag.ts` measures and moves; this decides.
 *
 * A DAY IS A BOX, NOT A COLUMN: the cell under the pointer is looked up in the 42 boxes measured when the
 * drag starts — the same idea as `landingOf` in `drag-model.ts`, on another geometry (requirements §0.11).
 * Dropping on the card's own day, or off the grid, sends nothing.
 *
 * WHAT DRAGS: an open card or a Triage card, on its day. Not a done card, not a reminder line (it is the
 * card's hour, not its day), and not a kind this client does not know.
 */

import type { CalendarItem } from '../types.ts'
import { isRendered } from './month-model.ts'
import { canMove } from './reschedule-model.ts'

/** A card shown on another day while its move is on its way (crit. 2.5). */
export interface Held {
  readonly id: string
  readonly date: string
}

export interface CellBox {
  readonly date: string
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export function cellAt(boxes: readonly CellBox[], x: number, y: number): string | undefined {
  return boxes.find((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)?.date
}

/** The days the daemon takes: `min` to `max`, inclusive (`moveTargets`). */
export interface DayBounds {
  readonly min: string
  readonly max: string
}

/** The day a drag from `from` lands on at (x, y): another cell of the grid within `bounds`, or nothing. */
export function dropOf(from: string, boxes: readonly CellBox[], x: number, y: number, bounds?: DayBounds): string | undefined {
  const to = cellAt(boxes, x, y)
  if (to === undefined || to === from) return undefined
  return bounds === undefined || (to >= bounds.min && to <= bounds.max) ? to : undefined
}

export function canDrag(item: CalendarItem): boolean {
  return isRendered(item) && item.kind === 'card' && canMove(item.card.status)
}

/** The items with the held card on its new day, by date; the same array when nothing is held. Never in place. */
export function withHeld(items: readonly CalendarItem[], held: Held | undefined): readonly CalendarItem[] {
  if (held === undefined) return items
  const moved = items.map((item) => (item.kind === 'card' && item.card.id === held.id ? { ...item, date: held.date } : item))
  return [...moved].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}
