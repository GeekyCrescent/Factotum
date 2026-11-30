import { test } from 'node:test'
import assert from 'node:assert/strict'
import { task } from '../test-support.ts'
import type { Result, Task } from '../types.ts'
import { applyAlarm, settleAlarm, withoutAlarm } from './alarm-rules.ts'

const AT = '2026-10-14T09:00:00+11:00'

function ok(result: Result<Task>): Task {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

test('crit. 3: withoutAlarm drops the key, and leaves a card without one as it is', () => {
  const marked = task({ id: 'a', remindAt: AT, alarm: true })
  const plain = withoutAlarm(marked)
  assert.equal('alarm' in plain, false)
  const untouched = task({ id: 'b' })
  assert.equal(withoutAlarm(untouched), untouched)
})

test('crit. 2: an alarm is only taken by a card with a reminder', () => {
  assert.equal(ok(applyAlarm(task({ id: 'a', remindAt: AT }), true)).alarm, true)
  const refused = applyAlarm(task({ id: 'b' }), true)
  assert.deepEqual(refused, { ok: false, error: { code: 'invalid', field: 'alarm', reason: 'an alarm needs a reminder' } })
})

test('crit. 2: a finished card takes no alarm', () => {
  for (const status of ['done', 'canceled'] as const) {
    const refused = applyAlarm(task({ id: 'a', status, remindAt: AT }), true)
    assert.equal(refused.ok, false)
    assert.equal(refused.ok ? '' : refused.error.code === 'invalid' && refused.error.field, 'alarm')
  }
})

test('crit. 3: false removes the key, never writes it', () => {
  const card = ok(applyAlarm(task({ id: 'a', remindAt: AT, alarm: true }), false))
  assert.equal('alarm' in card, false)
})

test('crit. 3: undefined keeps the alarm while the reminder stands, and drops it when it goes', () => {
  const kept = ok(applyAlarm(task({ id: 'a', remindAt: AT, alarm: true }), undefined))
  assert.equal(kept.alarm, true)
  const dropped = ok(applyAlarm(task({ id: 'b', remindAt: null, alarm: true }), undefined))
  assert.equal('alarm' in dropped, false)
})

test('crit. 3: settleAlarm drops the key on a finished card or one without a reminder', () => {
  assert.equal('alarm' in settleAlarm(task({ id: 'a', status: 'done', remindAt: AT, alarm: true })), false)
  assert.equal('alarm' in settleAlarm(task({ id: 'b', status: 'canceled', remindAt: AT, alarm: true })), false)
  assert.equal('alarm' in settleAlarm(task({ id: 'c', remindAt: null, alarm: true })), false)
  assert.equal(settleAlarm(task({ id: 'd', status: 'todo', remindAt: AT, alarm: true })).alarm, true)
})
