/**
 * Hours in the board's zone (spec 2026-11-28-calendario, design D2). PURE, with `Intl` and no library.
 * Its own file because `cycle.ts` is about days only.
 *
 * `localTime`: the `HH:MM` of an instant. `zonedInstant`: a day and an `HH:MM` back to an instant,
 * written with its offset — what a moved reminder and each occurrence's reminder are made of.
 *
 * THE TWO HOURS A YEAR THAT ARE NOT ONE HOUR, as Temporal's «compatible»: a time the clocks skip moves
 * on by the gap (02:30 on the morning summer time starts is 03:30), and a time that happens twice is
 * the first one. The offsets are read from `Intl` (`longOffset`) on either side of the day, never
 * assumed.
 */

/** One formatter per zone, as `formatterFor` in `cycle.ts`: building one costs more than using it. */
const formatters = new Map<string, Intl.DateTimeFormat>()

function timeFormatterFor(timeZone: string): Intl.DateTimeFormat {
  const known = formatters.get(timeZone)
  if (known !== undefined) return known
  const made = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  formatters.set(timeZone, made)
  return made
}

/** `HH:MM` of an instant in `timeZone`, 24-hour. */
export function localTime(iso: string, timeZone: string): string {
  return timeFormatterFor(timeZone).format(new Date(iso))
}

const MINUTE_MS = 60_000
/** Far enough to be on the other side of any change of offset that touches this local time. */
const AROUND_MS = 24 * 60 * MINUTE_MS

/** One formatter per zone, or `null` for a zone `Intl` does not know: asked once, remembered. */
const offsetFormatters = new Map<string, Intl.DateTimeFormat | null>()

function offsetFormatterFor(timeZone: string): Intl.DateTimeFormat | undefined {
  if (!offsetFormatters.has(timeZone)) {
    try {
      offsetFormatters.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }))
    } catch {
      offsetFormatters.set(timeZone, null)
    }
  }
  return offsetFormatters.get(timeZone) ?? undefined
}

/** The zone's offset at an instant, in minutes east of UTC: «GMT+11:00» is 660, «GMT» is 0. */
function offsetAt(format: Intl.DateTimeFormat, ms: number): number {
  const name = format.formatToParts(new Date(ms)).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT'
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name)
  if (match === null) return 0
  const minutes = Number(match[2]) * 60 + Number(match[3])
  return match[1] === '-' ? -minutes : minutes
}

function written(offset: number): string {
  const sign = offset < 0 ? '-' : '+'
  const abs = Math.abs(offset)
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

/**
 * `date` at `time` (`HH:MM`) in `timeZone`, as ISO 8601 with its offset. A time the clocks skip moves on
 * by the gap; a time that happens twice is the first one. `undefined` for a zone Intl does not know.
 */
export function zonedInstant(date: string, time: string, timeZone: string): string | undefined {
  const format = offsetFormatterFor(timeZone)
  if (format === undefined) return undefined
  // The wall time read as if it were UTC: the instant is this minus the offset in force then.
  const wall = Date.parse(`${date}T${time}:00Z`)
  const before = offsetAt(format, wall - AROUND_MS)
  const after = offsetAt(format, wall + AROUND_MS)
  // An offset holds if the instant it gives really has it. Both may (the hour happens twice: the
  // earlier instant, the larger offset), one may, or none (the hour is skipped: the offset before).
  const holds = [before, after].filter((offset) => offsetAt(format, wall - offset * MINUTE_MS) === offset)
  const instant = holds.length === 0 ? wall - before * MINUTE_MS : Math.min(...holds.map((offset) => wall - offset * MINUTE_MS))
  const offset = offsetAt(format, instant)
  return `${new Date(instant + offset * MINUTE_MS).toISOString().slice(0, 16)}:00${written(offset)}`
}
