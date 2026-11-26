import { test } from 'node:test'
import assert from 'node:assert/strict'
import { swipeOf } from './swipe-row-model.ts'

test('swipeOf: a swipe right completes in every open column (crit. 2.1)', () => {
  for (const status of ['backlog', 'todo', 'in_progress', 'blocked'] as const) {
    assert.deepEqual([...swipeOf(status)], ['right'], status)
  }
})

test('swipeOf: in Done and Canceled the row does not move at all (crit. 2.1)', () => {
  assert.equal(swipeOf('done').size, 0)
  assert.equal(swipeOf('canceled').size, 0)
  assert.equal(swipeOf('triage').size, 0)
})
