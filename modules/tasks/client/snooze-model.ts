/**
 * Snoozing on the client (crit. 4.1 to 4.4, design D6), PURE so `node --test` reaches it.
 *
 * `today` is always `view.today`, the daemon's day in the board's zone (crit. 4.0), never the
 * browser's clock. Dates are `YYYY-MM-DD` calendar strings: days are added with UTC arithmetic on
 * the date itself, so no zone and no summer-time change can move them.
 *
 * GENERIC over `{ snoozedUntil?: string }`: absent means not snoozed (decision 3a), and the same
 * functions take the client's `Task` once it carries the field.
 */

/** The daemon's limit: a card can be snoozed until today + 366 days, no later (crit. 4.5). */
export const MAX_SNOOZE_DAYS = 366

const DAY_MS = 86_400_000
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

function dayNumber(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY_MS
}

/** The calendar day `days` after `date`. */
export function plusDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10)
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
  const weekday = new Date(dayNumber(today) * DAY_MS).getUTCDay()
  const toMonday = (MONDAY - weekday + WEEK) % WEEK || WEEK
  const tomorrow = plusDays(today, 1)
  return { tomorrow, monday: plusDays(today, toMonday), min: tomorrow, max: plusDays(today, MAX_SNOOZE_DAYS) }
}

/** What columns, counts, overdue and Today see: every card but the snoozed ones (decision 2a). */
export function visible<T extends Snoozable>(tasks: readonly T[], today: string): readonly T[] {
  return tasks.filter((task) => !isSnoozed(task, today))
}
