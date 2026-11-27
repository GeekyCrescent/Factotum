/**
 * The summary of the Monday review (crit. 5.2, design D8), PURE so `node --test` reaches it: what the
 * cycle that closes did, and the heatmap of `GET /activity`.
 *
 * DONE AND CANCELED OF THE CYCLE are the cards of `openCycle` in those columns — the daemon keeps them on
 * the board until the close archives them. The carried ones are `carriedOf` (`review-model.ts`). The
 * days and the streak are the daemon's (`GET /activity`), checked here at the edge.
 */

import type { Activity, BoardView } from '../types.ts'
import { weekdayOf } from './day-model.ts'

export interface Tally {
  readonly done: number
  readonly canceled: number
}

export function tallyOf(view: BoardView): Tally {
  const inCycle = view.tasks.filter((task) => task.cycle === view.openCycle)
  return {
    done: inCycle.filter((task) => task.status === 'done').length,
    canceled: inCycle.filter((task) => task.status === 'canceled').length,
  }
}

/** The darkest a day gets: three or more completed (the mockup's scale). */
export const HEAT_MAX_LEVEL = 3

export type HeatLevel = 0 | 1 | 2 | 3

export function heatLevel(done: number): HeatLevel {
  if (!(done > 0)) return 0
  return Math.min(HEAT_MAX_LEVEL, Math.max(1, Math.floor(done))) as HeatLevel
}

export interface HeatCell {
  readonly date: string
  readonly done: number
  readonly level: HeatLevel
  readonly isToday: boolean
}

/** The days as the daemon gave them, oldest first: 4 rows of 7, in that order. */
export function heatOf(days: Activity['days'], today: string): readonly HeatCell[] {
  return days.map(({ date, done }) => ({ date, done, level: heatLevel(done), isToday: date === today }))
}

/** Sunday first, as `weekdayOf` counts. */
const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const

/** The letters over the grid's columns: the weekdays of its first row, whatever day it starts on. */
export function weekdayLetters(days: Activity['days']): readonly string[] {
  return days.slice(0, LETTERS.length).map(({ date }) => LETTERS[weekdayOf(date)] ?? '')
}

export function streakLine(streak: number): string {
  return streak === 1 ? 'day' : 'days'
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isDay(value: unknown): value is Activity['days'][number] {
  if (typeof value !== 'object' || value === null) return false
  const { date, done } = value as Record<string, unknown>
  return typeof date === 'string' && DAY.test(date) && isCount(done)
}

/** What `GET /activity` answered, or `undefined` when it is not days and a streak. */
export function activityOf(body: unknown): Activity | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { days, streak } = body as Record<string, unknown>
  if (!Array.isArray(days) || !days.every(isDay) || !isCount(streak)) return undefined
  return { days, streak }
}
