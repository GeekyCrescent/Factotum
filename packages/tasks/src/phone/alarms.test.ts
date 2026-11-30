import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, NOW, task } from '../test-support.ts'
import type { Task } from '../types.ts'
import { ALARM_HORIZON_MS, alarmKey, alarmsAhead, fingerprint, keyOf, MAX_ALARMS, MAX_ALARM_TITLE_CHARS, resolveAlarm, standsStill } from './alarms.ts'

const MIN = 60_000
const at = (ms: number): string => new Date(NOW.getTime() + ms).toISOString()
const alarm = (id: string, ms: number, over: Partial<Task> = {}): Task =>
  task({ id, status: 'todo', cycle: '2026-W42', remindAt: at(ms), alarm: true, ...over })

test('crit. 30: the key is <taskId>@<remindAt>', () => {
  assert.equal(alarmKey('t1', '2026-10-14T18:00:00+11:00'), 't1@2026-10-14T18:00:00+11:00')
})

test('crit. 30: keyOf gives the key of a card\'s alarm, the same alarmsAhead hands out; none without alarm or reminder', () => {
  const card = alarm('a', 5 * MIN)
  assert.equal(keyOf(card), alarmsAhead(board([card]), NOW)[0]?.key)
  assert.equal(keyOf(task({ id: 'p', status: 'todo', remindAt: at(5 * MIN) })), undefined)
  assert.equal(keyOf(task({ id: 'u', status: 'todo', alarm: true })), undefined)
})

test('crit. 6: only open alarms ahead, inside 14 days, nearest first', () => {
  const b = board([
    alarm('later', 60 * MIN),
    alarm('soon', 5 * MIN),
    alarm('past', -MIN),
    alarm('edge', ALARM_HORIZON_MS),
    alarm('beyond', ALARM_HORIZON_MS + MIN),
    alarm('triage', 5 * MIN, { status: 'triage', cycle: null }),
    alarm('done', 5 * MIN, { status: 'done' }),
    alarm('canceled', 5 * MIN, { status: 'canceled' }),
    alarm('reminded', 5 * MIN, { remindedAt: NOW.toISOString() }),
    task({ id: 'plain', status: 'todo', remindAt: at(5 * MIN) }),
    task({ id: 'unset', status: 'todo', alarm: true }),
    alarm('backlog', 10 * MIN, { status: 'backlog', cycle: null }),
  ])
  assert.deepEqual(
    alarmsAhead(b, NOW).map((a) => a.taskId),
    ['soon', 'backlog', 'later', 'edge'],
  )
})

test('crit. 6: a snoozed card with an alarm is in: an explicit reminder rings while snoozed', () => {
  const b = board([alarm('asleep', 5 * MIN, { snoozedUntil: '2026-10-20' })])
  assert.deepEqual(
    alarmsAhead(b, NOW).map((a) => a.taskId),
    ['asleep'],
  )
})

test('crit. 6: each alarm carries key, taskId, title cut to 120 and at, nothing else of the card', () => {
  const title = 'x'.repeat(200)
  const [only] = alarmsAhead(board([alarm('a', 5 * MIN, { title, notes: 'secret' })]), NOW)
  assert.deepEqual(only, { key: alarmKey('a', at(5 * MIN)), taskId: 'a', title: 'x'.repeat(MAX_ALARM_TITLE_CHARS), at: at(5 * MIN) })
})

test('crit. 6: at most 100, the nearest', () => {
  const many = Array.from({ length: MAX_ALARMS + 5 }, (_, i) => alarm(`c${String(i).padStart(3, '0')}`, (MAX_ALARMS + 5 - i) * MIN))
  const listed = alarmsAhead(board(many), NOW)
  assert.equal(listed.length, MAX_ALARMS)
  assert.equal(listed[0]?.taskId, `c${String(MAX_ALARMS + 4).padStart(3, '0')}`)
})

test('crit. 30: resolveAlarm finds a live card, an archived one, and nothing for a key that does not resolve', () => {
  const live = alarm('live', 5 * MIN)
  const gone = task({ id: 'gone', status: 'done', remindAt: null })
  const b = board([live], { cycles: [{ id: '2026-W41', closedAt: NOW.toISOString(), done: [gone], canceled: [], carried: [] }] })
  assert.deepEqual(resolveAlarm(b, alarmKey('live', at(5 * MIN))), { card: live, at: at(5 * MIN), archived: false })
  assert.deepEqual(resolveAlarm(b, alarmKey('gone', at(5 * MIN))), { card: gone, at: at(5 * MIN), archived: true })
  assert.equal(resolveAlarm(b, alarmKey('nobody', at(0))), undefined)
  assert.equal(resolveAlarm(b, 'no-separator'), undefined)
  assert.equal(resolveAlarm(b, '@2026-10-14T18:00:00Z'), undefined)
  assert.equal(resolveAlarm(b, 'live@'), undefined)
})

test('crit. 8b: standsStill does not look at the clock nor at remindedAt', () => {
  const card = alarm('a', -10 * MIN, { remindedAt: NOW.toISOString() })
  assert.equal(standsStill(board([card]), alarmKey('a', at(-10 * MIN))), true, 'ten minutes late, already pushed')
  assert.equal(standsStill(board([alarm('b', 0)]), alarmKey('b', at(0))), true, 'at its hour')
})

test('crit. 8b: standsStill is false once completed, canceled, removed, unmarked or moved', () => {
  const key = alarmKey('a', at(0))
  assert.equal(standsStill(board([alarm('a', 0, { status: 'done' })]), key), false)
  assert.equal(standsStill(board([alarm('a', 0, { status: 'canceled' })]), key), false)
  assert.equal(standsStill(board([]), key), false)
  assert.equal(standsStill(board([task({ id: 'a', status: 'todo', remindAt: at(0) })]), key), false)
  assert.equal(standsStill(board([alarm('a', 5 * MIN)]), key), false)
  const archived = task({ id: 'a', status: 'done', remindAt: at(0), alarm: true })
  assert.equal(standsStill(board([], { cycles: [{ id: '2026-W41', closedAt: '', done: [archived], canceled: [], carried: [] }] }), key), false)
})

test('crit. 26: the fingerprint moves with a key or a title, and not with a note', () => {
  const base = board([alarm('a', 5 * MIN)])
  const print = fingerprint(alarmsAhead(base, NOW))
  assert.equal(fingerprint(alarmsAhead(board([alarm('a', 5 * MIN, { notes: 'more' })]), NOW)), print)
  assert.notEqual(fingerprint(alarmsAhead(board([alarm('a', 6 * MIN)]), NOW)), print)
  assert.notEqual(fingerprint(alarmsAhead(board([alarm('a', 5 * MIN, { title: 'other' })]), NOW)), print)
  assert.notEqual(fingerprint([]), print)
})
