/**
 * The patterns (spec 2026-11-28-calendario, design D2; crit. 3.1, 3.2, 3.3b). Calendar days only: no
 * zone enters here. 2026-10-12 is a Monday.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Repeat } from './types.ts'
import { datesOf, isPatternDate, latestOnOrBefore, type Pattern } from './series.ts'

function pattern(repeat: Repeat, start: string, until: string | null = null): Pattern {
  return { repeat, start, until }
}

const DAILY: Repeat = { every: 'day', interval: 1 }

test('crit. 3.1: daily, and every N days counted from the start', () => {
  assert.deepEqual(datesOf(pattern(DAILY, '2026-10-14'), '2026-10-12', '2026-10-17'), ['2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17'])
  assert.deepEqual(datesOf(pattern({ every: 'day', interval: 3 }, '2026-10-14'), '2026-10-12', '2026-10-25'), ['2026-10-14', '2026-10-17', '2026-10-20', '2026-10-23'])
  assert.deepEqual(datesOf(pattern({ every: 'day', interval: 365 }, '2026-10-14'), '2026-10-15', '2027-10-14'), ['2027-10-14'])
})

test('crit. 3.1: weekly on chosen days, never before the start', () => {
  const mwf = pattern({ every: 'week', interval: 1, days: [1, 3, 5] }, '2026-10-14')
  assert.deepEqual(datesOf(mwf, '2026-10-12', '2026-10-25'), ['2026-10-14', '2026-10-16', '2026-10-19', '2026-10-21', '2026-10-23'])
  const sunday = pattern({ every: 'week', interval: 1, days: [7] }, '2026-10-12')
  assert.deepEqual(datesOf(sunday, '2026-10-12', '2026-10-31'), ['2026-10-18', '2026-10-25'])
})

test('crit. 3.1: every 2 weeks on Mon and Thu, counted from the ISO week of a Thursday start', () => {
  const s = pattern({ every: 'week', interval: 2, days: [1, 4] }, '2026-10-15')
  assert.deepEqual(datesOf(s, '2026-10-12', '2026-11-15'), ['2026-10-15', '2026-10-26', '2026-10-29', '2026-11-09', '2026-11-12'])
})

test('crit. 3.1: weeks are counted across a year that has 53 ISO weeks', () => {
  // 2026 has 53 ISO weeks: from Mon 2026-12-21, every 2 weeks is 2027-01-04 and 2027-01-18.
  const s = pattern({ every: 'week', interval: 2, days: [1] }, '2026-12-21')
  assert.deepEqual(datesOf(s, '2026-12-21', '2027-01-31'), ['2026-12-21', '2027-01-04', '2027-01-18'])
})

test('crit. 3.1: monthly on day N', () => {
  assert.deepEqual(datesOf(pattern({ every: 'month', day: 15 }, '2026-10-14'), '2026-10-01', '2026-12-31'), ['2026-10-15', '2026-11-15', '2026-12-15'])
})

test('crit. 3.2: monthly on the 31st falls on the last day of a short month, and on the 31st again after', () => {
  const s = pattern({ every: 'month', day: 31 }, '2027-01-31')
  assert.deepEqual(datesOf(s, '2027-01-01', '2027-05-31'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'])
  const leap = pattern({ every: 'month', day: 31 }, '2028-01-31')
  assert.deepEqual(datesOf(leap, '2028-02-01', '2028-02-29'), ['2028-02-29'])
  const thirty = pattern({ every: 'month', day: 30 }, '2027-01-30')
  assert.deepEqual(datesOf(thirty, '2027-02-01', '2027-03-31'), ['2027-02-28', '2027-03-30'])
})

test('crit. 3.3b: a start that is not a pattern day is not one of its dates: the first is the next one', () => {
  const tuesdayStart = pattern({ every: 'week', interval: 1, days: [1, 3, 5] }, '2026-10-13')
  assert.deepEqual(datesOf(tuesdayStart, '2026-10-12', '2026-10-16'), ['2026-10-14', '2026-10-16'])
  assert.equal(isPatternDate(tuesdayStart, '2026-10-13'), false)
  assert.equal(latestOnOrBefore(tuesdayStart, '2026-10-13'), undefined)
  const on12th = pattern({ every: 'month', day: 31 }, '2026-10-12')
  assert.deepEqual(datesOf(on12th, '2026-10-01', '2026-11-30'), ['2026-10-31', '2026-11-30'])
})

test('crit. 3.1: never after the end, and nothing at all for a range before the start', () => {
  const s = pattern(DAILY, '2026-10-14', '2026-10-16')
  assert.deepEqual(datesOf(s, '2026-10-01', '2026-10-31'), ['2026-10-14', '2026-10-15', '2026-10-16'])
  assert.deepEqual(datesOf(s, '2026-09-01', '2026-09-30'), [])
  assert.equal(latestOnOrBefore(s, '2026-12-01'), '2026-10-16')
  assert.equal(isPatternDate(s, '2026-10-17'), false)
  assert.deepEqual(datesOf(s, '2026-10-20', '2026-10-10'), [])
})

test('latestOnOrBefore: the latest pattern day on or before the day, for each pattern', () => {
  assert.equal(latestOnOrBefore(pattern(DAILY, '2026-10-14'), '2026-10-20'), '2026-10-20')
  assert.equal(latestOnOrBefore(pattern({ every: 'day', interval: 3 }, '2026-10-14'), '2026-10-22'), '2026-10-20')
  assert.equal(latestOnOrBefore(pattern({ every: 'week', interval: 1, days: [1, 3, 5] }, '2026-10-12'), '2026-10-18'), '2026-10-16')
  assert.equal(latestOnOrBefore(pattern({ every: 'month', day: 31 }, '2027-01-31'), '2027-03-15'), '2027-02-28')
  assert.equal(latestOnOrBefore(pattern({ every: 'month', day: 15 }, '2026-10-14'), '2026-10-14'), undefined)
  assert.equal(latestOnOrBefore(pattern(DAILY, '2026-10-14'), '2026-10-13'), undefined)
})

test('latestOnOrBefore does not walk from the start: a series of five years costs a handful of steps', () => {
  const probes = (s: Pattern, day: string): { readonly found: string | undefined; readonly steps: number } => {
    let steps = 0
    const found = latestOnOrBefore(s, day, () => void steps++)
    return { found, steps }
  }
  // 1 826 days from Thu 2021-10-14 to Wed 2026-10-14: every 7 days, the last is Thursday the 8th.
  const daily = probes(pattern({ every: 'day', interval: 7 }, '2021-10-14'), '2026-10-14')
  assert.equal(daily.found, '2026-10-08')
  assert.ok(daily.steps <= 1, `daily took ${daily.steps}`)
  // Every 52 weeks on Wednesday from Wed 2021-10-13: the fifth is Wed 2026-10-07 (260 weeks later).
  const weekly = probes(pattern({ every: 'week', interval: 52, days: [3] }, '2021-10-13'), '2026-10-14')
  assert.equal(weekly.found, '2026-10-07')
  assert.ok(weekly.steps <= 7 * 52, `weekly took ${weekly.steps}`)
  const monthly = probes(pattern({ every: 'month', day: 31 }, '2021-10-31'), '2026-10-14')
  assert.equal(monthly.found, '2026-09-30')
  assert.ok(monthly.steps <= 2, `monthly took ${monthly.steps}`)
})
