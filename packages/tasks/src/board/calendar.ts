/**
 * The month as a read of its own (spec 2026-11-28-calendario, design D3). PURE.
 *
 * `GET /board` carries neither Triage nor the closed cycles (requirements §0.1), so the month is not
 * built from it: ONE PASS over `board.tasks` and the history places every card on its day —
 * - open or in Triage, on its `due` (`card`), with its hour when the pending reminder falls that day;
 * - done, on the LOCAL day of `completedAt` (`done`), from the board and from every closed cycle;
 * - a pending reminder on another day than its `due`, or on a card with none (`reminder`).
 * Canceled cards are never shown, and neither is a card without a day.
 *
 * THE DAY IS THE BOARD'S: `today` and every local day come from `now` and `timeZone`, as `boardView`.
 * The client computes none.
 *
 * WHAT GOES OUT is `CalendarCard`, built field by field: no notes, subtasks, sessions nor the raw text
 * of a capture (requirements §5; crit. 1.8).
 *
 * CHEAP ON A BIG HISTORY (crit. 1.9): an instant's own date is within two days of its local date in
 * any zone, so one string comparison skips the `Intl` call for everything far from the grid.
 */

import { localDate, plusDays } from '../cycle.ts'
import type { Board, CalendarCard, CalendarItem, CalendarView, Task } from '../types.ts'
import { localTime } from '../zone.ts'

/** The grid: six weeks, Monday to Sunday (crit. 1.2). */
export const GRID_DAYS = 42
/** Offsets reach ±14 h each way, so an instant's written date and its local one differ by under two days. */
const MARGIN_DAYS = 2

/** Monday on or before the 1st of `month`, and the Sunday 41 days later. `month` is `YYYY-MM`. */
export function gridOf(month: string): { readonly start: string; readonly end: string } {
  const first = `${month}-01`
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay()
  const start = plusDays(first, -((weekday + 6) % 7))
  return { start, end: plusDays(start, GRID_DAYS - 1) }
}

function cardOf(task: Task, today: string): CalendarCard {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    area: task.area,
    due: task.due,
    remindAt: task.remindAt,
    reminded: task.remindedAt !== null || task.reminderMissed,
    alarm: task.alarm === true,
    snoozed: task.snoozedUntil !== undefined && task.snoozedUntil > today,
  }
}

function hasTime(item: CalendarItem): item is CalendarItem & { readonly time: string } {
  return 'time' in item && item.time !== undefined
}

/** By date; within a day, the ones with an hour first, by hour; the rest as they came. */
function byDay(a: CalendarItem, b: CalendarItem): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (hasTime(a) && hasTime(b)) return a.time < b.time ? -1 : a.time > b.time ? 1 : 0
  return hasTime(a) ? -1 : hasTime(b) ? 1 : 0
}

export function calendarView(board: Board, month: string, now: Date, timeZone: string): CalendarView {
  const today = localDate(now, timeZone)
  const { start, end } = gridOf(month)
  const low = plusDays(start, -MARGIN_DAYS)
  const high = plusDays(end, MARGIN_DAYS)
  const inGrid = (date: string): boolean => date >= start && date <= end
  /** The local day of an instant, or `undefined` when it is far from the grid or not a time at all. */
  const dayOf = (iso: string): string | undefined => {
    const written = iso.slice(0, 10)
    if (written < low || written > high) return undefined
    const at = new Date(iso)
    return Number.isNaN(at.getTime()) ? undefined : localDate(at, timeZone)
  }
  const items: CalendarItem[] = []

  const placeDone = (task: Task): void => {
    const day = task.completedAt === null ? undefined : dayOf(task.completedAt)
    if (day !== undefined && inGrid(day)) items.push({ kind: 'done', date: day, card: cardOf(task, today) })
  }
  /** The pending reminder's local day and hour, or `undefined`: none, sent, missed, far, or not a time. */
  const pendingOf = (task: Task): { readonly day: string; readonly time: string } | undefined => {
    if (task.remindAt === null || task.remindedAt !== null || task.reminderMissed) return undefined
    const day = dayOf(task.remindAt)
    return day === undefined ? undefined : { day, time: localTime(task.remindAt, timeZone) }
  }
  const placeLive = (task: Task): void => {
    const reminder = pendingOf(task)
    if (task.due !== null && inGrid(task.due)) {
      const card = cardOf(task, today)
      items.push(reminder?.day === task.due ? { kind: 'card', date: task.due, time: reminder.time, card } : { kind: 'card', date: task.due, card })
    }
    if (reminder !== undefined && reminder.day !== task.due && inGrid(reminder.day)) {
      items.push({ kind: 'reminder', date: reminder.day, time: reminder.time, card: cardOf(task, today) })
    }
  }

  for (const task of board.tasks) {
    if (task.status === 'done') placeDone(task)
    else if (task.status !== 'canceled') placeLive(task)
  }
  for (const cycle of board.cycles) for (const task of cycle.done) placeDone(task)

  return { month, today, timeZone, start, end, items: items.sort(byDay) }
}
