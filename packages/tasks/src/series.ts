/**
 * The patterns of a repeating card (spec 2026-11-28-calendario, design D2; crit. 3.1–3.3b). PURE and with
 * no board: calendar days only, as UTC dates, so no zone and no change of summer time can move one.
 *
 * - `day`: days since `start`, a multiple of `interval`.
 * - `week`: ISO weeks since the week of `start` (Monday to Monday), a multiple of `interval`, on `days`.
 * - `month`: `min(day, last day of the month)` — the 31st falls on the 28th, 29th or 30th (decision 4).
 *
 * NEVER BEFORE `start` NOR AFTER `until`. A `start` that is not a pattern day is not one of its dates: the
 * card made into the series sits there as the first occurrence, and the pattern goes on from the next
 * pattern day (crit. 3.3b).
 *
 * `latestOnOrBefore` NEVER WALKS FROM `start`: it goes back from the day, at most a week of weeks for
 * `week` and one month for `month`, so the daily generation costs the same for a series of five years.
 */

import { isCalendarDate } from './shape.ts'
import type { Series } from './types.ts'

/** What a pattern needs of a series. */
export type Pattern = Pick<Series, 'repeat' | 'start' | 'until'>

const DAY_MS = 24 * 60 * 60 * 1000

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS
}

function dateOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

/** 1 for Monday … 7 for Sunday. Day 0 (1970-01-01) was a Thursday. */
function isoWeekday(day: number): number {
  return ((((day + 3) % 7) + 7) % 7) + 1
}

function mondayOf(day: number): number {
  return day - (isoWeekday(day) - 1)
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** The pattern's day in that month: its own, or the month's last when the month is shorter. */
function monthlyIn(year: number, month: number, wanted: number): string {
  const day = Math.min(wanted, lastDayOfMonth(year, month))
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** The pattern alone, with no start or end: does `date` fall on it? */
function onPattern(s: Pattern, date: string): boolean {
  const day = dayNumber(date)
  const start = dayNumber(s.start)
  const { repeat } = s
  if (repeat.every === 'day') return (day - start) % repeat.interval === 0
  if (repeat.every === 'week') {
    const weeks = (mondayOf(day) - mondayOf(start)) / 7
    const weekday = isoWeekday(day)
    return weeks % repeat.interval === 0 && repeat.days.some((d) => d === weekday)
  }
  return date === monthlyIn(Number(date.slice(0, 4)), Number(date.slice(5, 7)), repeat.day)
}

export function isPatternDate(s: Pattern, date: string): boolean {
  // A day that is not one (2030-02-30, from a forged key) is never on a pattern, however `Date` reads it.
  if (!isCalendarDate(date) || date < s.start || (s.until !== null && date > s.until)) return false
  return onPattern(s, date)
}

/** The pattern's dates in [from, to], inclusive, never before `start` nor after `until`. */
export function datesOf(s: Pattern, from: string, to: string): readonly string[] {
  const first = from < s.start ? s.start : from
  const last = s.until !== null && s.until < to ? s.until : to
  if (first > last) return []
  const out: string[] = []
  for (let day = dayNumber(first); day <= dayNumber(last); day++) {
    const date = dateOf(day)
    if (onPattern(s, date)) out.push(date)
  }
  return out
}

/**
 * The latest pattern date on or before `day` (and not after `until`), or `undefined`. What the daily
 * generation creates. `probe`, for the tests only: called once for each date looked at.
 */
export function latestOnOrBefore(s: Pattern, day: string, probe: (date: string) => void = () => undefined): string | undefined {
  const cap = s.until !== null && s.until < day ? s.until : day
  if (cap < s.start) return undefined
  const { repeat } = s
  if (repeat.every === 'day') {
    const start = dayNumber(s.start)
    const found = dateOf(start + Math.floor((dayNumber(cap) - start) / repeat.interval) * repeat.interval)
    probe(found)
    return found
  }
  if (repeat.every === 'month') {
    const year = Number(cap.slice(0, 4))
    const month = Number(cap.slice(5, 7))
    const here = monthlyIn(year, month, repeat.day)
    probe(here)
    if (here <= cap) return here >= s.start ? here : undefined
    const before = month === 1 ? monthlyIn(year - 1, 12, repeat.day) : monthlyIn(year, month - 1, repeat.day)
    probe(before)
    return before >= s.start ? before : undefined
  }
  const floor = Math.max(dayNumber(s.start), dayNumber(cap) - 7 * repeat.interval)
  for (let at = dayNumber(cap); at >= floor; at--) {
    const date = dateOf(at)
    probe(date)
    if (onPattern(s, date)) return date
  }
  return undefined
}
