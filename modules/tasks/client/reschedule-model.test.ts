import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canMove, MAX_MOVE_DAYS, moveTargets, pickedDay } from './reschedule-model.ts'

test('crit. 2.4: Tomorrow is the day after the daemon’s today, never the browser’s', () => {
  assert.equal(moveTargets('2026-12-31', '2026-12-20').tomorrow, '2027-01-01')
})

test('crit. 2.4: Next week is the same weekday a week after the card’s day; without a day, a week from today', () => {
  assert.equal(moveTargets('2026-11-30', '2026-12-03').nextWeek, '2026-12-10')
  assert.equal(moveTargets('2026-11-30', null).nextWeek, '2026-12-07')
  // A card overdue by a month still moves a week from its own day: the owner sees that day in the sheet.
  assert.equal(moveTargets('2026-11-30', '2026-10-28').nextWeek, '2026-11-04')
})

test('crit. 2.8: Pick a date is bounded by 366 days either side of today, as the daemon', () => {
  const { min, max } = moveTargets('2026-11-30', null)
  assert.equal(MAX_MOVE_DAYS, 366)
  assert.equal(min, '2025-11-29')
  assert.equal(max, '2027-12-01')
})

test('pickedDay: a day within the bounds and not the card’s own; anything else is nothing to send', () => {
  const targets = moveTargets('2026-11-30', '2026-12-03')
  assert.equal(pickedDay('2026-12-12', targets, '2026-12-03'), '2026-12-12')
  assert.equal(pickedDay('2026-12-03', targets, '2026-12-03'), undefined)
  assert.equal(pickedDay('', targets, '2026-12-03'), undefined)
  assert.equal(pickedDay('2027-12-02', targets, '2026-12-03'), undefined)
  assert.equal(pickedDay('2025-11-28', targets, '2026-12-03'), undefined)
  assert.equal(pickedDay('2026-02-30', targets, null), undefined)
})

test('crit. 2.8: only open cards and Triage can be moved; Done and Canceled keep their day', () => {
  for (const status of ['triage', 'backlog', 'todo', 'in_progress', 'blocked'] as const) assert.equal(canMove(status), true, status)
  for (const status of ['done', 'canceled'] as const) assert.equal(canMove(status), false, status)
})
