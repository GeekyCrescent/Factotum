/**
 * The alarms the phone rings, as pure functions (spec 2026-11-28-alarmas, design D3; crit. 6, 8b, 30;
 * and the repeating cards of spec 2026-11-28-calendario, design D10).
 *
 * A KEY IS OPAQUE TO EVERYONE BUT THIS FILE, and it has two shapes:
 *
 * | What                                               | Key                                   | Built by                       |
 * |----------------------------------------------------|---------------------------------------|--------------------------------|
 * | any card, ALSO an occurrence, moved or not          | `<taskId>@<at>`                       | `keyOf`, and `alarmKey` here   |
 * | an occurrence still VIRTUAL (no card yet)           | `<seriesId>/<pattern date>@<at>`      | `seriesKey`, from `alarmsAhead`|
 *
 * The virtual key carries the PATTERN date, never the local day of `at`: a moved occurrence is a card,
 * with a card's key, and holds its pattern date in the index (`occurrence-index.ts`). When the midnight
 * generation makes the card, the phone with no network still has the virtual one confirmed:
 * `keysOf(card)` lets that confirmation count for the card (`fallback.ts`, crit. 3.17).
 *
 * `alarmsAhead` PRODUCES keys and `resolveAlarm` READS them; nothing outside this file splits one
 * (crit. 30): a `grep` for the separator finds this file and nothing else.
 *
 * `standsStill` DOES NOT LOOK AT THE CLOCK. The ring check arrives at the alarm's hour or after it (a
 * snooze is 5 or 10 minutes late), when the alarm has already left `alarmsAhead` (requirements §8,
 * blocker 1 of the v1 audit).
 */

import { localDate } from '../cycle.ts'
import { isCalendarDate } from '../shape.ts'
import { findOccurrence, isVirtual, occurrenceIndex, virtualDates } from '../board/occurrence-index.ts'
import type { Board, Series, Task } from '../types.ts'
import { zonedInstant } from '../zone.ts'

export const ALARM_HORIZON_MS = 14 * 24 * 60 * 60 * 1000
export const MAX_ALARMS = 100
export const MAX_ALARM_TITLE_CHARS = 120

const SEPARATOR = '@'
const SERIES_SEPARATOR = '/'
const OPEN = new Set<Task['status']>(['backlog', 'todo', 'in_progress', 'blocked'])

export interface Alarm {
  readonly key: string
  /** The card's id; for a virtual occurrence, its series' id (the task view takes it to the month). */
  readonly taskId: string
  readonly title: string
  readonly at: string
}

/** A key that names a card (live or archived), or a virtual occurrence of a series. */
export type Resolved =
  | { readonly card: Task; readonly at: string; readonly archived: boolean }
  | { readonly virtual: { readonly series: Series; readonly date: string }; readonly at: string }

export function alarmKey(taskId: string, at: string): string {
  return `${taskId}${SEPARATOR}${at}`
}

/** The key of a virtual occurrence: its series, its PATTERN date, its hour. */
export function seriesKey(seriesId: string, date: string, at: string): string {
  return alarmKey(`${seriesId}${SERIES_SEPARATOR}${date}`, at)
}

/** The key of a card's alarm, or none if it carries no alarm or no reminder. */
export function keyOf(card: Task): string | undefined {
  return card.alarm === true && card.remindAt !== null ? alarmKey(card.id, card.remindAt) : undefined
}

/**
 * Every key a card's alarm may have been confirmed under: its own, and — an occurrence — the virtual one
 * of its pattern date with its CURRENT hour. Nothing for a card `keyOf` gives none to (crit. 3.17).
 */
export function keysOf(card: Task): readonly string[] {
  const own = keyOf(card)
  if (own === undefined || card.remindAt === null) return []
  return card.occurrence === undefined ? [own] : [own, seriesKey(card.occurrence.series, card.occurrence.date, card.remindAt)]
}

interface Timed {
  readonly alarm: Alarm
  readonly ms: number
}

function cardAlarms(board: Board): readonly Timed[] {
  return board.tasks
    .filter((card) => card.alarm === true && OPEN.has(card.status) && card.remindAt !== null && card.remindedAt === null && !card.reminderMissed)
    .map((card) => {
      const at = card.remindAt as string
      return { alarm: { key: alarmKey(card.id, at), taskId: card.id, title: card.title.slice(0, MAX_ALARM_TITLE_CHARS), at }, ms: Date.parse(at) }
    })
}

/** The virtual occurrences with an alarm, from today to the horizon's day; a time that cannot be placed is skipped. */
function virtualAlarms(board: Board, from: number, until: number): readonly Timed[] {
  const series = (board.series ?? []).filter((s) => s.alarm === true && s.remindTime !== null)
  if (series.length === 0) return []
  let first: string
  let last: string
  try {
    first = localDate(new Date(from), board.timeZone)
    last = localDate(new Date(until), board.timeZone)
  } catch {
    // A zone `Intl` does not know: no virtual alarm, and no error (design D10).
    return []
  }
  const index = occurrenceIndex(board)
  return series.flatMap((s) =>
    virtualDates(s, index, first, last).flatMap((date) => {
      const at = zonedInstant(date, s.remindTime as string, board.timeZone)
      if (at === undefined) return []
      return [{ alarm: { key: seriesKey(s.id, date, at), taskId: s.id, title: s.template.title.slice(0, MAX_ALARM_TITLE_CHARS), at }, ms: Date.parse(at) }]
    }),
  )
}

/** Future, inside the horizon, open, out of Triage, not yet answered — cards and virtual ones together; nearest first, at most 100. */
export function alarmsAhead(board: Board, now: Date): readonly Alarm[] {
  const from = now.getTime()
  const until = from + ALARM_HORIZON_MS
  return [...cardAlarms(board), ...virtualAlarms(board, from, until)]
    .filter(({ ms }) => !Number.isNaN(ms) && ms > from && ms <= until)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, MAX_ALARMS)
    .map(({ alarm }) => alarm)
}

function archivedCard(board: Board, id: string): Task | undefined {
  for (const cycle of board.cycles) {
    const found = cycle.done.find((t) => t.id === id) ?? cycle.canceled.find((t) => t.id === id)
    if (found !== undefined) return found
  }
  return undefined
}

/** `<seriesId>/<date>`: the card of that pattern date if it has one, else the virtual day if it still is one. */
function resolveSeries(board: Board, name: string, at: string): Resolved | undefined {
  const slash = name.indexOf(SERIES_SEPARATOR)
  const seriesId = name.slice(0, slash)
  const date = name.slice(slash + 1)
  // Only a real day: a forged one would otherwise be made a card the board could not read back.
  if (seriesId === '' || !isCalendarDate(date)) return undefined
  const found = findOccurrence(board, seriesId, date)
  if (found !== undefined) return { card: found.card, at, archived: found.archived }
  const series = board.series?.find((s) => s.id === seriesId)
  // A date already dealt with (lost, deleted, made ahead) no longer resolves, so its outcomes are pruned.
  return series !== undefined && isVirtual(series, occurrenceIndex(board), date) ? { virtual: { series, date }, at } : undefined
}

/** From a key to its card (on the live board OR in a closed cycle) or its virtual day, and its `at`. */
export function resolveAlarm(board: Board, key: string): Resolved | undefined {
  const cut = key.indexOf(SEPARATOR)
  if (cut <= 0 || cut === key.length - 1) return undefined
  const name = key.slice(0, cut)
  const at = key.slice(cut + 1)
  if (name.includes(SERIES_SEPARATOR)) return resolveSeries(board, name, at)
  const live = board.tasks.find((t) => t.id === name)
  if (live !== undefined) return { card: live, at, archived: false }
  const archived = archivedCard(board, name)
  return archived === undefined ? undefined : { card: archived, at, archived: true }
}

/**
 * A card: open, marked, and its reminder is still the key's `at`. A virtual day: its series still has
 * the alarm, and that day at its time is still the key's `at`. Never the clock, never `remindedAt`.
 */
export function standsStill(board: Board, key: string): boolean {
  const found = resolveAlarm(board, key)
  if (found === undefined) return false
  if ('virtual' in found) {
    const { series, date } = found.virtual
    if (series.alarm !== true || series.remindTime === null) return false
    const at = zonedInstant(date, series.remindTime, board.timeZone)
    return at !== undefined && at === found.at
  }
  if (found.archived) return false
  const { card, at } = found
  return OPEN.has(card.status) && card.alarm === true && card.remindAt === at
}

/** What the phone must hold, as one stable string: keys, ids and titles. `nudge.ts` compares it. */
export function fingerprint(alarms: readonly Alarm[]): string {
  return JSON.stringify(alarms.map((a) => [a.key, a.taskId, a.title]))
}
