/**
 * The shapes of the month and, from phase 3, of the series (spec 2026-11-28-calendario). Its own file:
 * `shape.test.ts` does not grow (requirements §0.9b).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCapture, parseMonth, parseReschedule } from './shape.ts'

test('parseMonth: absent is the daemon’s month; YYYY-MM with a real month is taken as it is', () => {
  assert.deepEqual(parseMonth(undefined), { ok: true, value: undefined })
  assert.deepEqual(parseMonth('2026-02'), { ok: true, value: '2026-02' })
  assert.deepEqual(parseMonth('1999-12'), { ok: true, value: '1999-12' })
})

test('parseMonth: anything else is a 400 on `month`, with a reason that quotes nothing', () => {
  for (const bad of ['2026-13', '2026-00', '2026-2', 'abc', '', '2026-02-01', ' 2026-02', 2026, null, ['2026-02']]) {
    const shaped = parseMonth(bad)
    assert.equal(shaped.ok, false, String(bad))
    if (shaped.ok) continue
    assert.equal(shaped.field, 'month')
    assert.equal(shaped.reason, 'a month is YYYY-MM')
  }
})

test('parseReschedule: `{ due }` with a real day; anything else is a 400 that names the field', () => {
  assert.deepEqual(parseReschedule({ due: '2026-10-22' }), { ok: true, value: { due: '2026-10-22' } })
  assert.deepEqual(parseReschedule({ due: '2026-02-30' }), { ok: false, field: 'due', reason: 'a due date is a real day, YYYY-MM-DD' })
  assert.deepEqual(parseReschedule({ due: null }).ok, false)
  assert.deepEqual(parseReschedule({}).ok, false)
  assert.deepEqual(parseReschedule({ due: '2026-10-22', remindAt: 'x' }), { ok: false, field: 'remindAt', reason: 'is not a field of a card' })
  assert.deepEqual(parseReschedule('2026-10-22'), { ok: false, field: 'body', reason: 'the body must be a JSON object' })
})

test('crit. 2.1: a capture may carry the day it was made on; one that is not a real day is a 400 on `due`', () => {
  assert.deepEqual(parseCapture({ text: 'comprar pan', due: '2026-10-22' }), { ok: true, value: { text: 'comprar pan', due: '2026-10-22' } })
  assert.deepEqual(parseCapture({ text: 'comprar pan' }), { ok: true, value: { text: 'comprar pan' } })
  assert.deepEqual(parseCapture({ text: 'comprar pan', due: 'mañana' }), { ok: false, field: 'due', reason: 'a due date is a real day, YYYY-MM-DD' })
})
