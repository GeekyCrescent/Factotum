/**
 * What the Today lane holds (design D7; crit. 3.1), PURE so `node --test` reaches it.
 *
 * FIRST the cards of the last answer of What's next, IF IT WAS ASKED TODAY in the board's zone, in its
 * order; THEN the cards due today that were not there yet. Only open cards (Backlog, Todo, In progress,
 * Blocked) that are on the board. «Today» is `view.today`, the daemon's day (crit. 4.0): the client's
 * clock never enters. `todayIn` is applied to a stored time (`next.at`), not to the clock.
 */

import type { BoardView, Status, Task } from '../types.ts'
import { todayIn } from './model.ts'

const OPEN: ReadonlySet<Status> = new Set<Status>(['backlog', 'todo', 'in_progress', 'blocked'])

/**
 * Whether a card may be in Today. The single place the lane says who is in: phase 4 adds «and not
 * snoozed» HERE, once the field exists (crit. 3.1).
 */
function belongs(task: Task): boolean {
  return OPEN.has(task.status)
}

/** The day `at` fell on in `timeZone`, or `undefined` for a time that cannot be read. */
function dayOfTime(at: string, timeZone: string): string | undefined {
  const time = new Date(at)
  return Number.isNaN(time.getTime()) ? undefined : todayIn(timeZone, time)
}

/** Whether the last answer of What's next was asked today, in the board's zone: then Today deals it (crit. 3.2). */
export function answeredToday(view: BoardView): boolean {
  return view.next !== null && dayOfTime(view.next.at, view.timeZone) === view.today
}

function suggestedToday(view: BoardView): readonly string[] {
  return view.next === null || !answeredToday(view) ? [] : view.next.items.map((item) => item.id)
}

export function todayLane(view: BoardView): readonly Task[] {
  const byId = new Map(view.tasks.map((task) => [task.id, task]))
  const suggested = suggestedToday(view).flatMap((id) => {
    const task = byId.get(id)
    return task === undefined || !belongs(task) ? [] : [task]
  })
  const due = view.tasks.filter((task) => task.due === view.today && belongs(task))
  // Once each, where it first came: the answer's place wins over the due date's.
  const seen = new Set<string>()
  return [...suggested, ...due].filter((task) => {
    if (seen.has(task.id)) return false
    seen.add(task.id)
    return true
  })
}
