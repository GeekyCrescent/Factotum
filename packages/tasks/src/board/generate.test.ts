/**
 * The daily generation (spec 2026-11-28-calendario, design D4; crit. 3.4–3.7, 3.11, 3.11c, 3.12, 3.15):
 * only today's occurrence and the latest overdue one are cards. Sydney.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, counter, ctx, task, ZONE } from '../test-support.ts'
import type { Board, Series, Task } from '../types.ts'
import { generate } from './series-ops.ts'

/** 10:00 in Sydney (+11) on that day. */
function at(date: string): Date {
  return new Date(`${date}T10:00:00+11:00`)
}

const BASE: Series = {
  id: 's1',
  template: { title: 'Pills', notes: 'n', area: 'home', project: null, priority: 2, labels: ['health'], estimate: null, subtasks: ['one', 'two'] },
  repeat: { every: 'day', interval: 1 },
  start: '2026-10-11',
  since: '2026-10-11',
  until: null,
  remindTime: null,
  through: '2026-10-11',
  createdAt: 'x',
  updatedAt: 'x',
}

function occ(id: string, date: string, over: Partial<Task> = {}): Task {
  return task({ id, status: 'todo', cycle: '2026-W42', due: date, occurrence: { series: 's1', date }, ...over })
}

function dates(b: Board): readonly string[] {
  return b.tasks.flatMap((t) => (t.occurrence === undefined ? [] : [t.occurrence.date])).sort()
}

/** One id counter for every day of a test, as a real daemon's ids never repeat. */
const ids = counter('g')

function step(b: Board, date: string): Board {
  return generate(b, { now: at(date), timeZone: ZONE, newId: ids })?.board ?? b
}

test('crit. 3.6: three days without doing a daily leave today and ONE overdue, the latest; the rest are lost', () => {
  let b = board([occ('o11', '2026-10-11')], { series: [BASE] })
  for (const day of ['2026-10-12', '2026-10-13', '2026-10-14']) b = step(b, day)
  assert.deepEqual(dates(b), ['2026-10-13', '2026-10-14'])
  assert.equal(b.series?.[0]?.through, '2026-10-14')
})

test('crit. 3.6: what one pass reports: the ids made and the ids lost', () => {
  const b = board([occ('o11', '2026-10-11'), occ('o12', '2026-10-12')], { series: [{ ...BASE, through: '2026-10-12' }] })
  const g = generate(b, ctx(at('2026-10-13')))
  assert.ok(g !== undefined)
  assert.equal(g.created.length, 1)
  assert.deepEqual(g.lost, ['o11'])
})

test('crit. 3.7: in progress, blocked or snoozed is never lost, and neither is a card that is not an occurrence', () => {
  const kept = [
    occ('doing', '2026-10-08', { status: 'in_progress' }),
    occ('stuck', '2026-10-09', { status: 'blocked' }),
    occ('asleep', '2026-10-10', { snoozedUntil: '2026-10-20' }),
    occ('backlog', '2026-10-11', { status: 'backlog', cycle: null }),
    task({ id: 'plain', status: 'todo', cycle: '2026-W42', due: '2026-10-01' }),
  ]
  const b = step(board(kept, { series: [{ ...BASE, start: '2026-10-08', through: '2026-10-13' }] }), '2026-10-14')
  assert.deepEqual(b.tasks.map((t) => t.id).sort(), ['asleep', 'backlog', 'doing', 'plain', 'stuck', expect14(b)].sort())
})

function expect14(b: Board): string {
  return b.tasks.find((t) => t.occurrence?.date === '2026-10-14')?.id ?? 'missing'
}

test('crit. 3.12: five days down make ONE new card, today’s, and `through` catches up', () => {
  const b = board([occ('o09', '2026-10-09', { status: 'done', completedAt: 'x' })], { series: [{ ...BASE, through: '2026-10-09' }] })
  const g = generate(b, ctx(at('2026-10-14')))
  assert.equal(g?.created.length, 1)
  assert.deepEqual(dates(g!.board), ['2026-10-09', '2026-10-14'])
  assert.equal(g?.board.series?.[0]?.through, '2026-10-14')
})

test('crit. 3.11: one made a card ahead, completed (or canceled) and archived by a close, is not made again on its day', () => {
  for (const status of ['done', 'canceled'] as const) {
    const ahead = occ('a16', '2026-10-16', { status, completedAt: status === 'done' ? 'x' : null })
    const cycle = { id: '2026-W42', closedAt: 'x', done: status === 'done' ? [ahead] : [], canceled: status === 'canceled' ? [ahead] : [], carried: [] }
    const b = board([], { series: [{ ...BASE, through: '2026-10-14', ahead: ['2026-10-16'] }], cycles: [cycle] })
    const after = step(b, '2026-10-16')
    assert.deepEqual(dates(after), [], status)
    assert.equal(after.series?.[0]?.through, '2026-10-16', status)
    assert.equal(after.series !== undefined && 'ahead' in after.series[0]!, false, status)
  }
})

test('crit. 3.11c: one made a card ahead and deleted is not made on its day; `through` passes it and `ahead` lets it go', () => {
  const b = board([], { series: [{ ...BASE, through: '2026-10-14', ahead: ['2026-10-16', '2026-10-20'] }] })
  const after = step(b, '2026-10-16')
  assert.deepEqual(dates(after), [])
  assert.equal(after.series?.[0]?.through, '2026-10-16')
  assert.deepEqual(after.series?.[0]?.ahead, ['2026-10-20'])
})

test('nothing to do is no change at all: undefined', () => {
  assert.equal(generate(board([occ('o14', '2026-10-14')], { series: [{ ...BASE, through: '2026-10-14' }] }), ctx(at('2026-10-14'))), undefined)
  assert.equal(generate(board([]), ctx(at('2026-10-14'))), undefined)
  // A series that has not started, or has ended.
  assert.equal(generate(board([], { series: [{ ...BASE, start: '2026-10-20', since: '2026-10-20', through: '2026-10-20' }] }), ctx(at('2026-10-14'))), undefined)
  assert.equal(generate(board([], { series: [{ ...BASE, until: '2026-10-11' }] }), ctx(at('2026-10-14'))), undefined)
})

test('crit. 3.5, 3.15: the occurrence is the template, in Todo, with its reminder at the local hour and the alarm', () => {
  const b = step(board([], { series: [{ ...BASE, remindTime: '08:00', alarm: true, through: '2026-10-13' }] }), '2026-10-14')
  const card = b.tasks[0]
  assert.ok(card !== undefined)
  assert.equal(card.title, 'Pills')
  assert.equal(card.notes, 'n')
  assert.equal(card.area, 'home')
  assert.equal(card.priority, 2)
  assert.deepEqual(card.labels, ['health'])
  assert.deepEqual(card.subtasks.map((st) => [st.text, st.done]), [['one', false], ['two', false]])
  assert.equal(card.status, 'todo')
  assert.equal(card.cycle, '2026-W42')
  assert.equal(card.due, '2026-10-14')
  assert.equal(card.remindAt, '2026-10-14T08:00:00+11:00')
  assert.equal(card.remindedAt, null)
  assert.equal(card.alarm, true)
  assert.deepEqual(card.source, { kind: 'owner' })
  assert.deepEqual(card.occurrence, { series: 's1', date: '2026-10-14' })
})

test('crit. 3.5: on the day summer time starts, a time the clocks skip moves on by the gap', () => {
  const b = step(board([], { openCycle: '2026-W40', series: [{ ...BASE, start: '2026-10-01', remindTime: '02:30', through: '2026-10-03' }] }), '2026-10-04')
  assert.equal(b.tasks[0]?.remindAt, '2026-10-04T03:30:00+11:00')
})

test('crit. 4.5: with a close pending the occurrence lands in Todo of the open cycle, the old one, like any new card', () => {
  const b = step(board([], { openCycle: '2026-W41', series: [{ ...BASE, through: '2026-10-13' }] }), '2026-10-14')
  assert.equal(b.tasks[0]?.cycle, '2026-W41')
  assert.equal(b.tasks[0]?.status, 'todo')
})
