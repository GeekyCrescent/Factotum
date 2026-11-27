/**
 * `closeCycles` and the snoozed cards (design D6; crit. 4.7). Its own file: `ops.test.ts` does not grow.
 *
 * Nothing in `closeCycles` knows about snoozing, on purpose: a snoozed card is an unfinished card, and
 * it goes on like any other — with its day of return.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, ctx, task } from '../test-support.ts'
import type { Result, Task } from '../types.ts'
import { closeCycles } from './ops.ts'

function ok<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

// NOW of test-support is in 2026-W42; the board was left open in 2026-W39.
const OPEN = '2026-W39'
const RETURN = '2026-10-20'

function cycleBoard(): ReturnType<typeof board> {
  return board(
    [
      task({ id: 'asleep', status: 'todo', cycle: OPEN, order: 'F', snoozedUntil: RETURN }),
      task({ id: 'blocked-asleep', status: 'blocked', cycle: OPEN, order: 'G', snoozedUntil: RETURN }),
      task({ id: 'awake', status: 'todo', cycle: OPEN, order: 'M' }),
      task({ id: 'finished', status: 'done', cycle: OPEN, order: 'T', completedAt: '2026-09-23T00:00:00.000Z' }),
    ],
    { openCycle: OPEN },
  )
}

function find(tasks: readonly Task[], id: string): Task {
  const found = tasks.find((t) => t.id === id)
  if (found === undefined) throw new Error(`no card ${id}`)
  return found
}

test('crit. 4.7: a snoozed unfinished card goes on to the new cycle, with its status and its day of return', () => {
  const { board: after, closed } = ok(closeCycles(cycleBoard(), { from: OPEN }, ctx()))
  for (const [id, status] of [['asleep', 'todo'], ['blocked-asleep', 'blocked']] as const) {
    const card = find(after.tasks, id)
    assert.equal(card.status, status, id)
    assert.equal(card.cycle, '2026-W42', id)
    assert.equal(card.snoozedUntil, RETURN, id)
  }
  assert.deepEqual(closed[0]?.carried, ['asleep', 'blocked-asleep', 'awake'])
})

test('crit. 4.7 and 4.8: the closed cycle archives no snoozed card, and the awake card does not gain the key', () => {
  const { board: after, closed } = ok(closeCycles(cycleBoard(), { from: OPEN }, ctx()))
  const archived = closed.flatMap((cycle) => [...cycle.done, ...cycle.canceled])
  assert.deepEqual(archived.map((t) => t.id), ['finished'])
  assert.equal(archived.some((t) => 'snoozedUntil' in t), false)
  assert.equal('snoozedUntil' in find(after.tasks, 'awake'), false)
})

test('crit. 4.7: a snoozed card the close sends to Backlog loses the key, like any other move; the rest keep it', () => {
  const { board: after } = ok(closeCycles(cycleBoard(), { from: OPEN, moves: { asleep: 'backlog' } }, ctx()))
  const back = find(after.tasks, 'asleep')
  assert.equal(back.status, 'backlog')
  assert.equal('snoozedUntil' in back, false)
  assert.equal(find(after.tasks, 'blocked-asleep').snoozedUntil, RETURN)
})

/** The board of crit. 5.7: three unfinished cards the close cancels, next to one canceled before. */
function cancelBoard(): ReturnType<typeof board> {
  return board(
    [
      task({ id: 'reminded', status: 'todo', cycle: OPEN, order: 'C', remindAt: '2026-10-20T00:00:00.000Z' }),
      task({ id: 'sent', status: 'in_progress', cycle: OPEN, order: 'D', remindAt: '2026-09-25T00:00:00.000Z', remindedAt: '2026-09-25T00:00:01.000Z' }),
      task({ id: 'asleep', status: 'blocked', cycle: OPEN, order: 'E', snoozedUntil: RETURN }),
      task({ id: 'goes-on', status: 'todo', cycle: OPEN, order: 'F' }),
      task({ id: 'old-cancel', status: 'canceled', cycle: OPEN, order: 'G' }),
      task({ id: 'finished', status: 'done', cycle: OPEN, order: 'T', completedAt: '2026-09-23T00:00:00.000Z' }),
    ],
    { openCycle: OPEN },
  )
}

const CANCEL = { reminded: 'cancel', sent: 'cancel', asleep: 'cancel', finished: 'cancel' } as const

test('crit. 5.7: a card the close cancels is archived in the canceled of the FIRST closed cycle, next to the ones canceled before', () => {
  const { closed } = ok(closeCycles(cancelBoard(), { from: OPEN, moves: CANCEL }, ctx()))
  assert.deepEqual(closed[0]?.canceled.map((t) => t.id), ['old-cancel', 'reminded', 'sent', 'asleep'])
  assert.ok(closed.slice(1).every((cycle) => cycle.canceled.length === 0 && cycle.carried.length === 0))
  // An instruction for a card that is no longer unfinished says nothing: the done one stays done.
  assert.deepEqual(closed[0]?.done.map((t) => [t.id, t.status]), [['finished', 'done']])
})

test('crit. 5.7: canceled, without completedAt, without a reminder not sent, without the snooze, in the cycle it was in', () => {
  const { closed } = ok(closeCycles(cancelBoard(), { from: OPEN, moves: CANCEL }, ctx()))
  const canceled = closed[0]?.canceled ?? []
  for (const id of ['reminded', 'sent', 'asleep']) {
    const card = find(canceled, id)
    assert.equal(card.status, 'canceled', id)
    assert.equal(card.completedAt, null, id)
    assert.equal(card.cycle, OPEN, id)
    assert.equal(card.updatedAt, ctx().now.toISOString(), id)
    assert.equal('snoozedUntil' in card, false, id)
  }
  assert.equal(find(canceled, 'reminded').remindAt, null)
  // A reminder already sent is history, not pending: it stays as it was.
  assert.equal(find(canceled, 'sent').remindAt, '2026-09-25T00:00:00.000Z')
})

test('crit. 5.7: a canceled card leaves the board and does not count in carried', () => {
  const { board: after, closed } = ok(closeCycles(cancelBoard(), { from: OPEN, moves: CANCEL }, ctx()))
  assert.deepEqual(after.tasks.map((t) => t.id), ['goes-on'])
  assert.deepEqual(closed[0]?.carried, ['goes-on'])
})

test('crit. 5.7: the close does not change the board it was given', () => {
  const given = cancelBoard()
  const before = JSON.stringify(given)
  ok(closeCycles(given, { from: OPEN, moves: CANCEL }, ctx()))
  assert.equal(JSON.stringify(given), before)
})
