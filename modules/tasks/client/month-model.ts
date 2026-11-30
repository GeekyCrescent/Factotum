/**
 * The month view (spec 2026-11-28-calendario, design D7), PURE so `node --test` reaches it.
 *
 * THE DAYS COME FROM THE DAEMON: `view.today`, `view.start` and `view.month` are the daemon's, in the
 * board's zone. This file only counts calendar days from them (`plusDays`), never the browser's clock.
 *
 * WHAT IT PAINTS IS A CLOSED LIST (crit. 1.8b): `isRendered` lets through the kinds this client knows,
 * and everything else is left out in silence — no error, no blank cell. That is what let the daemon add
 * the series' `occurrence` and `missed` before this client painted them (phase 3), and what will let it
 * add the next kind. Every function below takes what `isRendered` let through.
 *
 * A SERIES' DAY HAS NO CARD: `occurrence` (ahead, crit. 4.2) and `missed` (behind, crit. 4.3) carry
 * their series instead. `itemKey`, `titleOf` and `cardOf` are how the rest asks without minding which.
 */

import type { CalendarItem, CalendarView } from '../types.ts'
import { plusDays, weekdayOf } from './day-model.ts'
import { safeDecode } from './model.ts'

export type RenderedItem = Extract<CalendarItem, { readonly kind: 'card' | 'done' | 'reminder' | 'occurrence' | 'missed' }>
export type CardItem = Extract<RenderedItem, { readonly card: unknown }>
export type SeriesItem = Extract<RenderedItem, { readonly series: unknown }>
/** A series' future day: what its sheet works on (crit. 4.2). */
export type OccurrenceItem = Extract<SeriesItem, { readonly kind: 'occurrence' }>

/** Every kind this client paints, and only those: a kind added to `RenderedItem` must be added here. */
const RENDERED: Readonly<Record<RenderedItem['kind'], true>> = { card: true, done: true, reminder: true, occurrence: true, missed: true }

/** The grid's size: six weeks, Monday to Sunday (crit. 1.2). */
export const GRID_DAYS = 42
/** Titles a cell shows on a wide screen before «+N» (crit. 1.7). */
export const CELL_TITLES = 4

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/
const MONTH_ROUTE = 'month'

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export interface Cell {
  readonly date: string
  /** The day of the month, 1–31. */
  readonly day: number
  readonly isToday: boolean
  /** Before or after the month: dimmed. */
  readonly isOutside: boolean
  readonly items: readonly RenderedItem[]
}

export type Dot = 'open' | 'occurrence' | 'done'

export function isRendered(item: CalendarItem): item is RenderedItem {
  return Object.hasOwn(RENDERED, item.kind)
}

/** `month/<YYYY-MM>[/<id>]` → the month; `month`, or a month that is not one, → `undefined` (crit. 1.1). */
export function monthOf(rest: string): string | undefined {
  const [head, month] = rest.split('/')
  return head === MONTH_ROUTE && month !== undefined && MONTH_PATTERN.test(month) ? month : undefined
}

/** `month/<YYYY-MM>/<id>` → the card's id, decoded; a malformed segment opens nothing. */
export function monthCardOf(rest: string): string | undefined {
  if (monthOf(rest) === undefined) return undefined
  const segment = rest.split('/').slice(2).join('/')
  return segment === '' ? undefined : safeDecode(segment)
}

export function shiftMonth(month: string, by: -1 | 1): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** «November 2026». */
export function monthTitle(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? ''} ${month.slice(0, 4)}`
}

/** «Dec 2026»: the phone's bar, where the month in full does not fit beside ‹ › and the way back. */
export function shortMonthTitle(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]?.slice(0, 3) ?? ''} ${month.slice(0, 4)}`
}

/** «Monday 30 November». */
export function dayTitle(date: string): string {
  return `${DAY_NAMES[weekdayOf(date)] ?? ''} ${Number(date.slice(8, 10))} ${MONTH_NAMES[Number(date.slice(5, 7)) - 1] ?? ''}`
}

export function cellsOf(view: CalendarView): readonly Cell[] {
  const byDate = new Map<string, RenderedItem[]>()
  for (const item of view.items) {
    if (!isRendered(item)) continue
    const list = byDate.get(item.date)
    if (list === undefined) byDate.set(item.date, [item])
    else list.push(item)
  }
  return Array.from({ length: GRID_DAYS }, (_, i) => {
    const date = plusDays(view.start, i)
    return {
      date,
      day: Number(date.slice(8, 10)),
      isToday: date === view.today,
      isOutside: date.slice(0, 7) !== view.month,
      items: byDate.get(date) ?? [],
    }
  })
}

/** Urgent first and None last, as the board sorts priorities. */
function priorityRank(priority: number): number {
  return priority === 0 ? 5 : priority
}

export function isCardItem(item: RenderedItem): item is CardItem {
  return 'card' in item
}

/** A stable key for a list: the card, or the series and its day. */
export function itemKey(item: RenderedItem): string {
  return isCardItem(item) ? `${item.kind}:${item.card.id}` : `${item.kind}:${item.series.id}:${item.date}`
}

export function titleOf(item: RenderedItem): string {
  return isCardItem(item) ? item.card.title : item.series.title
}

/** 0 with an hour, 1 open (a future occurrence after the cards), 2 Triage, 3 done, 4 missed (crit. 1.7). */
function groupOf(item: RenderedItem): number {
  if ('time' in item && item.time !== undefined) return 0
  if (item.kind === 'missed') return 4
  if (item.kind === 'done') return 3
  if (item.kind === 'occurrence') return 1
  return item.card.status === 'triage' ? 2 : 1
}

/** Urgent first, None after, a future occurrence (no card, no priority) last of the open ones. */
function openRank(item: RenderedItem): number {
  return isCardItem(item) ? priorityRank(item.card.priority) : 6
}

function timeOf(item: RenderedItem): string {
  return 'time' in item && item.time !== undefined ? item.time : ''
}

/** A day's list: with an hour first (by hour), then open by priority, then Triage, then done (crit. 1.7). */
export function dayList(items: readonly CalendarItem[]): readonly RenderedItem[] {
  return items.filter(isRendered).sort((a, b) => {
    const group = groupOf(a) - groupOf(b)
    if (group !== 0) return group
    if (groupOf(a) === 0) return timeOf(a) < timeOf(b) ? -1 : timeOf(a) > timeOf(b) ? 1 : 0
    return groupOf(a) === 1 ? openRank(a) - openRank(b) : 0
  })
}

/** What a wide cell shows: up to `max` titles in the list's order, and how many more («+N»). */
export function visibleIn(cell: Cell, max: number): { readonly shown: readonly RenderedItem[]; readonly more: number } {
  const list = dayList(cell.items)
  return { shown: list.slice(0, max), more: Math.max(0, list.length - max) }
}

/** The phone's cell: one dot per kind present — open, a future occurrence, done; a missed day has none. Shape tells them apart, not only colour. */
export function dotsOf(cell: Cell): readonly Dot[] {
  const dots: Dot[] = []
  if (cell.items.some((item) => item.kind === 'card' || item.kind === 'reminder')) dots.push('open')
  if (cell.items.some((item) => item.kind === 'occurrence')) dots.push('occurrence')
  if (cell.items.some((item) => item.kind === 'done')) dots.push('done')
  return dots
}

/**
 * Where a row opens (crit. 1.6, 1.7): everything in the month's task view, with «‹ Month» — except a
 * Triage card, which opens in Triage's own view with its three decisions (decision 2), and goes back to
 * Triage from there, as every Triage card does.
 */
export function openPathOf(item: CalendarItem, month: string): string | undefined {
  // A series' day has no card to open: a future one has its own sheet, a missed one nothing (crit. 4.2, 4.3).
  if (!isRendered(item) || !isCardItem(item)) return undefined
  const id = encodeURIComponent(item.card.id)
  return item.card.status === 'triage' ? `triage/${id}` : `${MONTH_ROUTE}/${month}/${id}`
}
