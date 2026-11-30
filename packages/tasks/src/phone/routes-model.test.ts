import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, ctx, NOW, task } from '../test-support.ts'
import type { Board, Task } from '../types.ts'
import { alarmKey, MAX_ALARMS } from './alarms.ts'
import {
  ACK_LEAD_MS,
  decideAck,
  decideAction,
  decideAlarms,
  decideCheck,
  decidePair,
  parseAck,
  parseAction,
  parseCheck,
  parsePair,
  requirePaired,
  type AckInput,
} from './routes-model.ts'
import { EMPTY_PHONE_FILE, type PhoneFile } from './store.ts'

const MIN = 60_000
const DEVICE = '6f1c3e0a-1b2c-4d5e-8f90-123456789abc'
const OTHER = '0b9d2c4e-5f6a-4b7c-8d9e-0123456789ab'
const PERMS = { notifications: true, exactAlarm: true, fullScreen: true }
const iso = (ms: number): string => new Date(NOW.getTime() + ms).toISOString()
const alarm = (id: string, ms: number, over: Partial<Task> = {}): Task =>
  task({ id, status: 'todo', cycle: '2026-W42', remindAt: iso(ms), alarm: true, ...over })

function pairedFile(over: Partial<PhoneFile> = {}): PhoneFile {
  const paired = decidePair(EMPTY_PHONE_FILE, { deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS }, NOW)
  return { ...paired.file, ...over }
}

function value<T>(decided: { ok: true; value: T } | { ok: false; refusal: { code: string } }): T {
  if (!decided.ok) throw new Error(`expected ok, got ${decided.refusal.code}`)
  return decided.value
}

const refusalOf = (decided: { ok: boolean; refusal?: { code: string } }): string => (decided.ok ? 'ok' : (decided.refusal?.code ?? '?'))

const ackOf = (b: Board, file: PhoneFile, keys: readonly [string, number][], now = NOW) => {
  const input: AckInput = { deviceId: DEVICE, scheduled: keys.map(([id, ms]) => ({ key: alarmKey(id, iso(ms)), at: iso(ms) })), permissions: PERMS }
  return value(decideAck(b, file, input, now))
}

// --- pair (crit. 5) ---------------------------------------------------------------------------

test('crit. 5: a new phone is paired and announced; the same one again updates without announcing', () => {
  const first = decidePair(EMPTY_PHONE_FILE, { deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS }, NOW)
  assert.equal(first.announce, true)
  assert.equal(first.file.phone?.deviceId, DEVICE)
  assert.equal(first.file.phone?.fcmToken, null)
  const later = new Date(NOW.getTime() + 5 * MIN)
  const stale = { ...first.file, phone: first.file.phone === null ? null : { ...first.file.phone, fcmStale: true } }
  const again = decidePair(stale, { deviceId: DEVICE, name: 'Pixel 8', fcmToken: 'tok', permissions: { ...PERMS, fullScreen: false } }, later)
  assert.equal(again.announce, false)
  assert.equal(again.file.phone?.pairedAt, NOW.toISOString(), 'paired when it was first')
  assert.equal(again.file.phone?.fcmToken, 'tok')
  assert.equal(again.file.phone?.fcmStale, false, 'a pair clears stale')
  assert.equal(again.file.phone?.permissions.fullScreen, false)
})

test('crit. 5: another phone replaces the first, announced, and its confirmations go', () => {
  const file = pairedFile({ acks: { k: { at: iso(0), receivedAt: iso(0) } } })
  const other = decidePair(file, { deviceId: OTHER, name: 'Galaxy', permissions: PERMS }, NOW)
  assert.equal(other.announce, true)
  assert.equal(other.file.phone?.deviceId, OTHER)
  assert.deepEqual(other.file.acks, {})
})

// --- alarms (crit. 6, 9) ----------------------------------------------------------------------

test('crit. 6: the list carries the daemon now and the alarms ahead, and the phone was seen', () => {
  const later = new Date(NOW.getTime() + MIN)
  const decided = value(decideAlarms(board([alarm('a', 5 * MIN)]), pairedFile(), DEVICE, later))
  assert.equal(decided.body.now, later.toISOString())
  assert.deepEqual(
    decided.body.alarms.map((a) => a.taskId),
    ['a'],
  )
  assert.equal(decided.file.phone?.lastSeenAt, later.toISOString())
})

// --- ack (crit. 7, 7b, 20) --------------------------------------------------------------------

test('crit. 7, 20: accepted with margin, late without, unknown when it does not stand or its at differs', () => {
  const b = board([alarm('far', 10 * MIN), alarm('near', ACK_LEAD_MS - 1), alarm('edge', ACK_LEAD_MS), task({ id: 'plain', status: 'todo', remindAt: iso(10 * MIN) })])
  const input: AckInput = {
    deviceId: DEVICE,
    scheduled: [
      { key: alarmKey('far', iso(10 * MIN)), at: iso(10 * MIN) },
      { key: alarmKey('near', iso(ACK_LEAD_MS - 1)), at: iso(ACK_LEAD_MS - 1) },
      { key: alarmKey('edge', iso(ACK_LEAD_MS)), at: iso(ACK_LEAD_MS) },
      { key: alarmKey('plain', iso(10 * MIN)), at: iso(10 * MIN) },
      { key: alarmKey('far', iso(10 * MIN)), at: iso(11 * MIN) },
      { key: alarmKey('nobody', iso(10 * MIN)), at: iso(10 * MIN) },
    ],
    permissions: PERMS,
  }
  const decided = value(decideAck(b, pairedFile(), input, NOW))
  assert.deepEqual(decided.body, {
    accepted: [alarmKey('far', iso(10 * MIN))],
    late: [alarmKey('near', iso(ACK_LEAD_MS - 1)), alarmKey('edge', iso(ACK_LEAD_MS))],
    unknown: [alarmKey('plain', iso(10 * MIN)), alarmKey('far', iso(10 * MIN)), alarmKey('nobody', iso(10 * MIN))],
  })
  assert.deepEqual(decided.file.acks, { [alarmKey('far', iso(10 * MIN))]: { at: iso(10 * MIN), receivedAt: NOW.toISOString() } })
})

test('crit. 7b: a second ack one minute before the hour of a confirmed key is accepted, its receivedAt untouched', () => {
  const b = board([alarm('a', 10 * MIN)])
  const first = ackOf(b, pairedFile(), [['a', 10 * MIN]])
  const oneBefore = new Date(NOW.getTime() + 9 * MIN)
  const second = ackOf(b, first.file, [['a', 10 * MIN]], oneBefore)
  assert.deepEqual(second.body, { accepted: [alarmKey('a', iso(10 * MIN))], late: [], unknown: [] })
  assert.equal(second.file.acks[alarmKey('a', iso(10 * MIN))]?.receivedAt, NOW.toISOString())
  assert.equal(second.file.phone?.lastSeenAt, oneBefore.toISOString())
})

test('crit. 7b: re-confirming after the hour, before the card is answered, still accepts', () => {
  const b = board([alarm('a', 10 * MIN)])
  const first = ackOf(b, pairedFile(), [['a', 10 * MIN]])
  const after = ackOf(b, first.file, [['a', 10 * MIN]], new Date(NOW.getTime() + 11 * MIN))
  assert.deepEqual(after.body.accepted, [alarmKey('a', iso(10 * MIN))])
})

test('crit. 24: with no device to push to, an ack never answers late; the key without margin is kept as confirmed', () => {
  const b = board([alarm('near', ACK_LEAD_MS - 1), alarm('far', 10 * MIN)])
  const input: AckInput = {
    deviceId: DEVICE,
    scheduled: [
      { key: alarmKey('near', iso(ACK_LEAD_MS - 1)), at: iso(ACK_LEAD_MS - 1) },
      { key: alarmKey('far', iso(10 * MIN)), at: iso(10 * MIN) },
    ],
    permissions: PERMS,
  }
  const decided = value(decideAck(b, pairedFile(), input, NOW, false))
  assert.deepEqual(decided.body, { accepted: [alarmKey('near', iso(ACK_LEAD_MS - 1)), alarmKey('far', iso(10 * MIN))], late: [], unknown: [] })
  assert.equal(decided.file.acks[alarmKey('near', iso(ACK_LEAD_MS - 1))]?.at, iso(ACK_LEAD_MS - 1))
})

test('crit. 7: an ack stores the permissions it carries', () => {
  const decided = value(decideAck(board(), pairedFile(), { deviceId: DEVICE, scheduled: [], permissions: { ...PERMS, exactAlarm: false } }, NOW))
  assert.equal(decided.file.phone?.permissions.exactAlarm, false)
})

// --- check (crit. 8b) -------------------------------------------------------------------------

test('crit. 8b: check rings for a standing alarm at its hour, ten minutes late and after a push; not once it moved', () => {
  const pushed = board([alarm('a', -10 * MIN, { remindedAt: iso(-10 * MIN) })])
  const at = iso(-10 * MIN)
  assert.equal(value(decideCheck(pushed, pairedFile(), { deviceId: DEVICE, key: alarmKey('a', at), at }, NOW)).body.ring, true)
  const moved = board([alarm('a', 5 * MIN)])
  assert.equal(value(decideCheck(moved, pairedFile(), { deviceId: DEVICE, key: alarmKey('a', at), at }, NOW)).body.ring, false)
  const mismatched = value(decideCheck(pushed, pairedFile(), { deviceId: DEVICE, key: alarmKey('a', at), at: iso(0) }, NOW))
  assert.equal(mismatched.body.ring, false, 'an at that is not the key\'s does not ring')
})

// --- action (crit. 8, 14) ---------------------------------------------------------------------

test('crit. 8: dismiss writes remindedAt and leaves the column; repeated, nothing to write on the board, and the outcome is kept again', () => {
  const at = iso(0)
  const b = board([alarm('a', 0)])
  const first = value(decideAction(b, { deviceId: DEVICE, key: alarmKey('a', at), at, action: 'dismiss' }, ctx()))
  const card = first.board.tasks[0]
  assert.equal(card?.remindedAt, NOW.toISOString())
  assert.equal(card?.status, 'todo')
  assert.equal(first.outcome, 'dismissed')
  const again = value(decideAction(first.board, { deviceId: DEVICE, key: alarmKey('a', at), at, action: 'dismiss' }, ctx()))
  assert.equal(again.board, first.board)
  // A repeat after the first outcome was lost (a restart between the two files) still records it.
  assert.equal(again.outcome, 'dismissed')
})

test('crit. 8: complete moves to Done by the board op; repeated, also archived, answers ok with nothing written', () => {
  const at = iso(0)
  const b = board([alarm('a', 0)])
  const input = { deviceId: DEVICE, key: alarmKey('a', at), at, action: 'complete' as const }
  const first = value(decideAction(b, input, ctx()))
  assert.equal(first.board.tasks[0]?.status, 'done')
  assert.equal(first.outcome, 'completed')
  const again = value(decideAction(first.board, input, ctx()))
  assert.equal(again.board, first.board)
  const done = first.board.tasks[0] as Task
  const archived = board([], { cycles: [{ id: '2026-W41', closedAt: iso(0), done: [done], canceled: [], carried: [] }] })
  assert.equal(value(decideAction(archived, input, ctx())).board, archived)
  assert.equal(value(decideAction(archived, { ...input, action: 'dismiss' }, ctx())).board, archived)
})

test('crit. 8: a key that does not resolve, or an at that moved on an open card, is stale', () => {
  const at = iso(0)
  const b = board([alarm('a', 5 * MIN)])
  assert.equal(refusalOf(decideAction(b, { deviceId: DEVICE, key: alarmKey('a', at), at, action: 'dismiss' }, ctx())), 'stale')
  assert.equal(refusalOf(decideAction(b, { deviceId: DEVICE, key: alarmKey('x', at), at, action: 'complete' }, ctx())), 'stale')
})

// --- not-paired (crit. 9) ---------------------------------------------------------------------

test('crit. 9: another deviceId, or no phone, is not-paired in alarms, ack, check and action', () => {
  const b = board([alarm('a', 10 * MIN)])
  const at = iso(10 * MIN)
  for (const file of [pairedFile(), EMPTY_PHONE_FILE]) {
    assert.equal(refusalOf(decideAlarms(b, file, OTHER, NOW)), 'not-paired')
    assert.equal(refusalOf(decideAck(b, file, { deviceId: OTHER, scheduled: [], permissions: PERMS }, NOW)), 'not-paired')
    assert.equal(refusalOf(decideCheck(b, file, { deviceId: OTHER, key: alarmKey('a', at), at }, NOW)), 'not-paired')
    // `action` asks this before it queues on the board: the same answer, from the same place.
    assert.equal(refusalOf(requirePaired(file, OTHER)), 'not-paired')
  }
  assert.equal(refusalOf(requirePaired(pairedFile(), DEVICE)), 'ok')
})

// --- the shapes -------------------------------------------------------------------------------

test('the shapes: strict, bounded, naming the field', () => {
  assert.equal(parsePair({ deviceId: DEVICE, name: 'Pixel', permissions: PERMS }).ok, true)
  const fieldOf = (shaped: { ok: boolean; field?: string }): string => (shaped.ok ? 'ok' : (shaped.field ?? '?'))
  assert.equal(fieldOf(parsePair({ deviceId: 'not-a-uuid', name: 'Pixel', permissions: PERMS })), 'deviceId')
  assert.equal(fieldOf(parsePair({ deviceId: DEVICE, name: 'x'.repeat(61), permissions: PERMS })), 'name')
  assert.equal(fieldOf(parsePair({ deviceId: DEVICE, name: 'Pixel', permissions: PERMS, extra: 1 })), 'extra')
  assert.equal(fieldOf(parsePair({ deviceId: DEVICE, name: 'Pixel', permissions: { notifications: true } })), 'permissions.exactAlarm')
  const many = Array.from({ length: MAX_ALARMS + 1 }, (_, i) => ({ key: `k${i}@${iso(0)}`, at: iso(0) }))
  assert.equal(fieldOf(parseAck({ deviceId: DEVICE, scheduled: many, permissions: PERMS })), 'scheduled')
  assert.equal(fieldOf(parseCheck({ deviceId: DEVICE, key: '', at: iso(0) })), 'key')
  assert.equal(fieldOf(parseAction({ deviceId: DEVICE, key: 'k', at: iso(0), action: 'snooze' })), 'action')
  assert.equal(fieldOf(parseAction({ deviceId: DEVICE, key: 'k', at: iso(0), action: 'complete' })), 'ok')
})
