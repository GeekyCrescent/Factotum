import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, ctx, task } from '../test-support.ts'
import type { Board, Result, Task } from '../types.ts'
import { acceptTask, linkSession, moveTask, patchTask, snoozeTask } from './ops.ts'

// NOW of test-support is Wednesday 2026-10-14 in Sydney.
const TODAY = '2026-10-14'
const TOMORROW = '2026-10-15'
/** Today + 366 days, the last day the daemon takes; and the one after it. */
const LAST = '2027-10-15'
const TOO_FAR = '2027-10-16'
const NOW_ISO = '2026-10-13T23:00:00.000Z'

function ok<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

function errorOf<T>(result: Result<T>): { code: string; field?: string } {
  if (result.ok) throw new Error('expected an error')
  return result.error.code === 'invalid' ? { code: 'invalid', field: result.error.field } : { code: result.error.code }
}

function find(b: Board, id: string): Task {
  const found = b.tasks.find((t) => t.id === id)
  if (found === undefined) throw new Error(`no card ${id}`)
  return found
}

function column(b: Board, status: Task['status']): readonly string[] {
  return b.tasks
    .filter((t) => t.status === status)
    .sort((x, y) => (x.order < y.order ? -1 : x.order > y.order ? 1 : 0))
    .map((t) => t.id)
}

const todo = (id: string, order: string, over: Partial<Task> = {}): Task => task({ id, status: 'todo', cycle: '2026-W42', order, ...over })

// --- snoozeTask (crit. 4.5) -------------------------------------------------------------------

test('crit. 4.5: snoozing a card that is not on the board is not-found', () => {
  assert.deepEqual(errorOf(snoozeTask(board([]), 'ghost', TOMORROW, ctx())), { code: 'not-found' })
})

test('crit. 4.5: a card in Triage, Done or Canceled cannot be snoozed: conflict', () => {
  const cards = [task({ id: 'tri', status: 'triage' }), todo('done', 'a', { status: 'done' }), todo('gone', 'b', { status: 'canceled' })]
  for (const card of cards) {
    assert.deepEqual(errorOf(snoozeTask(board(cards), card.id, TOMORROW, ctx())), { code: 'conflict' }, card.id)
    assert.deepEqual(errorOf(snoozeTask(board(cards), card.id, null, ctx())), { code: 'conflict' }, card.id)
  }
})

test('crit. 4.5: null on an open card without the key is a no-op: the same board, nothing changed', () => {
  const cards = [todo('a', 'V'), todo('b', 'W', { status: 'in_progress' })]
  const b = board(cards)
  for (const card of cards) {
    const changed = ok(snoozeTask(b, card.id, null, ctx()))
    assert.equal(changed.board, b, card.id)
    assert.equal(changed.task, card, card.id)
  }
})

test('crit. 4.5: today, a day already gone and today + 367 are invalid, on the field until', () => {
  const b = board([todo('a', 'V')])
  for (const until of [TODAY, '2026-10-01', TOO_FAR]) {
    assert.deepEqual(errorOf(snoozeTask(b, 'a', until, ctx())), { code: 'invalid', field: 'until' }, until)
  }
})

test('crit. 4.5: tomorrow and today + 366 are taken, the key is written, and so is updatedAt', () => {
  const b = board([todo('a', 'V')])
  for (const until of [TOMORROW, LAST]) {
    const card = ok(snoozeTask(b, 'a', until, ctx())).task
    assert.equal(card.snoozedUntil, until)
    assert.equal(card.updatedAt, NOW_ISO)
  }
})

test('crit. 4.5: a card in the backlog can be snoozed too', () => {
  assert.equal(ok(snoozeTask(board([task({ id: 'b' })]), 'b', TOMORROW, ctx())).task.snoozedUntil, TOMORROW)
})

test('crit. 4.5: null wakes the card: the key is gone, not null and not undefined', () => {
  const b = board([todo('a', 'V', { snoozedUntil: TOMORROW })])
  const card = ok(snoozeTask(b, 'a', null, ctx())).task
  assert.equal('snoozedUntil' in card, false)
  assert.equal(card.updatedAt, NOW_ISO)
})

test('crit. 4.3: a snoozed card goes to the top of its column, so it comes back on top', () => {
  const b = board([todo('first', 'F'), todo('second', 'M'), todo('last', 'T')])
  const next = ok(snoozeTask(b, 'last', TOMORROW, ctx())).board
  assert.deepEqual(column(next, 'todo'), ['last', 'first', 'second'])
})

test('crit. 4.5: snoozing does not change the board it was given', () => {
  const b = board([todo('first', 'F'), todo('last', 'T', { snoozedUntil: '2026-10-20' })])
  const before = structuredClone(b)
  ok(snoozeTask(b, 'last', TOMORROW, ctx()))
  ok(snoozeTask(b, 'last', null, ctx()))
  assert.deepEqual(b, before)
})

// --- what wakes a card (crit. 4.4 and 4.8) ---------------------------------------------------

test('crit. 4.4: a move always drops the key, also a reorder inside the same column', () => {
  const b = board([todo('a', 'F', { snoozedUntil: '2026-10-20' }), todo('b', 'T')])
  const reordered = ok(moveTask(b, 'a', { status: 'todo', after: 'b' }, ctx())).task
  assert.equal('snoozedUntil' in reordered, false)
  const moved = ok(moveTask(b, 'a', { status: 'blocked' }, ctx())).task
  assert.equal('snoozedUntil' in moved, false)
})

test('crit. 4.8: completing or canceling a snoozed card never leaves the key', () => {
  const b = board([todo('a', 'V', { snoozedUntil: '2026-10-20' })])
  for (const status of ['done', 'canceled'] as const) {
    const card = ok(moveTask(b, 'a', { status }, ctx())).task
    assert.equal(card.status, status)
    assert.equal('snoozedUntil' in card, false, status)
  }
})

test('crit. 4.4: linking a session moves the card, and drops the key', () => {
  const b = board([todo('a', 'V', { snoozedUntil: '2026-10-20' })])
  const card = ok(linkSession(b, 'a', { host: null, sessionId: '0190a1b2-c3d4-7e5f-8a6b-1c2d3e4f5a6b' }, ctx())).task
  assert.equal('snoozedUntil' in card, false)
})

test('crit. 4.4: accepting a card never gives it the key', () => {
  const b = board([task({ id: 't', status: 'triage' })])
  assert.equal('snoozedUntil' in ok(acceptTask(b, 't', 'todo', ctx())).task, false)
})

test('crit. 4.4: a patch drops the key only once its day has come', () => {
  const b = board([todo('future', 'F', { snoozedUntil: TOMORROW }), todo('back', 'M', { snoozedUntil: TODAY }), todo('late', 'T', { snoozedUntil: '2026-10-01' })])
  assert.equal(ok(patchTask(b, 'future', { notes: 'still asleep' }, ctx())).task.snoozedUntil, TOMORROW)
  for (const id of ['back', 'late']) {
    assert.equal('snoozedUntil' in ok(patchTask(b, id, { notes: 'seen' }, ctx())).task, false, id)
  }
})

test('crit. 4.4: a patch of a card never snoozed does not write the key', () => {
  assert.equal('snoozedUntil' in ok(patchTask(board([todo('a', 'V')]), 'a', { notes: 'x' }, ctx())).task, false)
})
