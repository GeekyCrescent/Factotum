/**
 * Snoozing on the client (crit. 4.1 to 4.4, design D6), PURE so `node --test` reaches it.
 *
 * `today` is always `view.today`, the daemon's day in the board's zone (crit. 4.0), never the
 * browser's clock. Dates are `YYYY-MM-DD` calendar strings, counted by `day-model.ts` (the client's
 * one conversion of calendar days).
 *
 * GENERIC over `{ snoozedUntil?: string }`: absent means not snoozed (decision 3a), and the same
 * functions take the client's `Task` once it carries the field.
 */

import { plusDays, weekdayOf } from './day-model.ts'

export { plusDays }

/** The daemon's limit: a card can be snoozed until today + 366 days, no later (crit. 4.5). */
export const MAX_SNOOZE_DAYS = 366

const MONDAY = 1
const WEEK = 7

interface Snoozable {
  readonly snoozedUntil?: string
}

export interface SnoozeOptions {
  readonly tomorrow: string
  /** The next Monday; a week away when today is a Monday. */
  readonly monday: string
  /** The bounds of «Pick a date»: tomorrow to today + 366 days. */
  readonly min: string
  readonly max: string
}

/** Hidden from its column: its day of return has not come yet. */
export function isSnoozed(task: Snoozable, today: string): boolean {
  return task.snoozedUntil !== undefined && task.snoozedUntil > today
}

/** Back from a snooze: its day of return has come and the key is still there (crit. 4.3). */
export function isBack(task: Snoozable, today: string): boolean {
  return task.snoozedUntil !== undefined && task.snoozedUntil <= today
}

export function snoozeOptions(today: string): SnoozeOptions {
  const weekday = weekdayOf(today)
  const toMonday = (MONDAY - weekday + WEEK) % WEEK || WEEK
  const tomorrow = plusDays(today, 1)
  return { tomorrow, monday: plusDays(today, toMonday), min: tomorrow, max: plusDays(today, MAX_SNOOZE_DAYS) }
}

/** What columns, counts, overdue and Today see: every card but the snoozed ones (decision 2a). */
export function visible<T extends Snoozable>(tasks: readonly T[], today: string): readonly T[] {
  return tasks.filter((task) => !isSnoozed(task, today))
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Whether «Pick a date» may send `date`: a calendar date within the field's `min` and `max` (crit. 4.1). */
export function pickable(date: string, options: SnoozeOptions): boolean {
  return CALENDAR_DATE.test(date) && plusDays(date, 0) === date && date >= options.min && date <= options.max
}
