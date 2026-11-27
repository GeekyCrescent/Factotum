import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NotificationMessage, Notifier } from '@factotum/core'
import { createTask, type OpContext } from '../board/ops.ts'
import { openBoardStore, type BoardStore } from '../board/store.ts'
import { captureLog, counter, NOW, ZONE, type CapturedLog } from '../test-support.ts'
import { alarmKey } from './alarms.ts'
import { createPhone, viewOf } from './phone.ts'
import { openPhoneStore, PHONE_FILE, type PhoneStore } from './store.ts'
import type { Phone } from './types.ts'

const DEVICE = '6f1c3e0a-1b2c-4d5e-8f90-123456789abc'
const OTHER = '0b9d2c4e-5f6a-4b7c-8d9e-0123456789ab'
const PERMS = { notifications: true, exactAlarm: true, fullScreen: true }
const AT = '2026-10-14T11:00:00+11:00'

interface Rig {
  readonly phone: Phone
  readonly board: BoardStore
  readonly store: PhoneStore
  readonly sent: NotificationMessage[]
  readonly log: CapturedLog
  readonly dir: string
}

async function rig(t: { after: (fn: () => Promise<void>) => void }): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-phone-facade-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const log = captureLog()
  const opened = await openBoardStore({ dir, timeZone: ZONE, now: NOW, log })
  if (!opened.ok) throw new Error(opened.reason)
  const store = await openPhoneStore({ dir, now: NOW, log })
  const sent: NotificationMessage[] = []
  const notify: Notifier = { canReach: () => true, send: async (message) => void sent.push(message) }
  const ids = counter('t')
  const opContext = (): OpContext => ({ now: NOW, timeZone: ZONE, newId: ids })
  const phone = createPhone({ board: opened.store, store, opContext, now: () => NOW, notify, log })
  return { phone, board: opened.store, store, sent, log, dir }
}

async function cardWithAlarm(r: Rig, title = 'take the pill'): Promise<string> {
  const made = await r.board.change((b) => createTask(b, { title, status: 'todo', remindAt: AT, alarm: true }, { now: NOW, timeZone: ZONE, newId: () => 'card1' }))
  if (!made.ok) throw new Error(made.error.reason)
  return made.value.task.id
}

test('crit. 5: a new pair is announced by push with the phone name; the same phone again is not', async (t) => {
  const r = await rig(t)
  assert.deepEqual(await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS }), { ok: true, value: { paired: true } })
  assert.deepEqual(
    r.sent.map((m) => m.body),
    ['A phone was paired for alarms: Pixel 8'],
  )
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS, fcmToken: 'secret-token' })
  assert.equal(r.sent.length, 1)
  await r.phone.pair({ deviceId: OTHER, name: 'Galaxy', permissions: PERMS })
  assert.equal(r.sent.length, 2)
  const disk = JSON.parse(await readFile(join(r.dir, PHONE_FILE), 'utf8')) as { phone: { deviceId: string } }
  assert.equal(disk.phone.deviceId, OTHER)
})

test('crit. 5: a bad pair is a 400 naming the field, and nothing is announced', async (t) => {
  const r = await rig(t)
  const refused = await r.phone.pair({ deviceId: DEVICE, name: '', permissions: PERMS })
  assert.deepEqual(refused.ok ? null : { code: refused.error.code, field: refused.error.code === 'invalid' ? refused.error.field : '' }, { code: 'invalid', field: 'name' })
  assert.equal(r.sent.length, 0)
})

test('D3: the view carries no token, no deviceId; unpair empties it and the confirmations', async (t) => {
  const r = await rig(t)
  assert.equal(r.phone.view(), null)
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS, fcmToken: 'secret-token' })
  const view = r.phone.view()
  assert.deepEqual(view, { name: 'Pixel 8', pairedAt: NOW.toISOString(), lastSeenAt: NOW.toISOString(), permissions: PERMS, fcm: 'off' })
  assert.equal(JSON.stringify(view).includes('secret-token'), false)
  assert.equal(JSON.stringify(view).includes(DEVICE), false)
  assert.deepEqual(await r.phone.unpair(), { ok: true, value: { paired: false } })
  assert.equal(r.phone.view(), null)
  assert.deepEqual(r.store.current().acks, {})
})

test('B5: pair, list, ack, check and dismiss end to end, through the two stores', async (t) => {
  const r = await rig(t)
  const id = await cardWithAlarm(r)
  const key = alarmKey(id, AT)
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS })
  const listed = await r.phone.alarms(DEVICE)
  assert.deepEqual(listed.ok ? listed.value.alarms.map((a) => a.key) : [], [key])
  const acked = await r.phone.ack({ deviceId: DEVICE, scheduled: [{ key, at: AT }], permissions: PERMS })
  assert.deepEqual(acked.ok ? acked.value.accepted : [], [key])
  assert.deepEqual(Object.keys(r.store.current().acks), [key])
  assert.deepEqual(await r.phone.check({ deviceId: DEVICE, key, at: AT }), { ok: true, value: { ring: true } })
  assert.deepEqual(await r.phone.action({ deviceId: DEVICE, key, at: AT, action: 'dismiss' }), { ok: true, value: { ok: true } })
  const card = r.board.current().tasks.find((c) => c.id === id)
  assert.equal(card?.remindedAt, NOW.toISOString())
  assert.equal(card?.status, 'todo')
  assert.equal(r.store.current().outcomes[key], 'dismissed')
  assert.deepEqual(r.store.current().acks, {}, 'answered: its confirmation goes')
  assert.deepEqual(await r.phone.action({ deviceId: DEVICE, key, at: AT, action: 'dismiss' }), { ok: true, value: { ok: true } })
})

test('crit. 8: complete moves the card to Done, and a key that moved is a stale refusal', async (t) => {
  const r = await rig(t)
  const id = await cardWithAlarm(r)
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS })
  const moved = await r.phone.action({ deviceId: DEVICE, key: alarmKey(id, '2026-10-14T12:00:00+11:00'), at: '2026-10-14T12:00:00+11:00', action: 'complete' })
  assert.equal(moved.ok ? '' : moved.error.code, 'stale')
  await r.phone.action({ deviceId: DEVICE, key: alarmKey(id, AT), at: AT, action: 'complete' })
  assert.equal(r.board.current().tasks.find((c) => c.id === id)?.status, 'done')
  assert.equal(r.store.current().outcomes[alarmKey(id, AT)], 'completed')
})

test('crit. 9: another device is not-paired on every phone route, and writes nothing', async (t) => {
  const r = await rig(t)
  const id = await cardWithAlarm(r)
  const key = alarmKey(id, AT)
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS })
  const before = r.store.current()
  const codes = [
    await r.phone.alarms(OTHER),
    await r.phone.alarms(undefined),
    await r.phone.ack({ deviceId: OTHER, scheduled: [{ key, at: AT }], permissions: PERMS }),
    await r.phone.check({ deviceId: OTHER, key, at: AT }),
    await r.phone.action({ deviceId: OTHER, key, at: AT, action: 'complete' }),
  ].map((result) => (result.ok ? 'ok' : result.error.code))
  assert.deepEqual(codes, ['not-paired', 'not-paired', 'not-paired', 'not-paired', 'not-paired'])
  assert.equal(r.store.current(), before)
  assert.equal(r.board.current().tasks.find((c) => c.id === id)?.status, 'todo')
})

test('crit. 34: the log of the phone carries no title and no token', async (t) => {
  const r = await rig(t)
  const id = await cardWithAlarm(r, 'very private title')
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS, fcmToken: 'secret-token' })
  await r.phone.action({ deviceId: DEVICE, key: alarmKey(id, AT), at: AT, action: 'complete' })
  const text = r.log.lines.join('\n')
  assert.equal(text.includes('very private title'), false)
  assert.equal(text.includes('secret-token'), false)
})

// --- the failures and the view (branches) -----------------------------------------------------

/** A phone store whose every write fails, over a real board. */
function brokenStore(inner: PhoneStore): PhoneStore {
  return { current: inner.current, idle: inner.idle, change: async () => ({ ok: false, error: { code: 'module-error', reason: 'phone.json could not be written (EIO)' } }) }
}

test('B5: a phone.json that cannot be written is a module-error, and nothing is announced', async (t) => {
  const r = await rig(t)
  const ids = counter('t')
  const phone = createPhone({ board: r.board, store: brokenStore(r.store), opContext: () => ({ now: NOW, timeZone: ZONE, newId: ids }), now: () => NOW, notify: { canReach: () => true, send: async (m) => void r.sent.push(m) }, log: r.log })
  const paired = await phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS })
  assert.equal(paired.ok ? '' : paired.error.code, 'module-error')
  assert.equal(r.sent.length, 0)
  const unpaired = await phone.unpair()
  assert.equal(unpaired.ok ? '' : unpaired.error.code, 'module-error')
})

test('B5: an action whose outcome cannot be kept is still done, with a warning', async (t) => {
  const r = await rig(t)
  const id = await cardWithAlarm(r)
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS })
  const ids = counter('t')
  const phone = createPhone({ board: r.board, store: brokenStore(r.store), opContext: () => ({ now: NOW, timeZone: ZONE, newId: ids }), now: () => NOW, notify: { canReach: () => false, send: async () => undefined }, log: r.log })
  assert.deepEqual(await phone.action({ deviceId: DEVICE, key: alarmKey(id, AT), at: AT, action: 'complete' }), { ok: true, value: { ok: true } })
  assert.equal(r.board.current().tasks.find((c) => c.id === id)?.status, 'done')
  assert.ok(r.log.lines.some((line) => line.startsWith('warn') && line.includes('could not be kept')))
})

test('B5: a board that cannot be written makes the action a module-error', async (t) => {
  const r = await rig(t)
  const id = await cardWithAlarm(r)
  await r.phone.pair({ deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS })
  const board: BoardStore = { ...r.board, change: async () => ({ ok: false, error: { code: 'module-error', reason: 'the board could not be written (EIO)' } }) }
  const ids = counter('t')
  const phone = createPhone({ board, store: r.store, opContext: () => ({ now: NOW, timeZone: ZONE, newId: ids }), now: () => NOW, notify: { canReach: () => false, send: async () => undefined }, log: r.log })
  const result = await phone.action({ deviceId: DEVICE, key: alarmKey(id, AT), at: AT, action: 'dismiss' })
  assert.equal(result.ok ? '' : result.error.code, 'module-error')
})

test('B5: a bad body on ack, check or action is a 400 naming the field', async (t) => {
  const r = await rig(t)
  for (const result of [await r.phone.ack({ deviceId: DEVICE }), await r.phone.check({}), await r.phone.action({ deviceId: DEVICE, key: 'k', at: AT, action: 'snooze' })]) {
    assert.equal(result.ok ? '' : result.error.code, 'invalid')
  }
})

test('D9: the view says fcm ok, stale or off by the daemon and the token', () => {
  const phone = { deviceId: DEVICE, name: 'P', fcmToken: 'tok', fcmStale: false, permissions: PERMS, pairedAt: 'a', lastSeenAt: 'b' }
  const file = { version: 1 as const, phone, acks: {}, outcomes: {} }
  assert.equal(viewOf(file, true)?.fcm, 'ok')
  assert.equal(viewOf({ ...file, phone: { ...phone, fcmStale: true } }, true)?.fcm, 'stale')
  assert.equal(viewOf({ ...file, phone: { ...phone, fcmToken: null } }, true)?.fcm, 'off')
  assert.equal(viewOf(file, false)?.fcm, 'off')
})

test('D3: unpair with no phone writes nothing and answers paired false', async (t) => {
  const r = await rig(t)
  const before = r.store.current()
  assert.deepEqual(await r.phone.unpair(), { ok: true, value: { paired: false } })
  assert.equal(r.store.current(), before)
})
