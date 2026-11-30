/**
 * The shapes of the month and, from phase 3, of the series (spec 2026-11-28-calendario). Its own file:
 * `shape.test.ts` does not grow (requirements §0.9b).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMonth } from './shape.ts'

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
