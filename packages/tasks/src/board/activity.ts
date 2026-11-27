/**
 * The completed cards per day and the streak, for the Monday review (design D8; crit. 5.3). Pure.
 *
 * A completion is the `completedAt` of a card in Done on the board, or of one archived in the `done`
 * of a closed cycle — nothing else. It counts on its calendar day IN THE BOARD'S ZONE (`localDate`),
 * and the days are stepped as dates (`plusDays`), never as 24 hours: a clock change cannot skip a day
 * or count one twice.
 *
 * ONLY COUNTS leave this file: the answer carries no title, notes or id (crit. 5.3 and 6.5).
 */

import { localDate, plusDays } from '../cycle.ts'
import type { Activity, Board } from '../types.ts'

/** The days `GET /activity` covers by default: four weeks (crit. 5.2). */
export const ACTIVITY_DAYS = 28
/** The most `days` can ask for: a year, leap day and all. */
export const ACTIVITY_MAX_DAYS = 366

/** How many cards were completed on each local day, `YYYY-MM-DD` → count. */
function completedPerDay(board: Board, timeZone: string): ReadonlyMap<string, number> {
  const stamps = [
    ...board.tasks.filter((t) => t.status === 'done').map((t) => t.completedAt),
    ...board.cycles.flatMap((cycle) => cycle.done.map((t) => t.completedAt)),
  ]
  const counts = new Map<string, number>()
  for (const stamp of stamps) {
    const at = stamp === null ? undefined : new Date(stamp)
    // A stamp that is no date (a hand-edited file) is skipped: one bad card never fails the review.
    if (at === undefined || Number.isNaN(at.getTime())) continue
    const day = localDate(at, timeZone)
    counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  return counts
}

/** Days in a row with at least one, from today or, with none today, from yesterday. Not capped. */
function streakOf(counts: ReadonlyMap<string, number>, today: string): number {
  let day = counts.has(today) ? today : plusDays(today, -1)
  let streak = 0
  while (counts.has(day)) {
    streak++
    day = plusDays(day, -1)
  }
  return streak
}

/** `days` held to 1..`ACTIVITY_MAX_DAYS`; what is not a whole number is the default. */
function spanOf(days: number): number {
  return Number.isInteger(days) ? Math.min(ACTIVITY_MAX_DAYS, Math.max(1, days)) : ACTIVITY_DAYS
}

export function activity(board: Board, now: Date, timeZone: string, days = ACTIVITY_DAYS): Activity {
  const counts = completedPerDay(board, timeZone)
  const today = localDate(now, timeZone)
  const span = spanOf(days)
  return {
    days: Array.from({ length: span }, (_, i) => {
      const date = plusDays(today, i - (span - 1))
      return { date, done: counts.get(date) ?? 0 }
    }),
    streak: streakOf(counts, today),
  }
}
