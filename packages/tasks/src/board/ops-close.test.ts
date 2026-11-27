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
