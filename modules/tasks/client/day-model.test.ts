import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MIN_WAIT_MS, NEXT_DAY_MARGIN_MS, nextDayStart, todayIn, untilNextDay } from './day-model.ts'

const HOUR = 3_600_000

test('today is the calendar day in the board’s zone', () => {
  assert.equal(todayIn('Australia/Sydney', new Date('2026-10-13T14:00:00Z')), '2026-10-14')
  assert.equal(todayIn('UTC', new Date('2026-10-13T14:00:00Z')), '2026-10-13')
  assert.equal(todayIn('Australia/Sydney', new Date('2026-10-13T14:00:00Z')), '2026-10-14', 'the cached format answers the same')
})

test('a zone this browser does not know, or a time that cannot be read, is no day, and does not throw', () => {
  assert.equal(todayIn('Mars/Olympus_Mons', new Date('2026-10-13T14:00:00Z')), undefined)
  assert.equal(todayIn('UTC', new Date('not a date')), undefined)
})

test('crit. 4.0: the next day of the board starts at its midnight, in its zone', () => {
  // Sydney in November is AEDT, +11: the 28th starts at 13:00 UTC on the 27th.
  assert.equal(nextDayStart('2026-11-27', 'Australia/Sydney'), Date.parse('2026-11-27T13:00:00Z'))
  assert.equal(nextDayStart('2026-11-30', 'UTC'), Date.parse('2026-12-01T00:00:00Z'), 'across a month')
  assert.equal(nextDayStart('2026-12-31', 'UTC'), Date.parse('2027-01-01T00:00:00Z'), 'across a year')
})

test('crit. 4.0: a day whose midnight is skipped by summer time starts at its first hour', () => {
  // Havana jumps from 00:00 to 01:00 on 8 March 2026: the 8th starts at 01:00 CDT, 05:00 UTC.
  assert.equal(nextDayStart('2026-03-07', 'America/Havana'), Date.parse('2026-03-08T05:00:00Z'))
})

test('no next day for a day or a zone that cannot be read', () => {
  assert.equal(nextDayStart('2026-13-40', 'UTC'), undefined)
  assert.equal(nextDayStart('yesterday', 'UTC'), undefined)
  assert.equal(nextDayStart('2026-11-27', 'Mars/Olympus_Mons'), undefined)
})

test('crit. 4.0: the board is read again a little after its next midnight', () => {
  const now = Date.parse('2026-11-27T12:00:00Z') // 23:00 in Sydney
  assert.equal(untilNextDay('2026-11-27', 'Australia/Sydney', now), HOUR + NEXT_DAY_MARGIN_MS)
})

test('a midnight already gone (a browser clock ahead of the daemon) waits a minute, never zero', () => {
  const now = Date.parse('2026-11-27T14:00:00Z') // 01:00 on the 28th in Sydney, the board still on the 27th
  assert.equal(untilNextDay('2026-11-27', 'Australia/Sydney', now), MIN_WAIT_MS)
})

test('no wait for a day or a zone that cannot be read: nothing is scheduled', () => {
  assert.equal(untilNextDay('', 'UTC', 0), undefined)
  assert.equal(untilNextDay('2026-11-27', 'Mars/Olympus_Mons', 0), undefined)
})
