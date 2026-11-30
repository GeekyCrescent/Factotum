/**
 * The one answer to «is there a card for this (series, date)?» and «is it virtual?» (spec
 * 2026-11-28-calendario, design D4; crit. 3.11b, 3.11c).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, task } from '../test-support.ts'
import type { Series, Task } from '../types.ts'
import { findOccurrence, isVirtual, occurrenceIndex, virtualDates } from './occurrence-index.ts'

const DAILY: Series = {
  id: 's1',
  template: { title: 'Pills', notes: '', area: null, project: null, priority: 0, labels: [], estimate: null, subtasks: [] },
  repeat: { every: 'day', interval: 1 },
  start: '2026-10-10',
  since: '2026-10-10',
  until: null,
  remindTime: null,
  through: '2026-10-14',
  createdAt: 'x',
  updatedAt: 'x',
}

function occ(id: string, date: string, over: Partial<Task> = {}): Task {
  return task({ id, status: 'todo', cycle: '2026-W42', due: date, occurrence: { series: 's1', date }, ...over })
}

test('crit. 3.11b: the index and findOccurrence see every column, and the history done and canceled, archived marked', () => {
  const live = [
    occ('t', '2026-10-14'),
    occ('b', '2026-10-13', { status: 'blocked' }),
    occ('tri', '2026-10-12', { status: 'triage', cycle: null }),
    occ('d', '2026-10-11', { status: 'done' }),
    task({ id: 'plain', status: 'todo', cycle: '2026-W42', due: '2026-10-14' }),
  ]
  const history = [{ id: '2026-W41', closedAt: 'x', done: [occ('hd', '2026-10-08', { status: 'done' })], canceled: [occ('hc', '2026-10-09', { status: 'canceled' })], carried: [] }]
  const b = board(live, { cycles: history })
  assert.deepEqual([...occurrenceIndex(b)].sort(), ['s1|2026-10-08', 's1|2026-10-09', 's1|2026-10-11', 's1|2026-10-12', 's1|2026-10-13', 's1|2026-10-14'])
  assert.equal(findOccurrence(b, 's1', '2026-10-13')?.card.id, 'b')
  assert.equal(findOccurrence(b, 's1', '2026-10-13')?.archived, false)
  assert.equal(findOccurrence(b, 's1', '2026-10-08')?.card.id, 'hd')
  assert.equal(findOccurrence(b, 's1', '2026-10-09')?.archived, true)
  assert.equal(findOccurrence(b, 's1', '2026-10-15'), undefined)
  assert.equal(findOccurrence(b, 'other', '2026-10-14'), undefined)
})

test('an occurrence MOVED to another day is found by its pattern date, never by its due', () => {
  const b = board([occ('m', '2026-10-15', { due: '2026-10-16' })])
  assert.equal(findOccurrence(b, 's1', '2026-10-15')?.card.id, 'm')
  assert.equal(findOccurrence(b, 's1', '2026-10-16'), undefined)
  assert.equal(occurrenceIndex(b).has('s1|2026-10-16'), false)
})

test('crit. 3.11c: virtual is a pattern date after `through`, up to `until`, not in `ahead`, with no card', () => {
  const s: Series = { ...DAILY, ahead: ['2026-10-18'], until: '2026-10-19' }
  const index = occurrenceIndex(board([occ('c', '2026-10-16')]))
  assert.deepEqual(virtualDates(s, index, '2026-10-12', '2026-10-25'), ['2026-10-15', '2026-10-17', '2026-10-19'])
  assert.equal(isVirtual(s, index, '2026-10-15'), true)
  // Dealt with already: by the daily generation (≤ through), with a card, or made a card ahead (even if deleted since).
  for (const date of ['2026-10-14', '2026-10-12', '2026-10-16', '2026-10-18']) assert.equal(isVirtual(s, index, date), false, date)
  // Past the end, and off the pattern.
  assert.equal(isVirtual(s, index, '2026-10-20'), false)
  assert.equal(isVirtual({ ...DAILY, repeat: { every: 'day', interval: 2 } }, index, '2026-10-15'), false)
})

test('crit. 3.11c: one deleted after its day was generated (≤ through) is not virtual, nor brought back as one', () => {
  // The card of the 14th was removed: the index no longer has it, and the date stays dealt with.
  const index = occurrenceIndex(board([]))
  assert.equal(isVirtual(DAILY, index, '2026-10-14'), false)
  assert.deepEqual(virtualDates(DAILY, index, '2026-10-14', '2026-10-15'), ['2026-10-15'])
})
