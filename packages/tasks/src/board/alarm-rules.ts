/**
 * The alarm mark on a card (spec 2026-11-28-alarmas, design D1; crit. 2, 3).
 *
 * `alarm` IS `true` OR ABSENT, like `snoozedUntil`: never `false`, never a written `undefined`. A board
 * with no alarms is byte for byte today's, and the build before reads it (requirements §0.6).
 *
 * ONE RULE, in two places: a card carries the mark only while it has a reminder and is not finished.
 * `applyAlarm` is what the owner asked for, checked against that rule; `settleAlarm` is what any
 * other change leaves, with the rule applied silently. `ops.ts` calls them and holds no alarm logic.
 */

import type { Result, Task } from '../types.ts'

const FINISHED = new Set<Task['status']>(['done', 'canceled'])

/** The card without the key: it goes, it is never written `undefined`. */
export function withoutAlarm(card: Task): Task {
  if (card.alarm === undefined) return card
  const { alarm: _gone, ...rest } = card
  return rest
}

/** The rule applied: the mark goes from a finished card and from one without a reminder. */
export function settleAlarm(card: Task): Task {
  return card.remindAt === null || FINISHED.has(card.status) ? withoutAlarm(card) : card
}

/**
 * `card` is the card AFTER the rest of the change. `true` marks it, or is a `400` naming `alarm`;
 * `false` unmarks it; `undefined` leaves what it had, through the rule.
 */
export function applyAlarm(card: Task, requested: boolean | undefined): Result<Task> {
  if (requested === undefined) return { ok: true, value: settleAlarm(card) }
  if (!requested) return { ok: true, value: withoutAlarm(card) }
  if (card.remindAt === null) return { ok: false, error: { code: 'invalid', field: 'alarm', reason: 'an alarm needs a reminder' } }
  if (FINISHED.has(card.status)) return { ok: false, error: { code: 'invalid', field: 'alarm', reason: 'a finished card takes no alarm' } }
  return { ok: true, value: { ...card, alarm: true } }
}
