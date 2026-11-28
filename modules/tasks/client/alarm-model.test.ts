import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALARM_ON, canMarkAlarm } from './alarm-model.ts'

test('crit. 2: the alarm is offered only with a reminder and on an open card', () => {
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'todo'), true)
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'backlog'), true)
  assert.equal(canMarkAlarm('', 'todo'), false)
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'done'), false)
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'canceled'), false)
})

test('the draft flag is a string, as every field of the draft', () => {
  assert.equal(ALARM_ON, 'on')
})
