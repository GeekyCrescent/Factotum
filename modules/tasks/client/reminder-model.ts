/**
 * The reminder's shortcuts (S6), PURE so `node --test` reaches it: a reminder is always an explicit
 * hour, and a due date alone never reminds — but from a due date, two hours are one tap away.
 * The values are what a `datetime-local` input holds: the hour on THIS device, turned into an instant
 * when saved (`reminderFrom`, below).
 *
 * `reminderFrom` and `localInputOf` moved here from `model.ts` (spec 2026-11-28-alarmas, D9): the pieces
 * of the reminder live together, and `model.ts` stays under the house limit.
 */

const DAY_MS = 24 * 60 * 60 * 1000

function isDay(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsed = new Date(`${date}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
}

export function reminderShortcuts(due: string): readonly { readonly label: string; readonly value: string }[] {
  if (!isDay(due)) return []
  const before = new Date(Date.parse(`${due}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)
  return [
    { label: 'The due date, 9:00', value: `${due}T09:00` },
    { label: 'The day before, 18:00', value: `${before}T18:00` },
  ]
}

const pad = (n: number): string => String(Math.abs(n)).padStart(2, '0')

/**
 * A `datetime-local` value as ISO with THIS DEVICE's offset, or `null` for an empty or broken one.
 * The board stores the instant; the offset only keeps it readable.
 */
export function reminderFrom(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null
  const date = new Date(local)
  if (Number.isNaN(date.getTime())) return null
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return `${local}:00${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
}

/** The other way: what a `datetime-local` input shows for a stored reminder, on this device. */
export function localInputOf(iso: string | null): string {
  if (iso === null) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
