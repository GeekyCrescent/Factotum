/**
 * `rescheduleTask` (spec 2026-11-28-calendario, design D5; crit. 2.6, 2.8, 2.8b). Its own file:
 * `ops.test.ts` (405) does not grow. Sydney; `NOW` is Wednesday 2026-10-14 there.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, ctx, NOW, task } from '../test-support.ts'
import type { Board, Result, Task } from '../types.ts'
import type { Changed } from './ops.ts'
import { rescheduleTask } from './reschedule.ts'

const LATER = new Date(NOW.getTime() + 60_000)

function moved(result: Result<Changed>): Task {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value.task
}

function refused(result: Result<Changed>): { readonly code: string; readonly field?: string } {
  if (result.ok) throw new Error('expected a refusal')
  return result.error.code === 'invalid' ? { code: 'invalid', field: result.error.field } : { code: result.error.code }
}

function one(card: Task): Board {
  return board([card, task({ id: 'other', status: 'todo', cycle: '2026-W42', due: '2026-10-20' })])
}

test('crit. 2.4: the due changes, the card keeps its column and place, and nothing else moves', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20', order: 'K' })
  const b = one(card)
  const result = rescheduleTask(b, 'c', { due: '2026-10-22' }, ctx(LATER))
  const next = moved(result)
  assert.deepEqual(next, { ...card, due: '2026-10-22', updatedAt: LATER.toISOString() })
  assert.ok(result.ok)
  assert.equal(result.value.board.tasks.find((t) => t.id === 'other'), b.tasks[1])
  assert.deepEqual(
    result.value.board.tasks.map((t) => t.id),
    ['c', 'other'],
  )
})

test('crit. 2.6: a pending reminder moves the same days, at the same local hour', () => {
  const sameDay = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20', remindAt: '2026-10-20T08:00:00+11:00' })
  assert.equal(moved(rescheduleTask(one(sameDay), 'c', { due: '2026-10-22' }, ctx())).remindAt, '2026-10-22T08:00:00+11:00')
  // The evening before, written in UTC: still the evening before the new day.
  const eve = task({ id: 'c', status: 'backlog', due: '2026-10-21', remindAt: '2026-10-20T07:00:00.000Z' })
  assert.equal(moved(rescheduleTask(one(eve), 'c', { due: '2026-10-25' }, ctx())).remindAt, '2026-10-24T18:00:00+11:00')
  // Backwards too.
  assert.equal(moved(rescheduleTask(one(sameDay), 'c', { due: '2026-10-15' }, ctx())).remindAt, '2026-10-15T08:00:00+11:00')
})

test('crit. 2.6: across Sydney’s change of summer time the hour stays 08:00 and the offset follows', () => {
  // Summer time ends on 2027-04-04: 08:00 is +11 before and +10 after.
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2027-04-03', remindAt: '2027-04-03T08:00:00+11:00' })
  assert.equal(moved(rescheduleTask(one(card), 'c', { due: '2027-04-06' }, ctx())).remindAt, '2027-04-06T08:00:00+10:00')
  // And it starts on 2026-10-04: from +10 to +11.
  const spring = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-02', remindAt: '2026-10-02T08:00:00+10:00' })
  assert.equal(moved(rescheduleTask(one(spring), 'c', { due: '2026-10-16' }, ctx())).remindAt, '2026-10-16T08:00:00+11:00')
})

test('crit. 2.6: a reminder already sent, or marked missed, is not touched', () => {
  const sent = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20', remindAt: '2026-10-14T08:00:00+11:00', remindedAt: '2026-10-13T21:00:00.000Z' })
  assert.equal(moved(rescheduleTask(one(sent), 'c', { due: '2026-10-22' }, ctx())).remindAt, sent.remindAt)
  const missed = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20', remindAt: '2026-10-12T08:00:00+11:00', reminderMissed: true })
  assert.equal(moved(rescheduleTask(one(missed), 'c', { due: '2026-10-22' }, ctx())).remindAt, missed.remindAt)
})

test('crit. 2.6: a card with a reminder and no due gets the due, and its reminder stays where it was', () => {
  const card = task({ id: 'c', status: 'backlog', remindAt: '2026-10-18T09:00:00+11:00' })
  const next = moved(rescheduleTask(one(card), 'c', { due: '2026-10-22' }, ctx()))
  assert.equal(next.due, '2026-10-22')
  assert.equal(next.remindAt, card.remindAt)
})

test('D5: a snoozed card keeps its snooze, and an alarm keeps its mark with the reminder moved', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20', snoozedUntil: '2026-10-19', remindAt: '2026-10-20T08:00:00+11:00', alarm: true })
  const next = moved(rescheduleTask(one(card), 'c', { due: '2026-10-23' }, ctx()))
  assert.equal(next.snoozedUntil, '2026-10-19')
  assert.equal(next.alarm, true)
  assert.equal(next.remindAt, '2026-10-23T08:00:00+11:00')
})

test('crit. 2.1, 2.8: Triage is moved; Done and Canceled are a 409; a card not on the board is a 404', () => {
  const triage = task({ id: 'c', status: 'triage', due: '2026-10-20' })
  assert.equal(moved(rescheduleTask(one(triage), 'c', { due: '2026-10-21' }, ctx())).due, '2026-10-21')
  for (const status of ['done', 'canceled'] as const) {
    const card = task({ id: 'c', status, cycle: '2026-W42', due: '2026-10-20' })
    assert.deepEqual(refused(rescheduleTask(one(card), 'c', { due: '2026-10-21' }, ctx())), { code: 'conflict' })
  }
  assert.deepEqual(refused(rescheduleTask(one(triage), 'ghost', { due: '2026-10-21' }, ctx())), { code: 'not-found' })
})

test('crit. 2.8b: a capture still being read is moved, and its new updatedAt is what makes the parse skip it', () => {
  const card = task({ id: 'c', status: 'triage', due: '2026-10-20', source: { kind: 'capture', raw: 'comprar pan mañana', parse: 'pending' } })
  const next = moved(rescheduleTask(one(card), 'c', { due: '2026-10-21' }, ctx(LATER)))
  assert.equal(next.due, '2026-10-21')
  assert.notEqual(next.updatedAt, card.updatedAt)
  assert.deepEqual(next.source, card.source)
})

test('crit. 2.8: within 366 days of today either way; one more is a 400 on `due`', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20' })
  assert.equal(moved(rescheduleTask(one(card), 'c', { due: '2027-10-15' }, ctx())).due, '2027-10-15')
  assert.equal(moved(rescheduleTask(one(card), 'c', { due: '2025-10-13' }, ctx())).due, '2025-10-13')
  assert.deepEqual(refused(rescheduleTask(one(card), 'c', { due: '2027-10-16' }, ctx())), { code: 'invalid', field: 'due' })
  assert.deepEqual(refused(rescheduleTask(one(card), 'c', { due: '2025-10-12' }, ctx())), { code: 'invalid', field: 'due' })
})

test('the same day is no change at all: the same board, so the store writes nothing', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20', remindAt: '2026-10-20T08:00:00+11:00' })
  const b = one(card)
  const result = rescheduleTask(b, 'c', { due: '2026-10-20' }, ctx(LATER))
  assert.ok(result.ok)
  assert.equal(result.value.board, b)
  assert.equal(result.value.task, card)
})

test('the same day is no change even when that day is already beyond 366 days: not a 400', () => {
  const card = task({ id: 'c', status: 'backlog', due: '2028-01-10' })
  const b = one(card)
  const result = rescheduleTask(b, 'c', { due: '2028-01-10' }, ctx())
  assert.ok(result.ok)
  assert.equal(result.value.board, b)
})

test('D5: moved to an earlier day, a pending reminder may land in the past — moved all the same; the tick decides', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-20', remindAt: '2026-10-20T08:00:00+11:00' })
  // Today is the 14th at 10:00: 08:00 on the 14th is already gone, and the reminders' tick sends or misses it.
  assert.equal(moved(rescheduleTask(one(card), 'c', { due: '2026-10-14' }, ctx())).remindAt, '2026-10-14T08:00:00+11:00')
})
