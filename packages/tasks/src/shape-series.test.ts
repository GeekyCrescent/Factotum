/**
 * The shapes of the month and, from phase 3, of the series (spec 2026-11-28-calendario). Its own file:
 * `shape.test.ts` does not grow (requirements §0.9b).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCapture, parseMaterialize, parseMonth, parseRepeat, parseReschedule, parseSeriesPatch } from './shape.ts'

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

function fieldOf(shaped: { readonly ok: boolean; readonly field?: string }): string | undefined {
  return shaped.ok ? undefined : shaped.field
}

test('crit. 3.13: a repeat takes the five patterns, an optional HH:MM, an alarm and an end', () => {
  assert.deepEqual(parseRepeat({ repeat: { every: 'day', interval: 1 } }), { ok: true, value: { repeat: { every: 'day', interval: 1 } } })
  assert.deepEqual(parseRepeat({ repeat: { every: 'week', interval: 2, days: [4, 1] }, remindTime: '08:00', alarm: true, until: '2027-01-31' }), {
    ok: true,
    value: { repeat: { every: 'week', interval: 2, days: [1, 4] }, remindTime: '08:00', alarm: true, until: '2027-01-31' },
  })
  assert.equal(parseRepeat({ repeat: { every: 'month', day: 31 }, remindTime: null, until: null }).ok, true)
})

test('crit. 3.13: the limits of a repeat, each a 400 that names its field', () => {
  const cases: readonly [unknown, string][] = [
    [{ repeat: { every: 'day', interval: 0 } }, 'repeat.interval'],
    [{ repeat: { every: 'day', interval: 366 } }, 'repeat.interval'],
    [{ repeat: { every: 'week', interval: 53, days: [1] } }, 'repeat.interval'],
    [{ repeat: { every: 'week', interval: 1, days: [] } }, 'repeat.days'],
    [{ repeat: { every: 'week', interval: 1, days: [1, 1] } }, 'repeat.days'],
    [{ repeat: { every: 'week', interval: 1, days: [8] } }, 'repeat.days.0'],
    [{ repeat: { every: 'month', day: 32 } }, 'repeat.day'],
    [{ repeat: { every: 'year' } }, 'repeat.every'],
    [{ repeat: { every: 'day', interval: 1 }, remindTime: '8:00' }, 'remindTime'],
    [{ repeat: { every: 'day', interval: 1 }, remindTime: '24:00' }, 'remindTime'],
    [{ repeat: { every: 'day', interval: 1 }, until: '2027-02-30' }, 'until'],
    [{ repeat: { every: 'day', interval: 1 }, colour: 'red' }, 'colour'],
    [{ repeat: { every: 'day', interval: 1, extra: 1 } }, 'repeat.extra'],
    [{}, 'repeat'],
  ]
  for (const [raw, field] of cases) assert.equal(fieldOf(parseRepeat(raw)), field, JSON.stringify(raw))
})

test('crit. 3.13: a series patch: every field optional, templateFrom an id, an unknown key a 400', () => {
  assert.deepEqual(parseSeriesPatch({}), { ok: true, value: {} })
  assert.deepEqual(parseSeriesPatch({ alarm: false, remindTime: null, templateFrom: 'c1' }), { ok: true, value: { alarm: false, remindTime: null, templateFrom: 'c1' } })
  assert.equal(fieldOf(parseSeriesPatch({ templateFrom: '' })), 'templateFrom')
  assert.equal(fieldOf(parseSeriesPatch({ start: '2026-10-14' })), 'start')
})

test('crit. 3.11: materialize takes one real day', () => {
  assert.deepEqual(parseMaterialize({ date: '2026-10-20' }), { ok: true, value: { date: '2026-10-20' } })
  assert.equal(fieldOf(parseMaterialize({ date: 'soon' })), 'date')
  assert.equal(fieldOf(parseMaterialize({})), 'date')
})
