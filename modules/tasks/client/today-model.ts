/**
 * What the Today lane holds (design D7; crit. 3.1), PURE so `node --test` reaches it.
 *
 * FIRST the cards of the last answer of What's next, IF IT WAS ASKED TODAY in the board's zone, in its
 * order; THEN the cards due today that were not there yet. Only open cards (Backlog, Todo, In progress,
 * Blocked) that are on the board. «Today» is `view.today`, the daemon's day (crit. 4.0): the client's
 * clock never enters. `todayIn` is applied to a stored time (`next.at`), not to the clock.
 */

import type { BoardView, Task } from '../types.ts'
import { todayIn } from './day-model.ts'
import { isSnoozed } from './snooze-model.ts'
import { isOpen } from './status-model.ts'

/** Whether a card may be in Today: open and not snoozed (crit. 3.1, 4.2). The single place that says who is in. */
function belongs(task: Task, today: string): boolean {
  return isOpen(task.status) && !isSnoozed(task, today)
}

/** Whether the last answer of What's next was asked today, in the board's zone: then Today deals it (crit. 3.2). */
export function answeredToday(view: BoardView): boolean {
  return view.next !== null && todayIn(view.timeZone, new Date(view.next.at)) === view.today
}

/**
 * The answer Today deals now, if any (crit. 1.9, 3.2): one of today, with cards to deal, and only while
 * the lane is in view (`isActive`: no sheet over it, the tab not hidden). While it is not, nothing is
 * claimed, so the hand is dealt once the lane is in view again.
 */
export function todayDealAt(view: BoardView, isActive: boolean, hasCards: boolean): string | undefined {
  return isActive && hasCards && answeredToday(view) ? view.next?.at : undefined
}

function suggestedToday(view: BoardView): readonly string[] {
  return view.next === null || !answeredToday(view) ? [] : view.next.items.map((item) => item.id)
}

export function todayLane(view: BoardView): readonly Task[] {
  const byId = new Map(view.tasks.map((task) => [task.id, task]))
  const suggested = suggestedToday(view).flatMap((id) => {
    const task = byId.get(id)
    return task === undefined || !belongs(task, view.today) ? [] : [task]
  })
  const due = view.tasks.filter((task) => task.due === view.today && belongs(task, view.today))
  // Once each, where it first came: the answer's place wins over the due date's.
  const seen = new Set<string>()
  return [...suggested, ...due].filter((task) => {
    if (seen.has(task.id)) return false
    seen.add(task.id)
    return true
  })
}
