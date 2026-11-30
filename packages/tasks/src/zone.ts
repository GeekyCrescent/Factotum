/**
 * Hours in the board's zone (spec 2026-11-28-calendario, design D2). PURE, with `Intl` and no library.
 *
 * Its own file because `cycle.ts` is about days only. Phase 1 holds `localTime`, which the month needs
 * for a reminder's hour; `zonedInstant` (a day and an `HH:MM` back to an instant) joins it in phase 2.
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
