import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NotificationMessage } from '@factotum/core'
import { BOARD_FILE, openBoardStore } from './board/store.ts'
import { alarmKey } from './phone/alarms.ts'
import { decidePair } from './phone/routes-model.ts'
import { EMPTY_PHONE_FILE, PHONE_FILE, type PhoneFile } from './phone/store.ts'
import { createReminders, due, MISSED_AFTER_MS } from './reminders.ts'
import { board, captureLog, manualTimers, NOW, task, ZONE } from './test-support.ts'
import type { Task } from './types.ts'

const MIN = 60_000
const DEVICE = '6f1c3e0a-1b2c-4d5e-8f90-123456789abc'
const PERMS = { notifications: true, exactAlarm: true, fullScreen: true }
const iso = (ms: number): string => new Date(NOW.getTime() + ms).toISOString()
const alarm = (id: string, ms: number, over: Partial<Task> = {}): Task =>
  task({ id, status: 'todo', cycle: '2026-W42', remindAt: iso(ms), alarm: true, ...over })

const PAIRED: PhoneFile = decidePair(EMPTY_PHONE_FILE, { deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS }, NOW).file
const confirming = (...cards: readonly Task[]): PhoneFile => ({
  ...PAIRED,
  acks: Object.fromEntries(cards.map((c) => [alarmKey(c.id, c.remindAt as string), { at: c.remindAt as string, receivedAt: iso(-60 * MIN) }])),
})

// --- due(), pure ------------------------------------------------------------------------------

test('D4: without the phone argument an alarm is a reminder like any other (the tests of today hold)', () => {
  assert.deepEqual(due(board([alarm('a', -MIN)]), NOW).send.map((t) => t.id), ['a'])
})

test('crit. 21, 22: an unconfirmed alarm is sent; a confirmed one waits; past 24 h both are missed', () => {
  const sent = alarm('sent', -MIN)
  const held = alarm('held', -MIN)
  const old = alarm('old', -(MISSED_AFTER_MS + MIN))
  const plain = task({ id: 'plain', status: 'todo', remindAt: iso(-MIN) })
  const result = due(board([sent, held, old, plain]), NOW, confirming(held, old))
  assert.deepEqual(result.send.map((t) => t.id), ['sent', 'plain'])
  assert.deepEqual(result.missed.map((t) => t.id), ['old'])
})

// --- the tick ---------------------------------------------------------------------------------

async function rig(t: { after: (fn: () => Promise<void>) => void }, cards: readonly Task[], phone: () => PhoneFile, canReach = true) {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-reminders-alarm-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, BOARD_FILE), JSON.stringify(board(cards)), { mode: 0o600 })
  const log = captureLog()
  const opened = await openBoardStore({ dir, timeZone: ZONE, now: NOW, log })
  if (!opened.ok) throw new Error(opened.reason)
  const sent: NotificationMessage[] = []
  const reminders = createReminders({
    store: opened.store,
    now: () => NOW,
    timers: manualTimers().timers,
    notify: { canReach: () => canReach, send: async (message) => void sent.push(message) },
    log,
    phone,
  })
  return { store: opened.store, reminders, sent, log, dir }
}

test('crit. 21: an unconfirmed alarm goes once as a push, marked before, with «fell back to push»; not again after a restart', async (t) => {
  const r = await rig(t, [alarm('a', -MIN)], () => PAIRED)
  await r.reminders.tick()
  await r.reminders.tick()
  assert.equal(r.sent.length, 1)
  assert.equal(r.sent[0]?.path, '/m/tasks/a')
  assert.equal(r.store.current().tasks[0]?.remindedAt, NOW.toISOString())
  assert.ok(r.log.lines.some((line) => line.includes('alarm of a fell back to push')))
  await r.store.idle()
  const again = await openBoardStore({ dir: r.dir, timeZone: ZONE, now: NOW, log: captureLog() })
  if (!again.ok) throw new Error(again.reason)
  assert.deepEqual(due(again.store.current(), NOW, PAIRED).send, [])
  assert.equal((await readdir(r.dir)).includes(PHONE_FILE), false, 'the tick never writes phone.json')
})

test('crit. 22: a confirmed alarm is not pushed, at its hour nor after, even when the phone synced again in between', async (t) => {
  const card = alarm('a', -MIN)
  let phone = confirming(card)
  const r = await rig(t, [card], () => phone)
  await r.reminders.tick()
  // A Sync after the hour re-confirms it: the file in memory changes, the answer does not.
  phone = { ...phone, phone: phone.phone === null ? null : { ...phone.phone, lastSeenAt: iso(MIN) } }
  await r.reminders.tick()
  assert.deepEqual(r.sent, [])
  assert.equal(r.store.current().tasks[0]?.remindedAt, null)
  assert.equal(r.log.lines.some((line) => line.includes('fell back')), false)
})

test('crit. 22: 24 h unanswered goes to reminderMissed with NO device subscribed; a due reminder still waits', async (t) => {
  const old = alarm('old', -(MISSED_AFTER_MS + MIN))
  const fresh = task({ id: 'fresh', status: 'todo', remindAt: iso(-MIN) })
  const r = await rig(t, [old, fresh], () => confirming(old), false)
  await r.reminders.tick()
  const cards = r.store.current().tasks
  assert.equal(cards.find((c) => c.id === 'old')?.reminderMissed, true)
  assert.equal(cards.find((c) => c.id === 'fresh')?.remindedAt, null, 'no device: it stays due (D11 of tareas-kanban)')
  assert.deepEqual(r.sent, [])
})

test('crit. 24: with no device subscribed, an unconfirmed alarm is not marked: it waits for one, as a reminder does', async (t) => {
  const r = await rig(t, [alarm('a', -MIN)], () => PAIRED, false)
  await r.reminders.tick()
  assert.equal(r.store.current().tasks[0]?.remindedAt, null)
})
