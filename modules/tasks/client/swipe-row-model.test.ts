import { test } from 'node:test'
import assert from 'node:assert/strict'
import { swipeOf } from './swipe-row-model.ts'

test('swipeOf: in every open column a swipe right completes and one left snoozes (crit. 2.1, 2.4)', () => {
  for (const status of ['backlog', 'todo', 'in_progress', 'blocked'] as const) {
    assert.deepEqual([...swipeOf(status)].sort(), ['left', 'right'], status)
  }
})

test('swipeOf: in Done, Canceled and Triage the row does not move at all, either way (crit. 2.1, 2.4)', () => {
  assert.equal(swipeOf('done').size, 0)
  assert.equal(swipeOf('canceled').size, 0)
  assert.equal(swipeOf('triage').size, 0)
})
