/**
 * «Repeat»: the sheet's form and the pattern in words (spec 2026-11-28-calendario, design D9; crit. 4.1,
 * 4.6), PURE so `node --test` reaches it.
 *
 * FIVE PATTERNS ON THE SCREEN, THREE IN THE DATA: «Daily» and «Every N days» are `every: 'day'`,
 * «Weekly» and «Every N weeks» are `every: 'week'`, «Monthly» is `every: 'month'`. The form keeps text as
 * typed; `repeatOf` turns it into the body the daemon takes, or names the field that is wrong — the same
 * limits the daemon holds (crit. 3.13), so the sheet says it before a round trip.
 *
 * `describeRepeat` is the one sentence for the row of the view, the occurrence's sheet and the month.
 */

import type { Repeat, Weekday } from '../types.ts'
import { weekdayOf } from './day-model.ts'

export type Pattern = 'daily' | 'days' | 'weekly' | 'weeks' | 'monthly'

export const PATTERNS: readonly { readonly value: Pattern; readonly label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'days', label: 'Every N days' },
  { value: 'weeks', label: 'Every N weeks' },
]

export const WEEKDAYS: readonly { readonly value: Weekday; readonly short: string }[] = [
  { value: 1, short: 'Mon' },
  { value: 2, short: 'Tue' },
  { value: 3, short: 'Wed' },
  { value: 4, short: 'Thu' },
  { value: 5, short: 'Fri' },
  { value: 6, short: 'Sat' },
  { value: 7, short: 'Sun' },
]

export interface RepeatForm {
  readonly pattern: Pattern
  /** N of «Every N days / weeks», as typed. */
  readonly interval: string
  readonly days: readonly Weekday[]
  /** The day of the month, as typed. */
  readonly day: string
  /** `HH:MM`, or empty for no reminder. */
  readonly time: string
  readonly alarm: boolean
  /** `YYYY-MM-DD`, or empty for «Never». */
  readonly until: string
}

/** What `POST /tasks/:id/repeat` and `POST /series/:id` take. */
export interface RepeatBody {
  readonly repeat: Repeat
  readonly remindTime: string | null
  readonly alarm: boolean
  readonly until: string | null
}

export type Shaped = { readonly ok: true; readonly body: RepeatBody } | { readonly ok: false; readonly field: keyof RepeatForm; readonly reason: string }

export interface SeriesShape {
  readonly repeat: Repeat
  readonly remindTime: string | null
  readonly alarm?: boolean
  readonly until: string | null
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** 1 for Monday … 7 for Sunday, from the client's 0-for-Sunday. */
function isoWeekday(date: string): Weekday {
  const day = weekdayOf(date)
  return (day === 0 ? 7 : day) as Weekday
}

function patternOf(repeat: Repeat): Pattern {
  if (repeat.every === 'month') return 'monthly'
  if (repeat.every === 'day') return repeat.interval === 1 ? 'daily' : 'days'
  return repeat.interval === 1 ? 'weekly' : 'weeks'
}

/** The form for a series, or a new one with today's weekday and day of the month ready. */
export function formOf(series: SeriesShape | undefined, today: string): RepeatForm {
  const blank: RepeatForm = { pattern: 'daily', interval: '2', days: [isoWeekday(today)], day: String(Number(today.slice(8, 10))), time: '', alarm: false, until: '' }
  if (series === undefined) return blank
  const { repeat } = series
  return {
    pattern: patternOf(repeat),
    interval: repeat.every === 'month' || repeat.interval === 1 ? blank.interval : String(repeat.interval),
    days: repeat.every === 'week' ? repeat.days : blank.days,
    day: repeat.every === 'month' ? String(repeat.day) : blank.day,
    time: series.remindTime ?? '',
    alarm: series.alarm === true,
    until: series.until ?? '',
  }
}

function whole(text: string, min: number, max: number): number | undefined {
  if (!/^\d+$/.test(text.trim())) return undefined
  const n = Number(text.trim())
  return n >= min && n <= max ? n : undefined
}

function isDay(value: string): boolean {
  return DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

function repeatFrom(form: RepeatForm): Repeat | { readonly field: keyof RepeatForm; readonly reason: string } {
  const days = [...new Set(form.days)].sort((a, b) => a - b)
  switch (form.pattern) {
    case 'daily':
      return { every: 'day', interval: 1 }
    case 'days': {
      const n = whole(form.interval, 1, 365)
      return n === undefined ? { field: 'interval', reason: 'Every 1 to 365 days' } : { every: 'day', interval: n }
    }
    case 'weekly':
    case 'weeks': {
      const n = form.pattern === 'weekly' ? 1 : whole(form.interval, 1, 52)
      if (n === undefined) return { field: 'interval', reason: 'Every 1 to 52 weeks' }
      return days.length === 0 ? { field: 'days', reason: 'Pick at least one day' } : { every: 'week', interval: n, days }
    }
    case 'monthly': {
      const day = whole(form.day, 1, 31)
      return day === undefined ? { field: 'day', reason: 'A day from 1 to 31' } : { every: 'month', day }
    }
  }
}

export function repeatOf(form: RepeatForm): Shaped {
  const repeat = repeatFrom(form)
  if ('field' in repeat) return { ok: false, field: repeat.field, reason: repeat.reason }
  if (form.time !== '' && !HHMM.test(form.time)) return { ok: false, field: 'time', reason: 'An hour is HH:MM' }
  if (form.alarm && form.time === '') return { ok: false, field: 'alarm', reason: 'An alarm needs a reminder time' }
  if (form.until !== '' && !isDay(form.until)) return { ok: false, field: 'until', reason: 'An end is a real day' }
  return { ok: true, body: { repeat, remindTime: form.time === '' ? null : form.time, alarm: form.alarm, until: form.until === '' ? null : form.until } }
}

/** «08:00» → «8:00»: the hour as it is said. */
function spoken(time: string): string {
  return time.startsWith('0') ? time.slice(1) : time
}

function patternWords(repeat: Repeat): string {
  if (repeat.every === 'day') return repeat.interval === 1 ? 'Every day' : `Every ${repeat.interval} days`
  if (repeat.every === 'month') return `Monthly on day ${repeat.day}`
  const names = repeat.days.map((d) => WEEKDAYS.find((w) => w.value === d)?.short ?? '').join(', ')
  if (repeat.interval === 1) return repeat.days.length === 7 ? 'Every day of the week' : names
  return `Every ${repeat.interval} weeks on ${names}`
}

/** «Every day at 8:00», «Mon, Wed, Fri», «Every 2 weeks on Mon, Thu», «Monthly on day 31»; «, with an alarm». */
export function describeRepeat(repeat: Repeat, remindTime: string | null, alarm: boolean): string {
  const at = remindTime === null ? '' : ` at ${spoken(remindTime)}`
  return `${patternWords(repeat)}${at}${alarm && remindTime !== null ? ', with an alarm' : ''}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** «Repeats every day at 8:00», «Repeats on Mon, Wed, Fri», «…, until 31 Jan 2027»: the view of an occurrence (crit. 4.6). */
export function repeatsLine(series: SeriesShape): string {
  const words = describeRepeat(series.repeat, series.remindTime, series.alarm === true)
  const lead = /^(Every|Monthly)/.test(words) ? `Repeats ${words.charAt(0).toLowerCase()}${words.slice(1)}` : `Repeats on ${words}`
  if (series.until === null) return lead
  const until = series.until
  return `${lead}, until ${Number(until.slice(8, 10))} ${MONTHS[Number(until.slice(5, 7)) - 1] ?? ''} ${until.slice(0, 4)}`
}
