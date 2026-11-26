import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isOpen } from './status-model.ts'

test('isOpen: the four open columns can be completed (crit. 2.1, 2.10)', () => {
  for (const status of ['backlog', 'todo', 'in_progress', 'blocked'] as const) assert.equal(isOpen(status), true, status)
})

test('isOpen: Triage, Done and Canceled cannot (crit. 2.1, 2.10)', () => {
  for (const status of ['triage', 'done', 'canceled'] as const) assert.equal(isOpen(status), false, status)
})
