/**
 * «Move to day…» (spec 2026-11-28-calendario, design D7; crit. 2.4, 2.8), PURE so `node --test` reaches it.
 *
 * Every day is counted from the DAEMON's `today` (`view.today`), never the browser's clock. «Next week»
 * is the same weekday a week after the card's own day (or a week from today without one), not Monday:
 * Monday is what a snooze gives. «Pick a date» is bounded as the daemon bounds it, ±366 days, so the
 * picker cannot offer a day the daemon would refuse.
 */

import type { Status } from '../types.ts'
import { plusDays } from './day-model.ts'

/** The daemon's limit on a reschedule (`MAX_SNOOZE_DAYS`), copied: a module imports nothing of the package. */
export const MAX_MOVE_DAYS = 366

const DAY = /^\d{4}-\d{2}-\d{2}$/

export interface MoveTargets {
  readonly tomorrow: string
  readonly nextWeek: string
  /** The bounds of «Pick a date», inclusive. */
  readonly min: string
  readonly max: string
}

export function moveTargets(today: string, due: string | null): MoveTargets {
  return {
    tomorrow: plusDays(today, 1),
    nextWeek: plusDays(due ?? today, 7),
    min: plusDays(today, -MAX_MOVE_DAYS),
    max: plusDays(today, MAX_MOVE_DAYS),
  }
}

/** What «Pick a date» sends: a real day within the bounds and not the card's own, or nothing. */
export function pickedDay(value: string, targets: MoveTargets, due: string | null): string | undefined {
  if (!DAY.test(value) || plusDays(value, 0) !== value) return undefined
  if (value < targets.min || value > targets.max || value === due) return undefined
  return value
}

/** Open cards and Triage move; Done and Canceled keep their day (crit. 2.8). */
export function canMove(status: Status): boolean {
  return status !== 'done' && status !== 'canceled'
}
