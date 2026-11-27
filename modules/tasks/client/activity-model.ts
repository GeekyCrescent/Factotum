/**
 * The summary of the Monday review (crit. 5.2, design D8), PURE so `node --test` reaches it: what the
 * cycle that closes did, and the heatmap of `GET /activity`.
 *
 * DONE AND CANCELED OF THE CYCLE are the cards of `openCycle` in those columns — the daemon keeps them on
 * the board until the close archives them. The carried ones are `carriedOf` (`review-model.ts`). The
 * days and the streak are the daemon's (`GET /activity`), checked here at the edge.
 */

import type { Activity, BoardView } from '../types.ts'
import { plusDays, weekdayOf } from './day-model.ts'
import { shortDay } from './model.ts'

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
  // A real calendar day: `2026-02-30` is no day, and `plusDays` would move it to March.
  return typeof date === 'string' && DAY.test(date) && plusDays(date, 0) === date && isCount(done)
}

/** Oldest first, each day once: the heatmap draws them in that order. */
function inOrder(days: readonly Activity['days'][number][]): boolean {
  return days.every((day, i) => i === 0 || (days[i - 1]?.date ?? '') < day.date)
}

/** What `GET /activity` answered, or `undefined` when it is not days and a streak. */
export function activityOf(body: unknown): Activity | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { days, streak } = body as Record<string, unknown>
  if (!Array.isArray(days) || !days.every(isDay) || !inOrder(days) || !isCount(streak)) return undefined
  return { days, streak }
}


function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** The heatmap in words, for the ones who do not see it (crit. 5.2): the cards, and the best day — the latest on a tie. */
export function heatSummaryOf(days: Activity['days']): string {
  const total = days.reduce((sum, day) => sum + day.done, 0)
  const span = plural(days.length, 'day')
  const best = days.reduce<Activity['days'][number] | undefined>((top, day) => (top === undefined || day.done >= top.done ? day : top), undefined)
  if (total === 0 || best === undefined) return `No cards in ${span}`
  return `${plural(total, 'card')} in ${span}, best day ${shortDay(best.date)}: ${best.done}`
}
