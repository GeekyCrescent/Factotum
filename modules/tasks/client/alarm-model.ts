/**
 * The alarm on a card (spec 2026-11-28-alarmas, D9), PURE so `node --test` reaches it.
 *
 * The first cut only brings the switch: whether it is offered, and how the draft holds it. The seven
 * states the sheet will show (crit. 28) arrive in block G.
 */

import type { Status } from '../types.ts'

/** How the draft holds the switch: every field of `Draft` is a string, and `edit` takes one. */
export const ALARM_ON = 'on'

/** Only with a reminder, and only on an open card: the board refuses an alarm anywhere else (D1). */
export function canMarkAlarm(remind: string, status: Status): boolean {
  return remind !== '' && status !== 'done' && status !== 'canceled'
}
