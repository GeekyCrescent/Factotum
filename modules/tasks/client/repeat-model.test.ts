import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Repeat } from '../types.ts'
import { describeRepeat, formOf, repeatOf, repeatsLine, type RepeatForm } from './repeat-model.ts'

const TODAY = '2026-12-02' // a Wednesday

test('crit. 4.1: formOf ↔ repeatOf round-trips the five patterns, with hour, alarm and end', () => {
  const cases: readonly { readonly repeat: Repeat; readonly remindTime: string | null; readonly alarm: boolean; readonly until: string | null }[] = [
    { repeat: { every: 'day', interval: 1 }, remindTime: '08:00', alarm: true, until: null },
    { repeat: { every: 'day', interval: 3 }, remindTime: null, alarm: false, until: '2027-01-31' },
    { repeat: { every: 'week', interval: 1, days: [1, 3, 5] }, remindTime: '18:30', alarm: false, until: null },
    { repeat: { every: 'week', interval: 2, days: [1, 4] }, remindTime: null, alarm: false, until: null },
    { repeat: { every: 'month', day: 31 }, remindTime: '09:05', alarm: true, until: '2027-12-31' },
  ]
  for (const series of cases) {
    const back = repeatOf(formOf(series, TODAY))
    assert.deepEqual(back, { ok: true, body: { repeat: series.repeat, remindTime: series.remindTime, alarm: series.alarm, until: series.until } }, JSON.stringify(series.repeat))
  }
})

test('formOf without a series: daily, today’s weekday and day of the month ready for the other patterns', () => {
  const form = formOf(undefined, TODAY)
  assert.equal(form.pattern, 'daily')
  assert.deepEqual(form.days, [3])
  assert.equal(form.day, '2')
  assert.equal(form.time, '')
  assert.equal(form.alarm, false)
  assert.deepEqual(repeatOf(form), { ok: true, body: { repeat: { every: 'day', interval: 1 }, remindTime: null, alarm: false, until: null } })
})

function withForm(over: Partial<RepeatForm>): RepeatForm {
  return { ...formOf(undefined, TODAY), ...over }
}

test('crit. 4.1: what cannot be saved says its field: no day, N out of range, a bad hour, an alarm with no hour', () => {
  const bad: readonly [Partial<RepeatForm>, string][] = [
    [{ pattern: 'weekly', days: [] }, 'days'],
    [{ pattern: 'weeks', days: [], interval: '2' }, 'days'],
    [{ pattern: 'days', interval: '0' }, 'interval'],
    [{ pattern: 'days', interval: '366' }, 'interval'],
    [{ pattern: 'days', interval: 'two' }, 'interval'],
    [{ pattern: 'weeks', interval: '53' }, 'interval'],
    [{ pattern: 'monthly', day: '32' }, 'day'],
    [{ pattern: 'monthly', day: '' }, 'day'],
    [{ time: '8:00' }, 'time'],
    [{ time: '24:00' }, 'time'],
    [{ alarm: true, time: '' }, 'alarm'],
    [{ until: '2026-02-30' }, 'until'],
  ]
  for (const [over, field] of bad) {
    const shaped = repeatOf(withForm(over))
    assert.equal(shaped.ok ? 'ok' : shaped.field, field, JSON.stringify(over))
  }
})

test('the days of a week go sorted and once, whatever order they were tapped in', () => {
  assert.deepEqual(repeatOf(withForm({ pattern: 'weekly', days: [5, 1, 3] })), {
    ok: true,
    body: { repeat: { every: 'week', interval: 1, days: [1, 3, 5] }, remindTime: null, alarm: false, until: null },
  })
})

test('crit. 4.1, 4.6: describeRepeat in words, with and without an hour, and with the alarm', () => {
  assert.equal(describeRepeat({ every: 'day', interval: 1 }, '08:00', false), 'Every day at 8:00')
  assert.equal(describeRepeat({ every: 'day', interval: 1 }, null, false), 'Every day')
  assert.equal(describeRepeat({ every: 'day', interval: 3 }, null, false), 'Every 3 days')
  assert.equal(describeRepeat({ every: 'week', interval: 1, days: [1, 3, 5] }, null, false), 'Mon, Wed, Fri')
  assert.equal(describeRepeat({ every: 'week', interval: 2, days: [1, 4] }, '18:30', false), 'Every 2 weeks on Mon, Thu at 18:30')
  assert.equal(describeRepeat({ every: 'month', day: 31 }, null, false), 'Monthly on day 31')
  assert.equal(describeRepeat({ every: 'day', interval: 1 }, '08:00', true), 'Every day at 8:00, with an alarm')
  assert.equal(describeRepeat({ every: 'week', interval: 1, days: [1, 2, 3, 4, 5, 6, 7] }, '07:05', false), 'Every day of the week at 7:05')
})

test('crit. 4.6: the line of an occurrence’s view says which series it is part of', () => {
  assert.equal(repeatsLine({ repeat: { every: 'day', interval: 1 }, remindTime: '08:00', until: null }), 'Repeats every day at 8:00')
  assert.equal(repeatsLine({ repeat: { every: 'week', interval: 1, days: [1, 3, 5] }, remindTime: null, until: null }), 'Repeats on Mon, Wed, Fri')
  assert.equal(repeatsLine({ repeat: { every: 'month', day: 31 }, remindTime: null, alarm: true, until: '2027-01-31' }), 'Repeats monthly on day 31, until 31 Jan 2027')
})
