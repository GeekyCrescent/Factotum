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

/** The «N snoozed» list (crit. 4.2): the snoozed cards only, the soonest back first; a tie keeps the board's order. */
export function snoozedOf<T extends Snoozable>(tasks: readonly T[], today: string): readonly T[] {
  const snoozed = tasks.filter((task) => isSnoozed(task, today))
  return [...snoozed].sort((a, b) => (a.snoozedUntil ?? '').localeCompare(b.snoozedUntil ?? ''))
}

/** Opening a card that is back clears its mark with ONE write per opening (crit. 4.4): `sent` is that opening's. */
export function wakesOnOpen(task: Snoozable | undefined, today: string, sent: boolean): boolean {
  return !sent && task !== undefined && isBack(task, today)
}

/** The cards that are back and have not dropped in yet in this visit (`seen`): each falls in once (crit. 4.3). */
export function backToDrop<T extends Snoozable & { readonly id: string }>(tasks: readonly T[], today: string, seen: ReadonlySet<string>): readonly string[] {
  return tasks.filter((task) => isBack(task, today) && !seen.has(task.id)).map((task) => task.id)
}

/** `seen` without the cards that are no longer back (woken, moved): one that comes back again falls in again. The same set when nothing left. */
export function keepBack<T extends Snoozable & { readonly id: string }>(tasks: readonly T[], today: string, seen: ReadonlySet<string>): ReadonlySet<string> {
  const back = new Set(tasks.filter((task) => isBack(task, today)).map((task) => task.id))
  const kept = [...seen].filter((id) => back.has(id))
  return kept.length === seen.size ? seen : new Set(kept)
}

const UNFINISHED = ['in_progress', 'todo', 'blocked'] as const

/** «Close W42» lists the unfinished cards of its cycle, In progress first, and never a snoozed one: it goes on by itself, with its day (crit. 4.7). */
export function closeUnfinished<T extends Snoozable & { readonly status: string; readonly cycle: string | null }>(tasks: readonly T[], cycle: string, today: string): readonly T[] {
  const inCycle = visible(tasks, today).filter((task) => task.cycle === cycle)
  return UNFINISHED.flatMap((status) => inCycle.filter((task) => task.status === status))
}

/** After an Unsnooze takes `woken` off the list: the row to focus — the next one, or the one before at the end; none, the title (crit. 4.2). */
export function focusAfterWake(before: readonly string[], woken: string, now: readonly string[]): string | undefined {
  if (now.includes(woken)) return undefined
  const at = before.indexOf(woken)
  const after = before.slice(at + 1).find((id) => now.includes(id))
  return after ?? [...before.slice(0, Math.max(at, 0))].reverse().find((id) => now.includes(id))
}
