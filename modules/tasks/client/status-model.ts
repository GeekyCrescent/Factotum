/**
 * Which cards are still open (crit. 2.1, 2.10): the four columns a Complete can leave — the phone's
 * swipe (`swipe-row-model.ts`), the desk's `x` (`use-board-keys.ts`) and `use-motion-board.ts:complete`.
 * The one test of «open» too for the Today lane (`today-model.ts`), the focus (Complete, the timer,
 * ticking subtasks) and the task view's actions. Triage is not a column yet; Done and Canceled are finished.
 */

import type { Status } from '../types.ts'

export type OpenStatus = 'backlog' | 'todo' | 'in_progress' | 'blocked'

const OPEN: ReadonlySet<Status> = new Set<OpenStatus>(['backlog', 'todo', 'in_progress', 'blocked'])

export function isOpen(status: Status): status is OpenStatus {
  return OPEN.has(status)
}
