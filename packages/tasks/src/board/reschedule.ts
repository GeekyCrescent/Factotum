/**
 * Moving a card to another day (spec 2026-11-28-calendario, design D5; crit. 2.4–2.8b). PURE. In its own
 * file from the start: `ops.ts` has no room (requirements §0.6), and borrows `withTask` and `fail` from it.
 *
 * WHAT MOVES: `due`, and a PENDING reminder the same number of days at the same LOCAL hour
 * (`zonedInstant`), so «the evening before at 18:00» is still the evening before, also across a change
 * of summer time. A reminder already sent or marked missed stays where it was; so does one on a card
 * that had no `due` — there is no number of days to move it by. Moved to an earlier day, the reminder may
 * fall in the past: it is moved all the same, and the reminders' tick sends it (under 24 h late) or marks
 * it missed, as for any reminder.
 *
 * WHAT DOES NOT: the column and its place, `snoozedUntil` (the day changes, not when it comes back) and
 * the alarm's mark, which `settleAlarm` keeps while there is a reminder and the card is open. Its key
 * becomes `<id>@<new at>`, as for any card whose hour changes.
 *
 * TRIAGE IS ALLOWED, on purpose (decision 2): a card created from a day is moved before it is accepted.
 * A capture still being read is moved too: the new `updatedAt` makes the parse leave it `skipped`, the
 * rule for any change of the owner's during the read (crit. 2.8b). Done and Canceled: 409.
 *
 * THE SAME DAY IS NO CHANGE: the same board comes back, so the store writes nothing.
 */

import { localDate, plusDays } from '../cycle.ts'
import type { Board, Result, Task } from '../types.ts'
import { localTime, zonedInstant } from '../zone.ts'
import { settleAlarm } from './alarm-rules.ts'
import { fail, MAX_SNOOZE_DAYS, withTask, type Changed, type OpContext } from './ops.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const FINISHED: readonly Task['status'][] = ['done', 'canceled']

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

/** The pending reminder moved `days` days at the same local hour; `undefined` when the zone is unknown. */
function movedReminder(remindAt: string, days: number, timeZone: string): string | undefined {
  const day = plusDays(localDate(new Date(remindAt), timeZone), days)
  return zonedInstant(day, localTime(remindAt, timeZone), timeZone)
}

export function rescheduleTask(board: Board, id: string, input: { readonly due: string }, ctx: OpContext): Result<Changed> {
  const card = board.tasks.find((t) => t.id === id)
  if (card === undefined) return fail({ code: 'not-found', reason: `there is no card ${id} on the board` })
  if (FINISHED.includes(card.status)) return fail({ code: 'conflict', reason: `a card in ${card.status} keeps its day` })
  // The same day first: staying where it is is never refused, however far that day is.
  if (card.due === input.due) return { ok: true, value: { board, task: card } }
  const today = localDate(ctx.now, ctx.timeZone)
  if (Math.abs(daysBetween(today, input.due)) > MAX_SNOOZE_DAYS) {
    return fail({ code: 'invalid', field: 'due', reason: `is more than ${MAX_SNOOZE_DAYS} days from today` })
  }

  const pending = card.remindAt !== null && card.remindedAt === null && !card.reminderMissed
  const remindAt =
    pending && card.remindAt !== null && card.due !== null ? movedReminder(card.remindAt, daysBetween(card.due, input.due), ctx.timeZone) : card.remindAt
  // The zone is checked at the door (`config.ts`): this is `Intl` naming an offset `offsetOf` cannot read.
  if (remindAt === undefined) return fail({ code: 'module-error', reason: 'the reminder could not be placed in the board zone' })
  const next = settleAlarm({ ...card, due: input.due, remindAt, updatedAt: ctx.now.toISOString() })
  return { ok: true, value: withTask(board, board.tasks.map((t) => (t.id === id ? next : t)), id) }
}
