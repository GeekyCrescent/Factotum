import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALARM_ON, alarmLineOf, canMarkAlarm, pairHelpOf, phoneChipOf, phoneRowsOf } from './alarm-model.ts'
import type { AlarmState, PhoneView } from '../types.ts'

test('crit. 2: the alarm is offered only with a reminder and on an open card', () => {
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'todo'), true)
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'backlog'), true)
  assert.equal(canMarkAlarm('', 'todo'), false)
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'done'), false)
  assert.equal(canMarkAlarm('2026-10-16T09:00', 'canceled'), false)
})

test('the draft flag is a string, as every field of the draft', () => {
  assert.equal(ALARM_ON, 'on')
})

// --- block G: the seven states, the chip and the paired phone (crit. 28, 29) --------------------


const PHONE: PhoneView = {
  name: 'samsung SM-S926B',
  pairedAt: '2026-11-28T09:19:42.499Z',
  lastSeenAt: '2026-11-30T00:00:00.000Z',
  permissions: { notifications: true, exactAlarm: true, fullScreen: true },
  fcm: 'ok',
}

test('crit. 28: one line per state, with the words of the criterion and its tone', () => {
  const expected: Record<AlarmState, [string, string]> = {
    'on-phone': ['On the phone ✓', 'ok'],
    'pending': ['Not on the phone yet — a push goes at the hour if it is not', 'quiet'],
    'will-push': ['It goes as a push', 'warn'],
    'no-phone': ['No phone paired — it goes as a push', 'warn'],
    'dismissed': ['Dismissed on the phone', 'done'],
    'pushed': ['Sent as a push', 'done'],
    'not-answered': ['Not answered', 'err'],
  }
  for (const [state, [text, tone]] of Object.entries(expected) as [AlarmState, [string, string]][]) {
    assert.deepEqual(alarmLineOf(state), { text, tone }, state)
  }
})

test('crit. 29: the chip is quiet with no phone, ok with all granted, and counts what is to fix', () => {
  assert.deepEqual(phoneChipOf(null), { tone: 'none', toFix: 0 })
  assert.deepEqual(phoneChipOf(PHONE), { tone: 'ok', toFix: 0 })
  assert.deepEqual(phoneChipOf({ ...PHONE, permissions: { ...PHONE.permissions, fullScreen: false } }), { tone: 'warn', toFix: 1 })
  assert.deepEqual(phoneChipOf({ ...PHONE, permissions: { notifications: false, exactAlarm: true, fullScreen: false }, fcm: 'stale' }), { tone: 'warn', toFix: 3 })
  assert.deepEqual(phoneChipOf({ ...PHONE, fcm: 'off' }), { tone: 'ok', toFix: 0 }, 'FCM off is a choice of the config, not something to fix')
})

test('crit. 29: the rows of the paired phone — each permission, then FCM — with what to do when one is off', () => {
  const rows = phoneRowsOf({ ...PHONE, permissions: { notifications: true, exactAlarm: false, fullScreen: false }, fcm: 'stale' })
  assert.deepEqual(rows, [
    { label: 'Notifications', value: 'On', tone: 'ok' },
    { label: 'Exact alarms', value: 'Off — nothing is confirmed, every alarm goes as a push', tone: 'warn' },
    { label: 'Full screen', value: 'Off — it rings as a notice; turn it on in the app', tone: 'warn' },
    { label: 'Sync push (FCM)', value: 'Stale — open the app to refresh it', tone: 'warn' },
  ])
  assert.deepEqual(phoneRowsOf({ ...PHONE, fcm: 'off' })[3], { label: 'Sync push (FCM)', value: 'Off on this board — the app syncs every 15 min', tone: 'quiet' })
})

test('crit. 29: how to pair — the exact address on the board host; the host name and no address on the relay', () => {
  assert.deepEqual(pairHelpOf(undefined, 'https://omarchy.tailbd0167.ts.net'), { kind: 'address', address: 'https://omarchy.tailbd0167.ts.net' })
  assert.deepEqual(pairHelpOf('omarchy', 'https://juans-macbook-pro.tailbd0167.ts.net:8443'), { kind: 'host', host: 'omarchy' })
})
