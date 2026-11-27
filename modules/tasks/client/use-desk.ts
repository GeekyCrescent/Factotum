/**
 * The desk's hands (design D5): the selection, the drag with physics and the shortcuts, in one hook
 * because they share the cards on screen and hold one another back — no shortcut while a card is
 * dragged or lands (`paused`). `<Board>` only says when they are on (`enabled`): the board on a desk,
 * with no task view, no focus, no «What's next?» (crit. 2.10).
 *
 * THE DROP: with a copy, a flight of D1 that lands on the line (crit. 1.6b); without (reduced motion,
 * or a copy that could not be made), the plain act of before. What it sends is `moveOf`'s.
 *
 * Both read the cards INSIDE `root` (the desk's columns, `[data-card]`): the cards of Today live
 * above it and carry `data-today-card`, so they are never in the order of `j`/`k` nor in the drag's
 * measure.
 */

import type { RefObject } from 'preact'
import { useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { useBoardDrag } from './drag.ts'
import { moveOf } from './drag-model.ts'
import type { Column } from './model.ts'
import { useBoardKeys } from './use-board-keys.ts'
import type { Body } from './use-board.ts'
import type { MotionBoard } from './use-motion-board.ts'

export interface DeskInput {
  readonly enabled: boolean
  readonly root: RefObject<HTMLDivElement>
  /** The cards the board shows (after its filter), and the same cards by column. */
  readonly shown: readonly Task[]
  readonly columns: Readonly<Record<Column, readonly Task[]>>
  readonly open: (id: string) => void
  readonly act: (path: string, body?: Body) => Promise<boolean>
  readonly motion: MotionBoard
  /** `s`: the snooze sheet for the selected card (`use-snooze.ts`). */
  readonly snooze: (task: Task) => void
}

export function useDesk({ enabled, root, shown, columns, open, act, motion, snooze }: DeskInput) {
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const { dragging, start } = useBoardDrag(root, (id, drop, flight) => {
    const move = moveOf(shown, columns, id, drop)
    if (move === undefined) return undefined
    if (flight === undefined) return act(move.path, move.body)
    return motion.flyFrom(id, move.from, flight.copy, flight.animate, move.path, move.body)
  })
  const keys = useBoardKeys({
    enabled,
    paused: dragging !== undefined,
    root,
    tasks: shown,
    selected,
    select: setSelected,
    open,
    act,
    complete: motion.complete,
    snooze,
    undo: motion.undoing.undo,
  })
  return { dragging, start, keys }
}
