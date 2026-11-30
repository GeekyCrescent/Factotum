/**
 * `zone.ts` (spec 2026-11-28-calendario, design D2). Phase 1 brings only `localTime`, which the month
 * needs for a reminder's hour; `zonedInstant` comes with `rescheduleTask` (tasks R0).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localTime } from './zone.ts'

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
