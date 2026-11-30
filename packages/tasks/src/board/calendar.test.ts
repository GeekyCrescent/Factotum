/**
 * `calendarView` (spec 2026-11-28-calendario, design D3): the month as its own read, in one pass.
 * The board's zone is Sydney (`test-support.ts`); `NOW` is Wednesday 2026-10-14 there.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, NOW, task, ZONE } from '../test-support.ts'
import type { Board, CalendarItem, Task } from '../types.ts'
import { calendarView } from './calendar.ts'

function view(b: Board, month = '2026-10', now = NOW) {
  return calendarView(b, month, now, ZONE)
}

function on(items: readonly CalendarItem[], date: string): readonly CalendarItem[] {
  return items.filter((item) => item.date === date)
}

function summary(items: readonly CalendarItem[]): readonly string[] {
  return items.map((item) => `${item.date} ${item.kind} ${item.card.id}${'time' in item && item.time !== undefined ? ` ${item.time}` : ''}`)
}

test('crit. 1.2: six weeks from the Monday on or before the 1st, today by the daemon in the board zone', () => {
  const october = view(board())
  assert.equal(october.month, '2026-10')
  assert.equal(october.start, '2026-09-28')
  assert.equal(october.end, '2026-11-08')
  assert.equal(october.today, '2026-10-14')
  assert.equal(october.timeZone, ZONE)
  assert.deepEqual(october.items, [])
  // 2026-10-13T23:00Z is still the 13th in UTC: the day is the board's, never UTC's.
  assert.notEqual(NOW.toISOString().slice(0, 10), october.today)
})

test('crit. 1.2: a month that starts on a Monday starts the grid on its 1st, and still spans 42 days', () => {
  const june = view(board(), '2026-06')
  assert.equal(june.start, '2026-06-01')
  assert.equal(june.end, '2026-07-12')
  const february = view(board(), '2027-02')
  assert.equal(february.start, '2027-02-01')
  assert.equal(february.end, '2027-03-14')
})

test('crit. 1.3: open cards by due, in the grid only; no due, canceled or out of the grid, not shown', () => {
  const b = board([
    task({ id: 'backlog', status: 'backlog', due: '2026-10-20' }),
    task({ id: 'todo', status: 'todo', cycle: '2026-W42', due: '2026-10-14' }),
    task({ id: 'doing', status: 'in_progress', cycle: '2026-W42', due: '2026-09-28' }),
    task({ id: 'stuck', status: 'blocked', cycle: '2026-W42', due: '2026-11-08' }),
    task({ id: 'nodue', status: 'todo', cycle: '2026-W42' }),
    task({ id: 'gone', status: 'canceled', cycle: '2026-W42', due: '2026-10-15' }),
    task({ id: 'before', status: 'todo', cycle: '2026-W42', due: '2026-09-27' }),
    task({ id: 'after', status: 'todo', cycle: '2026-W42', due: '2026-11-09' }),
  ])
  assert.deepEqual(summary(view(b).items), [
    '2026-09-28 card doing',
    '2026-10-14 card todo',
    '2026-10-20 card backlog',
    '2026-11-08 card stuck',
  ])
})

test('crit. 1.4: a done card shows on the local day of completedAt, from the board and the history, never on its due', () => {
  const doneHere = task({ id: 'here', status: 'done', cycle: '2026-W42', due: '2026-10-01', completedAt: '2026-10-12T03:00:00.000Z' })
  // 13:30Z on the 9th is 00:30 on the 10th in Sydney (AEDT, +11): the board's day, not UTC's.
  const nearMidnight = task({ id: 'late', status: 'done', cycle: '2026-W41', completedAt: '2026-10-09T13:30:00.000Z' })
  const beforeMidnight = task({ id: 'early', status: 'done', cycle: '2026-W41', completedAt: '2026-10-09T12:59:00.000Z' })
  const outside = task({ id: 'old', status: 'done', cycle: '2026-W38', completedAt: '2026-09-20T03:00:00.000Z' })
  const b = board([doneHere], {
    cycles: [{ id: '2026-W41', closedAt: '2026-10-12T00:00:00.000Z', done: [nearMidnight, beforeMidnight, outside], canceled: [], carried: [] }],
  })
  assert.deepEqual(summary(view(b).items), ['2026-10-09 done early', '2026-10-10 done late', '2026-10-12 done here'])
})

test('crit. 1.5: a pending reminder on its due gives the card its hour; on another day, or with no due, a reminder line', () => {
  const b = board([
    // 21:00Z on the 14th is 08:00 on the 15th in Sydney.
    task({ id: 'same', status: 'todo', cycle: '2026-W42', due: '2026-10-15', remindAt: '2026-10-14T21:00:00.000Z' }),
    task({ id: 'eve', status: 'todo', cycle: '2026-W42', due: '2026-10-16', remindAt: '2026-10-15T18:00:00+11:00' }),
    task({ id: 'nodue', status: 'backlog', remindAt: '2026-10-20T09:30:00+11:00', alarm: true }),
    task({ id: 'sent', status: 'todo', cycle: '2026-W42', due: '2026-10-17', remindAt: '2026-10-16T18:00:00+11:00', remindedAt: '2026-10-16T07:00:00.000Z' }),
    task({ id: 'missed', status: 'todo', cycle: '2026-W42', remindAt: '2026-10-16T18:00:00+11:00', reminderMissed: true }),
  ])
  const items = view(b).items
  assert.deepEqual(summary(items), [
    '2026-10-15 card same 08:00',
    '2026-10-15 reminder eve 18:00',
    '2026-10-16 card eve',
    '2026-10-17 card sent',
    '2026-10-20 reminder nodue 09:30',
  ])
  const nodue = on(items, '2026-10-20')[0]
  assert.equal(nodue?.card.alarm, true)
  assert.equal(on(items, '2026-10-17')[0]?.card.reminded, true)
  assert.equal(on(items, '2026-10-15')[0]?.card.alarm, false)
})

test('crit. 1.5: a reminder in Sydney summer time keeps its local hour, and the hour sorts the day', () => {
  const b = board([
    task({ id: 'noon', status: 'todo', cycle: '2026-W42', due: '2026-10-21', remindAt: '2026-10-21T12:00:00+11:00' }),
    task({ id: 'plain', status: 'todo', cycle: '2026-W42', due: '2026-10-21', priority: 1 }),
    task({ id: 'dawn', status: 'todo', cycle: '2026-W42', due: '2026-10-21', remindAt: '2026-10-20T19:15:00.000Z' }),
  ])
  assert.deepEqual(summary(view(b).items), ['2026-10-21 card dawn 06:15', '2026-10-21 card noon 12:00', '2026-10-21 card plain'])
})

test('crit. 1.6: a Triage card with a due shows on its day with status triage; also an alarm from an agent', () => {
  const agent: Task = task({
    id: 'agent',
    status: 'triage',
    due: '2026-10-22',
    remindAt: '2026-10-22T08:00:00+11:00',
    alarm: true,
    source: { kind: 'agent', host: null, sessionId: 's', siteId: 'site' },
  })
  const b = board([task({ id: 'cap', status: 'triage', due: '2026-10-23', source: { kind: 'capture', raw: 'SECRET RAW', parse: 'ok' } }), agent])
  const items = view(b).items
  assert.deepEqual(summary(items), ['2026-10-22 card agent 08:00', '2026-10-23 card cap'])
  assert.equal(items[0]?.card.status, 'triage')
  assert.equal(items[0]?.card.alarm, true)
  assert.equal(items[1]?.card.status, 'triage')
})

test('crit. 1.8: a cell carries only what it paints: no notes, subtasks, sessions, source nor the raw text', () => {
  const full = task({
    id: 'full',
    status: 'todo',
    cycle: '2026-W42',
    due: '2026-10-14',
    notes: 'SECRET NOTES',
    subtasks: [{ id: 's1', text: 'SECRET SUB', done: false }],
    sessions: [{ host: null, sessionId: 'SECRET-SESSION', at: 'x' }],
    source: { kind: 'capture', raw: 'SECRET RAW', parse: 'ok' },
    area: 'home',
    priority: 2,
    snoozedUntil: '2026-10-19',
  })
  const [item] = view(board([full])).items
  assert.deepEqual(item?.card, {
    id: 'full',
    title: 'card full',
    status: 'todo',
    priority: 2,
    area: 'home',
    due: '2026-10-14',
    remindAt: null,
    reminded: false,
    alarm: false,
    snoozed: true,
  })
  assert.ok(!JSON.stringify(view(board([full]))).includes('SECRET'))
})

test('crit. 1.5: a reminder whose day is outside the grid leaves only the card; a done card never shows its reminder', () => {
  const b = board([
    task({ id: 'far', status: 'todo', cycle: '2026-W42', due: '2026-10-20', remindAt: '2026-12-01T09:00:00+11:00' }),
    task({ id: 'gone', status: 'done', cycle: '2026-W42', completedAt: '2026-10-12T03:00:00.000Z', remindAt: '2026-10-21T09:00:00+11:00' }),
    task({ id: 'nope', status: 'canceled', cycle: '2026-W42', remindAt: '2026-10-21T09:00:00+11:00' }),
  ])
  assert.deepEqual(summary(view(b).items), ['2026-10-12 done gone', '2026-10-20 card far'])
})

test('a timestamp that is not one, written near the grid, is skipped without throwing', () => {
  const b = board([
    task({ id: 'odd', status: 'done', cycle: '2026-W42', completedAt: '2026-10-14garbage' }),
    task({ id: 'bad', status: 'todo', cycle: '2026-W42', due: '2026-10-15', remindAt: '2026-10-15Tnope' }),
  ])
  assert.deepEqual(summary(view(b).items), ['2026-10-15 card bad'])
})

test('a snooze that ended by today is not marked snoozed', () => {
  const b = board([task({ id: 'woke', status: 'todo', cycle: '2026-W42', due: '2026-10-15', snoozedUntil: '2026-10-14' })])
  assert.equal(view(b).items[0]?.card.snoozed, false)
})

test('a done card without completedAt is not placed (a hand-edited file), and does not throw', () => {
  const b = board([task({ id: 'odd', status: 'done', cycle: '2026-W42', due: '2026-10-14' })])
  assert.deepEqual(view(b).items, [])
})

/** 2 000 cards on the board and 5 000 in the history, spread over two years around NOW (crit. 1.9; tasks A3). */
function bigBoard(): Board {
  const OPEN = ['backlog', 'todo', 'in_progress', 'blocked', 'triage'] as const
  const day = (n: number): string => new Date(Date.UTC(2025, 9, 14) + n * 86_400_000).toISOString().slice(0, 10)
  const live = Array.from({ length: 2000 }, (_, i) =>
    task({
      id: `b${i}`,
      status: i % 10 === 0 ? 'done' : (OPEN[i % OPEN.length] ?? 'todo'),
      due: i % 3 === 0 ? null : day(i % 730),
      remindAt: i % 4 === 0 ? `${day((i * 7) % 730)}T09:00:00+11:00` : null,
      completedAt: i % 10 === 0 ? `${day(i % 730)}T03:00:00.000Z` : null,
    }),
  )
  const history = Array.from({ length: 50 }, (_, c) => ({
    id: `2025-W${String((c % 52) + 1).padStart(2, '0')}`,
    closedAt: day(c * 7),
    done: Array.from({ length: 100 }, (_, i) => task({ id: `h${c}-${i}`, status: 'done' as const, completedAt: `${day((c * 100 + i) % 730)}T05:00:00.000Z` })),
    canceled: [],
    carried: [],
  }))
  return board(live, { cycles: history })
}

/**
 * CPU time of this process, not the wall clock: `pnpm test` runs every package's suite at once with
 * coverage on, and the wall clock then measures the neighbours (95 ms measured that way, 3 ms alone).
 */
function cpuMs(run: () => void): number {
  const started = process.cpuUsage()
  run()
  const spent = process.cpuUsage(started)
  return (spent.user + spent.system) / 1000
}

test('crit. 1.9: 2 000 cards on the board and 5 000 in the history, the median of 20 runs under 50 ms', () => {
  const big = bigBoard()
  assert.equal(big.tasks.length + big.cycles.reduce((n, c) => n + c.done.length, 0), 7000)
  // Warmed first: the first runs pay for compiling, not for the month.
  for (let i = 0; i < 3; i++) view(big)
  const times = Array.from({ length: 20 }, () => cpuMs(() => view(big))).sort((a, b) => a - b)
  const median = ((times[9] ?? 0) + (times[10] ?? 0)) / 2
  assert.ok(view(big).items.length > 0)
  assert.ok(median < 50, `median ${median.toFixed(2)} ms`)
})
