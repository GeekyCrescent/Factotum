/**
 * The board's calendar day (crit. 4.0), PURE so `node --test` reaches it.
 *
 * `todayIn` is the day a STORED time fell on in the board's zone (`next.at`), never the clock: the
 * day the board is on is `view.today`, from the daemon. `untilNextDay` is how long to wait before the
 * board is read again after its next midnight, from `view.today` and `view.timeZone`: the browser's
 * clock only measures the wait, it never decides the day.
 *
 * ONE FORMAT PER ZONE, kept for the page's life; a zone this browser does not know is remembered as
 * such and answers `undefined` instead of throwing a `RangeError` into a render.
 */

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
/** «A little after» midnight: the daemon's clock and this one need not agree to the second. */
export const NEXT_DAY_MARGIN_MS = 30 * SECOND_MS
/** A midnight already gone (a clock ahead of the daemon's) is asked again a minute later, not at once. */
export const MIN_WAIT_MS = MINUTE_MS
/** Well under `setTimeout`'s limit; a later midnight is reached by the next read, which waits again. */
const MAX_WAIT_MS = 26 * HOUR_MS
/** A summer-time jump that skips midnight is never more than this: the day starts within it. */
const SKIP_STEP_MS = 15 * MINUTE_MS
const SKIP_STEPS = 8

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 24 * HOUR_MS

/**
 * CALENDAR DAYS, the one conversion of the client: a `YYYY-MM-DD` read as a date with no zone (UTC
 * arithmetic on the date itself), so no zone and no summer-time change can move it.
 */
export function dayNumber(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY_MS
}

/** 0 for Sunday to 6 for Saturday. */
export function weekdayOf(date: string): number {
  return new Date(dayNumber(date) * DAY_MS).getUTCDay()
}

/** The calendar day `days` after `date`. */
export function plusDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10)
}

const formats = new Map<string, Intl.DateTimeFormat | null>()

function formatOf(timeZone: string): Intl.DateTimeFormat | undefined {
  if (!formats.has(timeZone)) {
    try {
      const options = { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' } as const
      formats.set(timeZone, new Intl.DateTimeFormat('en-CA', options))
    } catch {
      // An unknown zone: remembered, so the next call does not try again.
      formats.set(timeZone, null)
    }
  }
  return formats.get(timeZone) ?? undefined
}

interface Wall {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}

/** The wall clock in `timeZone` at the instant `ms`, or `undefined` for a zone or time that cannot be read. */
function wallAt(timeZone: string, ms: number): Wall | undefined {
  const format = formatOf(timeZone)
  if (format === undefined || !Number.isFinite(ms)) return undefined
  const parts = new Map(format.formatToParts(ms).map((part) => [part.type, Number(part.value)]))
  const get = (type: Intl.DateTimeFormatPartTypes): number => parts.get(type) ?? 0
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') }
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0')
const dayOf = (wall: Wall): string => `${pad(wall.year, 4)}-${pad(wall.month)}-${pad(wall.day)}`

/** `YYYY-MM-DD` of the instant `at` in `timeZone`; `undefined` for an unknown zone or an invalid time. */
export function todayIn(timeZone: string, at: Date): string | undefined {
  const wall = wallAt(timeZone, at.getTime())
  return wall === undefined ? undefined : dayOf(wall)
}

/** How far `timeZone` is ahead of UTC at the instant `ms`. */
function offsetAt(timeZone: string, ms: number): number | undefined {
  const wall = wallAt(timeZone, ms)
  if (wall === undefined) return undefined
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second)
  return asUtc - Math.floor(ms / SECOND_MS) * SECOND_MS
}

/** The instant the day after `today` begins in `timeZone`; `undefined` for a day or zone that cannot be read. */
export function nextDayStart(today: string, timeZone: string): number | undefined {
  const match = DAY.exec(today)
  if (match === null) return undefined
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  // `2026-13-40` would roll over into another day: only a real calendar day is read.
  if (new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) !== today) return undefined
  const midnight = Date.UTC(year, month - 1, day + 1)
  const tomorrow = new Date(midnight).toISOString().slice(0, 10)
  const first = offsetAt(timeZone, midnight)
  if (first === undefined) return undefined
  const guess = midnight - first
  const second = offsetAt(timeZone, guess) ?? first
  const start = midnight - second
  // Where midnight does not exist (a jump forward at 00:00), the day starts at the first instant it shows.
  for (let step = 0; step <= SKIP_STEPS; step += 1) {
    const at = start + step * SKIP_STEP_MS
    if (todayIn(timeZone, new Date(at)) === tomorrow) return firstInstantOf(timeZone, tomorrow, at)
  }
  return start
}

/** Back from `at` to the first minute still on `day`, for a day that began between two steps. */
function firstInstantOf(timeZone: string, day: string, at: number): number {
  let first = at
  while (todayIn(timeZone, new Date(first - MINUTE_MS)) === day && at - first < SKIP_STEP_MS) first -= MINUTE_MS
  return first
}

/** How long to wait, from `now`, to read the board again a little after its next midnight. */
export function untilNextDay(today: string, timeZone: string, now: number): number | undefined {
  const start = nextDayStart(today, timeZone)
  if (start === undefined) return undefined
  return Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, start - now + NEXT_DAY_MARGIN_MS))
}
