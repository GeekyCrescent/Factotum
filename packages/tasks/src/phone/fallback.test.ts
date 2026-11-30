import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NOW, task } from '../test-support.ts'
import { MISSED_AFTER_MS } from '../reminders.ts'
import type { Task } from '../types.ts'
import { alarmKey, seriesKey } from './alarms.ts'
import { alarmStateOf, fallbackOf } from './fallback.ts'
import { ACK_LEAD_MS, decidePair } from './routes-model.ts'
import { EMPTY_PHONE_FILE, type PhoneFile } from './store.ts'

const MIN = 60_000
const DEVICE = '6f1c3e0a-1b2c-4d5e-8f90-123456789abc'
const PERMS = { notifications: true, exactAlarm: true, fullScreen: true }
const iso = (ms: number): string => new Date(NOW.getTime() + ms).toISOString()
const later = (ms: number): Date => new Date(NOW.getTime() + ms)
const alarm = (ms: number, over: Partial<Task> = {}): Task => task({ id: 'a', status: 'todo', cycle: '2026-W42', remindAt: iso(ms), alarm: true, ...over })

const PAIRED: PhoneFile = decidePair(EMPTY_PHONE_FILE, { deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS }, NOW).file

/** Paired, with the card's alarm confirmed at `at` (its own `remindAt` unless said otherwise). */
function confirmed(card: Task, at = card.remindAt as string, over: Partial<PhoneFile> = {}): PhoneFile {
  return { ...PAIRED, acks: { [alarmKey(card.id, card.remindAt as string)]: { at, receivedAt: NOW.toISOString() } }, ...over }
}

// --- alarmStateOf: the seven states, in the order of design D4 (crit. 28) ----------------------

test('crit. 28: no phone paired → no-phone, before the hour and after it', () => {
  assert.equal(alarmStateOf(alarm(10 * MIN), EMPTY_PHONE_FILE, NOW), 'no-phone')
  assert.equal(alarmStateOf(alarm(-MIN), EMPTY_PHONE_FILE, NOW), 'no-phone')
})

test('crit. 20, 28: unconfirmed with margin → pending; at at − 2 min and after → will-push', () => {
  assert.equal(alarmStateOf(alarm(ACK_LEAD_MS + 1), PAIRED, NOW), 'pending')
  assert.equal(alarmStateOf(alarm(ACK_LEAD_MS), PAIRED, NOW), 'will-push')
  assert.equal(alarmStateOf(alarm(-MIN), PAIRED, NOW), 'will-push', 'past the hour, waiting for a device')
})

test('crit. 23: an alarm set under 2 min from its hour says it goes as a push, by the clock alone', () => {
  assert.equal(alarmStateOf(alarm(MIN), PAIRED, NOW), 'will-push')
})

test('crit. 22, 28: confirmed with its at → on-phone, before the hour and while it rings', () => {
  const card = alarm(10 * MIN)
  assert.equal(alarmStateOf(card, confirmed(card), NOW), 'on-phone')
  assert.equal(alarmStateOf(card, confirmed(card), later(11 * MIN)), 'on-phone')
})

test('crit. 20: a confirmation of another at does not count', () => {
  const card = alarm(10 * MIN)
  assert.equal(alarmStateOf(card, confirmed(card, iso(20 * MIN)), NOW), 'pending')
})

test('crit. 28: reminded and dismissed on the phone → dismissed; reminded with no dismissal → pushed', () => {
  const card = alarm(-MIN, { remindedAt: iso(0) })
  const key = alarmKey('a', card.remindAt as string)
  assert.equal(alarmStateOf(card, { ...PAIRED, outcomes: { [key]: 'dismissed' } }, NOW), 'dismissed')
  assert.equal(alarmStateOf(card, PAIRED, NOW), 'pushed')
  assert.equal(alarmStateOf(card, EMPTY_PHONE_FILE, NOW), 'pushed', 'what the board did comes before the phone being gone')
})

test('crit. 28: reminderMissed → not-answered, confirmed or not, paired or not', () => {
  const card = alarm(-(MISSED_AFTER_MS + MIN), { reminderMissed: true })
  assert.equal(alarmStateOf(card, confirmed(card), NOW), 'not-answered')
  assert.equal(alarmStateOf(card, EMPTY_PHONE_FILE, NOW), 'not-answered')
})

// --- fallbackOf: what the tick does with a due alarm (crit. 21, 22) ----------------------------

test('crit. 21: unconfirmed, confirmed late or for another at, or with no phone → push', () => {
  const card = alarm(-MIN)
  assert.equal(fallbackOf(card, PAIRED, NOW), 'push')
  assert.equal(fallbackOf(card, EMPTY_PHONE_FILE, NOW), 'push')
  assert.equal(fallbackOf(card, confirmed(card, iso(10 * MIN)), NOW), 'push')
})

test('crit. 22: confirmed in time → wait, also re-confirmed a minute before the hour, up to 24 h', () => {
  const card = alarm(-MIN)
  assert.equal(fallbackOf(card, confirmed(card), NOW), 'wait')
  assert.equal(fallbackOf(card, confirmed(card), later(MISSED_AFTER_MS - 2 * MIN)), 'wait')
})

test('crit. 22: an ack whose phone was unpaired does not hold the push back', () => {
  const card = alarm(-MIN)
  assert.equal(fallbackOf(card, confirmed(card, card.remindAt as string, { phone: null }), NOW), 'push')
})

test('crit. 22, 36 of tareas-kanban: more than 24 h late → missed, confirmed or not', () => {
  const card = alarm(-(MISSED_AFTER_MS + MIN))
  assert.equal(fallbackOf(card, confirmed(card), NOW), 'missed')
  assert.equal(fallbackOf(card, PAIRED, NOW), 'missed')
  assert.equal(fallbackOf(card, EMPTY_PHONE_FILE, NOW), 'missed')
})

// --- occurrences (spec 2026-11-28-calendario, D10; crit. 3.17, 3.17b, 3.19) ------------------------

/** Tomorrow's occurrence of series s1 as the card born at midnight: its hour, the alarm. */
const born = (over: Partial<Task> = {}): Task => alarm(10 * MIN, { id: 'born', occurrence: { series: 's1', date: '2026-10-15' }, ...over })
const virtualAck = (card: Task, at = card.remindAt as string): PhoneFile => ({
  ...PAIRED,
  acks: { [seriesKey('s1', '2026-10-15', at)]: { at, receivedAt: NOW.toISOString() } },
})

test('crit. 3.17: the virtual confirmation counts for the card born from it: wait, not push; on-phone', () => {
  const card = born()
  assert.equal(fallbackOf({ ...card, remindAt: iso(-MIN) }, virtualAck(card, iso(-MIN)), NOW), 'wait')
  assert.equal(alarmStateOf(card, virtualAck(card), NOW), 'on-phone')
  // Only that confirmation: another series' or another date's does not.
  assert.equal(fallbackOf({ ...card, remindAt: iso(-MIN) }, { ...PAIRED, acks: { [seriesKey('s2', '2026-10-15', iso(-MIN))]: { at: iso(-MIN), receivedAt: NOW.toISOString() } } }, NOW), 'push')
})

test('crit. 3.17: dismissed on the phone under the virtual key is dismissed for the card', () => {
  const card = born({ remindedAt: NOW.toISOString() })
  const outcomes = { [seriesKey('s1', '2026-10-15', card.remindAt as string)]: 'dismissed' as const }
  assert.equal(alarmStateOf(card, { ...PAIRED, outcomes }, NOW), 'dismissed')
})

test('crit. 3.17b: moved, its hour changes and the virtual confirmation of the old hour no longer counts', () => {
  const card = born()
  const moved = { ...card, due: '2026-10-16', remindAt: iso(24 * 60 * MIN + 10 * MIN) }
  const due = { ...moved, remindAt: iso(-MIN) }
  assert.equal(fallbackOf(due, virtualAck(card), NOW), 'push')
  assert.equal(alarmStateOf(moved, virtualAck(card), NOW), 'pending')
})

test('crit. 3.19: a card confirmed before it was made to repeat stays confirmed: its key is the same', () => {
  const card = alarm(-MIN)
  const repeating = { ...card, occurrence: { series: 's1', date: '2026-10-14' } }
  assert.equal(fallbackOf(repeating, confirmed(card), NOW), 'wait')
})
