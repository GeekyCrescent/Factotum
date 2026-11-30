/**
 * The confirmation and the fallback (spec 2026-11-28-alarmas, design D4; crit. 20–23, 28). Pure.
 *
 * WHAT IS FINAL COMES FROM THE BOARD, NOT FROM `phone.json`: `pushed` is «`remindedAt` set and not
 * dismissed on the phone», `not-answered` is `reminderMissed`. So the tick writes ONE file
 * (`board.json`, before sending, as it always did), and no restart between two files can lose a push
 * or send one twice. Only the phone's own `dismissed` is read from `phone.json`.
 *
 * A KEY IS NEVER BUILT HERE: `keyOf` (`alarms.ts`) gives it (crit. 30).
 */

import { MISSED_AFTER_MS } from '../reminders.ts'
import type { Task } from '../types.ts'
import { keyOf } from './alarms.ts'
import { ACK_LEAD_MS } from './routes-model.ts'
import type { PhoneFile } from './store.ts'
import type { AlarmState } from './types.ts'

export type { AlarmState }

/*
 * The seven states (`types.ts`):
 * - `no-phone`      no phone paired: it goes by push;
 * - `pending`       unconfirmed and `now < at − ACK_LEAD_MS`: it can still be confirmed;
 * - `will-push`     unconfirmed and no margin left: it goes by push. Also an alarm set under 2 min, by the clock alone;
 * - `on-phone`      confirmed in time; before its hour or ringing;
 * - `dismissed`     dismissed on the phone;
 * - `pushed`        the fallback went out;
 * - `not-answered`  24 h and nobody answered: `reminderMissed`.
 */

/** Paired, and the phone confirmed this very `at` in time. `unpair` empties the acks too. */
function isConfirmed(card: Task, phone: PhoneFile): boolean {
  const key = keyOf(card)
  return key !== undefined && phone.phone !== null && phone.acks[key]?.at === card.remindAt
}

/** The first that holds wins: the board's final word, then the phone, then the clock (design D4). */
export function alarmStateOf(card: Task, phone: PhoneFile, now: Date): AlarmState {
  if (card.reminderMissed) return 'not-answered'
  if (card.remindedAt !== null) {
    const key = keyOf(card)
    return key !== undefined && phone.outcomes[key] === 'dismissed' ? 'dismissed' : 'pushed'
  }
  if (phone.phone === null) return 'no-phone'
  if (isConfirmed(card, phone)) return 'on-phone'
  const at = Date.parse(card.remindAt ?? '')
  return now.getTime() < at - ACK_LEAD_MS ? 'pending' : 'will-push'
}

/** By card id, for `GET /board`: the cards with an alarm, or nothing when none has one. */
export function alarmStatesOf(cards: readonly Task[], phone: PhoneFile, now: Date): Readonly<Record<string, AlarmState>> | undefined {
  const marked = cards.filter((card) => card.alarm === true && card.remindAt !== null)
  if (marked.length === 0) return undefined
  return Object.fromEntries(marked.map((card) => [card.id, alarmStateOf(card, phone, now)]))
}

/**
 * What the tick does with an alarm that is due (open, `remindAt ≤ now`, not reminded, not missed):
 * the push of today, nothing, or mark it missed. More than 24 h is missed confirmed or not, so a
 * daemon stopped for a day does not send an old push (crit. 36 of tareas-kanban).
 */
export function fallbackOf(card: Task, phone: PhoneFile, now: Date): 'push' | 'wait' | 'missed' {
  const at = Date.parse(card.remindAt ?? '')
  if (now.getTime() - at > MISSED_AFTER_MS) return 'missed'
  return isConfirmed(card, phone) ? 'wait' : 'push'
}
