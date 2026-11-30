import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ESTIMATES, PRIORITIES } from './model.ts'
import { FIELDS, fieldsAt, PLACES } from './task-fields-model.ts'

/** The fields of `Draft`, as measured in A4 (tasks §M), in its order; `alarm` from spec 2026-11-28-alarmas (D9). */
const A4 = ['title', 'notes', 'area', 'project', 'priority', 'labels', 'estimate', 'due', 'remind', 'alarm']

test('FIELDS has exactly the fields of A4, in their order (crit. 1.11)', () => {
  assert.deepEqual(Object.keys(FIELDS), A4)
})

test('every field is drawn in exactly one place: none of the sheet is lost (crit. 1.11)', () => {
  const drawn = PLACES.flatMap((place) => fieldsAt(place))
  assert.deepEqual([...drawn].sort(), [...A4].sort())
  assert.equal(new Set(drawn).size, drawn.length)
})

test('fieldsAt: the title heads the view, notes follow the subtasks, the rest are rows in the sheet’s order', () => {
  assert.deepEqual(fieldsAt('head'), ['title'])
  assert.deepEqual(fieldsAt('body'), ['notes'])
  assert.deepEqual(fieldsAt('props'), ['priority', 'due', 'remind', 'alarm', 'estimate', 'area', 'labels', 'project'])
})

test('the selects offer what the board stores: every priority, and every estimate with «None» as empty', () => {
  const priority = FIELDS.priority.control
  const estimate = FIELDS.estimate.control
  assert.equal(priority.kind, 'select')
  assert.equal(estimate.kind, 'select')
  if (priority.kind !== 'select' || estimate.kind !== 'select') return
  assert.deepEqual(
    priority.options.map((o) => o.value),
    PRIORITIES.map((p) => String(p.value)),
  )
  assert.deepEqual(
    estimate.options.map((o) => o.value),
    ESTIMATES.map((e) => (e === null ? '' : String(e))),
  )
  assert.deepEqual(
    estimate.options.map((o) => o.label),
    ['None', '1 point', '2 points', '3 points', '5 points', '8 points'],
  )
})
