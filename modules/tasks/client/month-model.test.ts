import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CalendarCard, CalendarItem, CalendarView } from '../types.ts'
import {
  cellsOf,
  dayList,
  dayTitle,
  dotsOf,
  shortMonthTitle,
  isRendered,
  monthCardOf,
  monthOf,
  monthTitle,
  openPathOf,
  shiftMonth,
  visibleIn,
  type Cell,
} from './month-model.ts'

function card(id: string, over: Partial<CalendarCard> = {}): CalendarCard {
  return { id, title: `Card ${id}`, status: 'todo', priority: 0, area: null, due: null, remindAt: null, reminded: false, alarm: false, snoozed: false, ...over }
}

function view(items: readonly CalendarItem[] = []): CalendarView {
  return { month: '2026-10', today: '2026-10-14', timeZone: 'Australia/Sydney', start: '2026-09-28', end: '2026-11-08', items }
}

/** What a client of phase 1 gets from a daemon of phase 3 (crit. 1.8b): a kind it does not know. */
const FUTURE = { kind: 'occurrence', date: '2026-10-14', series: { id: 's1', title: 'Pills', repeat: { every: 'day', interval: 1 }, remindTime: null } } as unknown as CalendarItem

test('crit. 1.1: monthOf takes YYYY-MM from the route; a bare or malformed month is undefined', () => {
  assert.equal(monthOf('month'), undefined)
  assert.equal(monthOf('month/2026-02'), '2026-02')
  assert.equal(monthOf('month/2026-02/01a2'), '2026-02')
  for (const bad of ['month/2026-13', 'month/abc', 'month/2026-2', 'month/', 'month/2026-00/x']) assert.equal(monthOf(bad), undefined, bad)
})

test('crit. 1.7: monthCardOf is the card of month/<YYYY-MM>/<id>, decoded; nothing for a month alone or a bad segment', () => {
  assert.equal(monthCardOf('month/2026-02/01a2-b'), '01a2-b')
  assert.equal(monthCardOf('month/2026-02/a%2Fb'), 'a/b')
  assert.equal(monthCardOf('month/2026-02'), undefined)
  assert.equal(monthCardOf('month/2026-02/'), undefined)
  assert.equal(monthCardOf('month/2026-02/%E0%A4%A'), undefined)
  assert.equal(monthCardOf('month/2026-13/x'), undefined)
})

test('crit. 1.1: shiftMonth across December and January', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01')
  assert.equal(shiftMonth('2027-01', -1), '2026-12')
  assert.equal(shiftMonth('2026-10', 1), '2026-11')
  assert.equal(shiftMonth('2026-10', -1), '2026-09')
  // The year keeps four digits, so the next route is still a month (crit. 1.1).
  assert.equal(shiftMonth('1000-01', -1), '0999-12')
  assert.equal(monthOf(`month/${shiftMonth('0100-01', -1)}`), '0099-12')
})

test('monthTitle and dayTitle, in words', () => {
  assert.equal(monthTitle('2026-11'), 'November 2026')
  assert.equal(monthTitle('2027-01'), 'January 2027')
  assert.equal(shortMonthTitle('2026-12'), 'Dec 2026')
  assert.equal(shortMonthTitle('2027-05'), 'May 2027')
  assert.equal(dayTitle('2026-11-30'), 'Monday 30 November')
  assert.equal(dayTitle('2026-10-04'), 'Sunday 4 October')
})

test('crit. 1.2: cellsOf gives 42 days from the view’s Monday, today and the days outside the month marked', () => {
  const cells = cellsOf(view([{ kind: 'card', date: '2026-10-14', card: card('a') }, { kind: 'done', date: '2026-10-14', card: card('b', { status: 'done' }) }]))
  assert.equal(cells.length, 42)
  assert.equal(cells[0]?.date, '2026-09-28')
  assert.equal(cells[41]?.date, '2026-11-08')
  assert.deepEqual(
    cells.filter((cell) => cell.isToday).map((cell) => cell.date),
    ['2026-10-14'],
  )
  assert.equal(cells[0]?.isOutside, true)
  assert.equal(cells[3]?.isOutside, false)
  assert.equal(cells[3]?.day, 1)
  assert.equal(cells[41]?.isOutside, true)
  assert.deepEqual(cells[16]?.items.map((item) => item.card.id), ['a', 'b'])
})

test('crit. 1.8b: a kind the client cannot paint is left out of cellsOf and dayList, without throwing', () => {
  assert.equal(isRendered(FUTURE), false)
  assert.equal(isRendered({ kind: 'done', date: '2026-10-14', card: card('d') }), true)
  const cells = cellsOf(view([FUTURE, { kind: 'card', date: '2026-10-14', card: card('a') }]))
  assert.deepEqual(cells[16]?.items.map((item) => item.kind), ['card'])
  assert.deepEqual(dayList([FUTURE, { kind: 'done', date: '2026-10-14', card: card('d') }]).map((item) => item.kind), ['done'])
})

test('crit. 1.7: dayList puts the ones with an hour first (by hour), then open by priority, then Triage, then done', () => {
  const items: CalendarItem[] = [
    { kind: 'done', date: 'd', card: card('done', { status: 'done' }) },
    { kind: 'card', date: 'd', card: card('triage', { status: 'triage', priority: 1 }) },
    { kind: 'card', date: 'd', card: card('none', { priority: 0 }) },
    { kind: 'card', date: 'd', card: card('low', { priority: 4 }) },
    { kind: 'reminder', date: 'd', time: '18:00', card: card('eve') },
    { kind: 'card', date: 'd', card: card('urgent', { priority: 1, status: 'blocked' }) },
    { kind: 'card', date: 'd', time: '08:00', card: card('dawn', { priority: 4 }) },
    { kind: 'card', date: 'd', card: card('high', { priority: 2, status: 'backlog' }) },
  ]
  assert.deepEqual(
    dayList(items).map((item) => item.card.id),
    ['dawn', 'eve', 'urgent', 'high', 'low', 'none', 'triage', 'done'],
  )
})

function cellWith(n: number): Cell {
  const items = Array.from({ length: n }, (_, i) => ({ kind: 'card', date: 'd', card: card(`c${i}`, { priority: 3 }) }) as const)
  return { date: 'd', day: 1, isToday: false, isOutside: false, items }
}

test('crit. 1.7: visibleIn shows up to the max, in the list’s order, and counts the rest as +N', () => {
  assert.deepEqual(visibleIn(cellWith(3), 4).more, 0)
  assert.equal(visibleIn(cellWith(3), 4).shown.length, 3)
  const six = visibleIn(cellWith(6), 4)
  assert.deepEqual(six.shown.map((item) => item.card.id), ['c0', 'c1', 'c2', 'c3'])
  assert.equal(six.more, 2)
  assert.equal(visibleIn(cellWith(4), 4).more, 0)
})

test('dotsOf: at most one dot of each kind, open before done, for the phone’s cells', () => {
  const cell: Cell = {
    date: 'd',
    day: 1,
    isToday: false,
    isOutside: false,
    items: [
      { kind: 'done', date: 'd', card: card('x', { status: 'done' }) },
      { kind: 'card', date: 'd', card: card('y') },
      { kind: 'reminder', date: 'd', time: '09:00', card: card('z') },
    ],
  }
  assert.deepEqual(dotsOf(cell), ['open', 'done'])
  assert.deepEqual(dotsOf({ ...cell, items: [] }), [])
  assert.deepEqual(dotsOf({ ...cell, items: [{ kind: 'reminder', date: 'd', time: '09:00', card: card('z') }] }), ['open'])
})

test('crit. 1.6, 1.7: openPathOf opens a card in the month, Triage in its view, a done card in the month', () => {
  assert.equal(openPathOf({ kind: 'card', date: 'd', card: card('a/b') }, '2026-10'), 'month/2026-10/a%2Fb')
  assert.equal(openPathOf({ kind: 'card', date: 'd', card: card('t', { status: 'triage' }) }, '2026-10'), 'triage/t')
  assert.equal(openPathOf({ kind: 'reminder', date: 'd', time: '09:00', card: card('t', { status: 'triage' }) }, '2026-10'), 'triage/t')
  assert.equal(openPathOf({ kind: 'reminder', date: 'd', time: '09:00', card: card('r') }, '2026-10'), 'month/2026-10/r')
  assert.equal(openPathOf({ kind: 'done', date: 'd', card: card('d', { status: 'done' }) }, '2026-11'), 'month/2026-11/d')
  assert.equal(openPathOf(FUTURE, '2026-10'), undefined)
})
