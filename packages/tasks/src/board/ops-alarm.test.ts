/**
 * The alarm mark through the ops of the board (spec 2026-11-28-alarmas, D1; crit. 2, 3).
 * Its own file: `ops.test.ts` is already past the house limit.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseNewTask, parsePatch } from '../shape.ts'
import { board, ctx, task } from '../test-support.ts'
import type { Board, Result, Task } from '../types.ts'
import { closeCycles, createTask, moveTask, patchTask } from './ops.ts'

const AT = '2026-10-14T18:00:00+11:00'
const LATER = '2026-10-14T19:00:00+11:00'

function ok<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

function find(b: Board, id: string): Task {
  const found = b.tasks.find((t) => t.id === id)
  if (found === undefined) throw new Error(`no card ${id}`)
  return found
}

const todo = (over: Partial<Task> = {}): Task => task({ id: 'a', status: 'todo', cycle: '2026-W42', ...over })

test('crit. 2: create takes an alarm with a reminder, and refuses one without', () => {
  const made = ok(createTask(board(), { title: 'pill', status: 'todo', remindAt: AT, alarm: true }, ctx()))
  assert.equal(made.task.alarm, true)
  const refused = createTask(board(), { title: 'pill', status: 'todo', alarm: true }, ctx())
  assert.deepEqual(refused, { ok: false, error: { code: 'invalid', field: 'alarm', reason: 'an alarm needs a reminder' } })
})

test('crit. 3: a card created without an alarm, or with false, does not carry the key', () => {
  for (const alarm of [undefined, false]) {
    const made = ok(createTask(board(), { title: 'x', status: 'todo', remindAt: AT, ...(alarm === undefined ? {} : { alarm }) }, ctx()))
    assert.equal('alarm' in made.task, false)
  }
})

test('crit. 2: patch marks a card with a reminder, and refuses one without', () => {
  const b = board([todo({ remindAt: AT })])
  assert.equal(ok(patchTask(b, 'a', { alarm: true }, ctx())).task.alarm, true)
  const bare = board([todo()])
  const refused = patchTask(bare, 'a', { alarm: true }, ctx())
  assert.equal(refused.ok ? '' : refused.error.code === 'invalid' && refused.error.field, 'alarm')
})

test('crit. 2: alarm with remindAt null in the same patch is refused', () => {
  const b = board([todo({ remindAt: AT })])
  const refused = patchTask(b, 'a', { alarm: true, remindAt: null }, ctx())
  assert.equal(refused.ok ? '' : refused.error.code === 'invalid' && refused.error.field, 'alarm')
})

test('crit. 2, 3: removing the reminder removes the mark; moving it keeps it', () => {
  const b = board([todo({ remindAt: AT, alarm: true })])
  const cleared = ok(patchTask(b, 'a', { remindAt: null }, ctx())).task
  assert.equal('alarm' in cleared, false)
  const moved = ok(patchTask(b, 'a', { remindAt: LATER }, ctx())).task
  assert.equal(moved.alarm, true)
  assert.equal(moved.remindAt, LATER)
})

test('crit. 3: alarm false removes the key, and a patch about something else keeps it', () => {
  const b = board([todo({ remindAt: AT, alarm: true })])
  assert.equal('alarm' in ok(patchTask(b, 'a', { alarm: false }, ctx())).task, false)
  assert.equal(ok(patchTask(b, 'a', { notes: 'with water' }, ctx())).task.alarm, true)
})

test('crit. 3: Done and Canceled remove the mark, also with the reminder already sent', () => {
  for (const status of ['done', 'canceled'] as const) {
    for (const remindedAt of [null, '2026-10-14T07:00:00.000Z']) {
      const b = board([todo({ remindAt: AT, remindedAt, alarm: true })])
      const card = ok(moveTask(b, 'a', { status }, ctx())).task
      assert.equal('alarm' in card, false, `${status}, remindedAt ${String(remindedAt)}`)
    }
  }
})

test('crit. 3: a move between open columns keeps the mark', () => {
  const b = board([todo({ remindAt: AT, alarm: true })])
  assert.equal(ok(moveTask(b, 'a', { status: 'in_progress' }, ctx())).task.alarm, true)
})

test('crit. 3: a close that cancels a card drops its mark', () => {
  const b = board([todo({ remindAt: AT, alarm: true })], { openCycle: '2026-W41' })
  const closed = ok(closeCycles(b, { from: '2026-W41', moves: { a: 'cancel' } }, ctx()))
  const archived = closed.closed[0]?.canceled[0]
  assert.equal(archived !== undefined && 'alarm' in archived, false)
})

test('crit. 2: the shape takes alarm as a boolean, and refuses anything else naming the field', () => {
  assert.deepEqual(parsePatch({ alarm: true }), { ok: true, value: { alarm: true } })
  assert.deepEqual(parsePatch({ alarm: false }), { ok: true, value: { alarm: false } })
  const refused = parsePatch({ alarm: 'yes' })
  assert.equal(refused.ok ? '' : refused.field, 'alarm')
  const created = parseNewTask({ title: 'x', status: 'todo', remindAt: AT, alarm: true })
  assert.equal(created.ok && created.value.alarm, true)
})

test('crit. 3: a card left as it was keeps no key it never had', () => {
  const b = board([todo({ remindAt: AT })])
  const card = find(ok(patchTask(b, 'a', { notes: 'n' }, ctx())).board, 'a')
  assert.equal('alarm' in card, false)
})
