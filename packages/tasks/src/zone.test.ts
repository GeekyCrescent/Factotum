/**
 * `zone.ts` (spec 2026-11-28-calendario, design D2; tasks R0): Sydney, and New York for summer time the
 * other way round, on both of their changes of offset.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localTime, offsetOf, zonedInstant } from './zone.ts'

test('localTime: the hour and minute of an instant in the zone, 24-hour, two digits', () => {
  assert.equal(localTime('2026-10-14T21:00:00.000Z', 'Australia/Sydney'), '08:00')
  assert.equal(localTime('2026-10-14T21:05:00+00:00', 'America/New_York'), '17:05')
  // Midnight is 00, never 24 (the `h23` cycle).
  assert.equal(localTime('2026-10-14T13:00:00.000Z', 'Australia/Sydney'), '00:00')
})

test('localTime: across a change of summer time the local hour follows the zone', () => {
  // Sydney leaves summer time on 2026-04-05: 22:00Z is 09:00 the day before (+11) and 08:00 after (+10).
  assert.equal(localTime('2026-04-03T22:00:00.000Z', 'Australia/Sydney'), '09:00')
  assert.equal(localTime('2026-04-06T22:00:00.000Z', 'Australia/Sydney'), '08:00')
})

test('zonedInstant: a day and an hour in the zone, as ISO 8601 with its offset (Sydney and New York)', () => {
  assert.equal(zonedInstant('2026-10-15', '08:00', 'Australia/Sydney'), '2026-10-15T08:00:00+11:00')
  assert.equal(zonedInstant('2026-07-15', '08:00', 'Australia/Sydney'), '2026-07-15T08:00:00+10:00')
  assert.equal(zonedInstant('2026-07-15', '23:59', 'America/New_York'), '2026-07-15T23:59:00-04:00')
  assert.equal(zonedInstant('2026-01-15', '00:00', 'America/New_York'), '2026-01-15T00:00:00-05:00')
  assert.equal(zonedInstant('2026-01-15', '09:15', 'UTC'), '2026-01-15T09:15:00+00:00')
})

test('zonedInstant: an hour the clocks skip moves on by the gap (crit. 3.5)', () => {
  // Sydney springs forward on 2026-10-04: 02:00 becomes 03:00.
  assert.equal(zonedInstant('2026-10-04', '02:30', 'Australia/Sydney'), '2026-10-04T03:30:00+11:00')
  // New York springs forward on 2026-03-08: 02:00 becomes 03:00.
  assert.equal(zonedInstant('2026-03-08', '02:00', 'America/New_York'), '2026-03-08T03:00:00-04:00')
})

test('zonedInstant: an hour that happens twice is the first one', () => {
  // Sydney falls back on 2026-04-05: 03:00 becomes 02:00, so 02:30 happens at +11 and again at +10.
  assert.equal(zonedInstant('2026-04-05', '02:30', 'Australia/Sydney'), '2026-04-05T02:30:00+11:00')
  // New York falls back on 2026-11-01: 01:30 happens at −4 and again at −5.
  assert.equal(zonedInstant('2026-11-01', '01:30', 'America/New_York'), '2026-11-01T01:30:00-04:00')
})

test('zonedInstant: a zone Intl does not know is undefined — and again, from the remembered refusal', () => {
  assert.equal(zonedInstant('2026-10-15', '08:00', 'Mars/Olympus'), undefined)
  assert.equal(zonedInstant('2026-10-15', '08:00', 'Mars/Olympus'), undefined)
})

test('zonedInstant and localTime go back and forth, also across a change of summer time', () => {
  for (const [date, time, zone] of [
    ['2026-10-04', '08:00', 'Australia/Sydney'],
    ['2026-04-05', '18:45', 'Australia/Sydney'],
    ['2026-03-08', '07:05', 'America/New_York'],
  ] as const) {
    const at = zonedInstant(date, time, zone)
    assert.ok(at !== undefined)
    assert.equal(localTime(at, zone), time)
    assert.equal(at.slice(0, 10), date)
  }
})

test('zonedInstant: offsets of half and three quarters of an hour, and Lord Howe’s half-hour summer time', () => {
  assert.equal(zonedInstant('2026-12-01', '08:00', 'Asia/Kolkata'), '2026-12-01T08:00:00+05:30')
  assert.equal(zonedInstant('2026-12-01', '08:00', 'Asia/Kathmandu'), '2026-12-01T08:00:00+05:45')
  assert.equal(zonedInstant('2026-12-01', '08:00', 'America/St_Johns'), '2026-12-01T08:00:00-03:30')
  // Lord Howe goes from +10:30 to +11:00 at 02:00 on 2026-10-04: 02:15 is skipped by half an hour.
  assert.equal(zonedInstant('2026-10-04', '02:15', 'Australia/Lord_Howe'), '2026-10-04T02:45:00+11:00')
  // And back at 02:00 on 2026-04-05, to 01:30: 01:45 happens twice, the first at +11:00.
  assert.equal(zonedInstant('2026-04-05', '01:45', 'Australia/Lord_Howe'), '2026-04-05T01:45:00+11:00')
})

test('offsetOf: Intl’s longOffset name in minutes; a name it cannot read is undefined, never 0', () => {
  assert.equal(offsetOf('GMT'), 0)
  assert.equal(offsetOf('GMT+11:00'), 660)
  assert.equal(offsetOf('GMT+05:45'), 345)
  assert.equal(offsetOf('GMT-03:30'), -210)
  // Some ICU builds write the minus sign as U+2212.
  assert.equal(offsetOf('GMT\u221205:00'), -300)
  // A historical offset with seconds, or anything else, is not guessed at.
  assert.equal(offsetOf('GMT-04:56:02'), undefined)
  assert.equal(offsetOf('UTC'), undefined)
})
