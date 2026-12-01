/**
 * Which (series, date) already has a card, and which are VIRTUAL (spec 2026-11-28-calendario, design D4).
 * PURE. The one answer to both questions: `calendarView`, `materializeOne`, `generate`, `alarmsAhead` and
 * `resolveAlarm` all ask here, so «virtual» cannot mean two things.
 *
 * A CARD IS LOOKED FOR EVERYWHERE: `board.tasks` in any status, and every closed cycle's `done` and
 * `canceled`. Only the open ones would bring back a future occurrence completed (or canceled, the way to
 * skip a day) and archived by a close before its day (crit. 3.11b).
 *
 * BY THE PATTERN DATE (`occurrence.date`), never `due`: a moved occurrence still holds its pattern date.
 *
 * VIRTUAL: a pattern date after `through` (the daily generation dealt with the rest) and up to `until`,
 * not in `ahead` (made a card before its day: dealt with, even if that card is gone since) and with no
 * card. So a deleted occurrence never comes back as a future one (crit. 3.11c).
 */

import { plusDays } from '../cycle.ts'
import { datesOf, isPatternDate } from '../series.ts'
import type { Board, Series, Task } from '../types.ts'

/** The index's key: the only place it is spelled. */
export function occurrenceKey(series: string, date: string): string {
  return `${series}|${date}`
}

/** Every `series|date` that has a card, anywhere in the file. */
export function occurrenceIndex(board: Board): ReadonlySet<string> {
  const index = new Set<string>()
  const add = (card: Task): void => {
    if (card.occurrence !== undefined) index.add(occurrenceKey(card.occurrence.series, card.occurrence.date))
  }
  for (const card of board.tasks) add(card)
  for (const cycle of board.cycles) {
    for (const card of cycle.done) add(card)
    for (const card of cycle.canceled) add(card)
  }
  return index
}

export function hasCard(index: ReadonlySet<string>, series: string, date: string): boolean {
  return index.has(occurrenceKey(series, date))
}

/** The card of that (series, pattern date), on the board or `archived` in a closed cycle. */
export function findOccurrence(board: Board, series: string, date: string): { readonly card: Task; readonly archived: boolean } | undefined {
  const mine = (card: Task): boolean => card.occurrence?.series === series && card.occurrence.date === date
  const live = board.tasks.find(mine)
  if (live !== undefined) return { card: live, archived: false }
  for (const cycle of board.cycles) {
    const archived = cycle.done.find(mine) ?? cycle.canceled.find(mine)
    if (archived !== undefined) return { card: archived, archived: true }
  }
  return undefined
}

function dealtWith(s: Series, index: ReadonlySet<string>, date: string): boolean {
  return date <= s.through || (s.ahead?.includes(date) ?? false) || hasCard(index, s.id, date)
}

export function isVirtual(s: Series, index: ReadonlySet<string>, date: string): boolean {
  return isPatternDate(s, date) && !dealtWith(s, index, date)
}

/** The virtual dates in [from, to]. */
export function virtualDates(s: Series, index: ReadonlySet<string>, from: string, to: string): readonly string[] {
  const after = plusDays(s.through, 1)
  return datesOf(s, from > after ? from : after, to).filter((date) => !dealtWith(s, index, date))
}
