/**
 * The alarms the phone rings, as pure functions (spec 2026-11-28-alarmas, design D3; crit. 6, 8b, 30).
 *
 * A KEY IS OPAQUE TO EVERYONE BUT THIS FILE. Today it is `<taskId>@<remindAt>`; an occurrence of a
 * recurring card (the calendar spec) will have another shape. `alarmsAhead` is the only place that
 * PRODUCES keys (with `keyOf`, the key of one card, for the tick and the sheet) and `resolveAlarm` the
 * only one that READS them (crit. 30): a `grep` for `@` splitting
 * finds this file and nothing else.
 *
 * `standsStill` DOES NOT LOOK AT THE CLOCK. The ring check arrives at the alarm's hour or after it (a
 * snooze is 5 or 10 minutes late), when the alarm has already left `alarmsAhead` (requirements §8,
 * blocker 1 of the v1 audit).
 */

import type { Board, Task } from '../types.ts'

export const ALARM_HORIZON_MS = 14 * 24 * 60 * 60 * 1000
export const MAX_ALARMS = 100
export const MAX_ALARM_TITLE_CHARS = 120

const SEPARATOR = '@'
const OPEN = new Set<Task['status']>(['backlog', 'todo', 'in_progress', 'blocked'])

export interface Alarm {
  readonly key: string
  readonly taskId: string
  readonly title: string
  readonly at: string
}

export interface Resolved {
  readonly card: Task
  readonly at: string
  readonly archived: boolean
}

export function alarmKey(taskId: string, at: string): string {
  return `${taskId}${SEPARATOR}${at}`
}

/** The key of a card's alarm, or none if it carries no alarm or no reminder. */
export function keyOf(card: Task): string | undefined {
  return card.alarm === true && card.remindAt !== null ? alarmKey(card.id, card.remindAt) : undefined
}

/** Future, inside the horizon, open, out of Triage, not yet answered; nearest first, at most 100. */
export function alarmsAhead(board: Board, now: Date): readonly Alarm[] {
  const from = now.getTime()
  const until = from + ALARM_HORIZON_MS
  return board.tasks
    .filter((card) => card.alarm === true && OPEN.has(card.status) && card.remindAt !== null && card.remindedAt === null && !card.reminderMissed)
    .map((card) => ({ card, ms: Date.parse(card.remindAt as string) }))
    .filter(({ ms }) => !Number.isNaN(ms) && ms > from && ms <= until)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, MAX_ALARMS)
    .map(({ card }) => {
      const at = card.remindAt as string
      return { key: alarmKey(card.id, at), taskId: card.id, title: card.title.slice(0, MAX_ALARM_TITLE_CHARS), at }
    })
}

function archivedCard(board: Board, id: string): Task | undefined {
  for (const cycle of board.cycles) {
    const found = cycle.done.find((t) => t.id === id) ?? cycle.canceled.find((t) => t.id === id)
    if (found !== undefined) return found
  }
  return undefined
}

/** From a key to its card and its `at`, on the live board OR in a closed cycle. */
export function resolveAlarm(board: Board, key: string): Resolved | undefined {
  const cut = key.indexOf(SEPARATOR)
  if (cut <= 0 || cut === key.length - 1) return undefined
  const id = key.slice(0, cut)
  const at = key.slice(cut + 1)
  const live = board.tasks.find((t) => t.id === id)
  if (live !== undefined) return { card: live, at, archived: false }
  const archived = archivedCard(board, id)
  return archived === undefined ? undefined : { card: archived, at, archived: true }
}

/** Open, marked, and its reminder is still the key's `at`. Never the clock, never `remindedAt`. */
export function standsStill(board: Board, key: string): boolean {
  const found = resolveAlarm(board, key)
  if (found === undefined || found.archived) return false
  const { card, at } = found
  return OPEN.has(card.status) && card.alarm === true && card.remindAt === at
}

/** What the phone must hold, as one stable string: keys and titles. `nudge.ts` compares it. */
export function fingerprint(alarms: readonly Alarm[]): string {
  return JSON.stringify(alarms.map((a) => [a.key, a.title]))
}
