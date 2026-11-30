import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, ctx, NOW, task } from '../test-support.ts'
import type { Board, Task } from '../types.ts'
import { alarmKey, keyOf, MAX_ALARMS, seriesKey } from './alarms.ts'
import { fallbackOf } from './fallback.ts'
import { removeTask } from '../board/ops.ts'
import { rescheduleTask } from '../board/reschedule.ts'
import { generate, materializeOne, repeatTask } from '../board/series-ops.ts'
import type { Series } from '../types.ts'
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

// --- occurrences (spec 2026-11-28-calendario, D10; crit. 3.11c, 3.17b, 3.17c, 3.18) ------------------

const AT8 = (date: string): string => `${date}T08:00:00+11:00`
const local = (stamp: string): Date => new Date(stamp)

function repeating(repeat: Series['repeat'] = { every: 'day', interval: 1 }): { readonly b: Board; readonly s: Series } {
  const card = task({ id: 'c', title: 'Pills', status: 'todo', cycle: '2026-W42', due: '2026-10-14', remindAt: AT8('2026-10-14'), alarm: true })
  const made = repeatTask(board([card]), 'c', { repeat }, ctx())
  if (!made.ok) throw new Error('repeat')
  return { b: made.value.board, s: made.value.series }
}

function act(b: Board, key: string, at: string, action: 'complete' | 'dismiss', now = NOW) {
  return decideAction(b, { deviceId: DEVICE, key, at, action }, ctx(now))
}

test('crit. 3.18: complete or dismiss on a virtual key makes the occurrence first, then acts on it', () => {
  const { b, s } = repeating()
  const key = seriesKey(s.id, '2026-10-15', AT8('2026-10-15'))
  const completed = value(act(b, key, AT8('2026-10-15'), 'complete'))
  const card = completed.board.tasks.find((t) => t.occurrence?.date === '2026-10-15')
  assert.equal(card?.status, 'done')
  assert.equal(completed.outcome, 'completed')
  const dismissed = value(act(b, key, AT8('2026-10-15'), 'dismiss'))
  assert.notEqual(dismissed.board.tasks.find((t) => t.occurrence?.date === '2026-10-15')?.remindedAt, null)
})

test('crit. 3.18: a virtual key whose card was born already acts on that card, and makes no other', () => {
  const { b, s } = repeating()
  const born = generate(b, ctx(local('2026-10-15T00:00:30+11:00')))
  assert.ok(born !== undefined)
  const done = value(act(born.board, seriesKey(s.id, '2026-10-15', AT8('2026-10-15')), AT8('2026-10-15'), 'complete', local('2026-10-15T08:00:10+11:00')))
  assert.equal(done.board.tasks.filter((t) => t.occurrence?.date === '2026-10-15').length, 1)
  assert.equal(done.board.tasks.find((t) => t.occurrence?.date === '2026-10-15')?.status, 'done')
})

test('crit. 3.18, 3.12: a virtual day already gone (the daemon was down) is stale; a wrong hour too', () => {
  const { b, s } = repeating()
  const down = { ...b, series: [{ ...s, through: '2026-10-12' }] }
  assert.equal(refusalOf(act(down, seriesKey(s.id, '2026-10-13', AT8('2026-10-13')), AT8('2026-10-13'), 'complete')), 'stale')
  assert.equal(refusalOf(act(b, seriesKey(s.id, '2026-10-16', '2026-10-16T09:00:00+11:00'), '2026-10-16T09:00:00+11:00', 'complete')), 'stale')
})

test('crit. 3.17b: the moved occurrence answers by its own key: ack accepted, ring, and complete completes IT', () => {
  const { b, s } = repeating()
  const made = materializeOne(b, s.id, '2026-10-15', ctx())
  if (!made.ok) throw new Error('materialize')
  const moved = rescheduleTask(made.value.board, made.value.task.id, { due: '2026-10-16' }, ctx())
  if (!moved.ok) throw new Error('move')
  const key = keyOf(moved.value.task) as string
  const ack = value(decideAck(moved.value.board, pairedFile(), { deviceId: DEVICE, scheduled: [{ key, at: AT8('2026-10-16') }], permissions: PERMS }, NOW))
  assert.deepEqual(ack.body.accepted, [key])
  assert.equal(value(decideCheck(moved.value.board, ack.file, { deviceId: DEVICE, key, at: AT8('2026-10-16') }, NOW)).body.ring, true)
  const done = value(act(moved.value.board, key, AT8('2026-10-16'), 'complete'))
  assert.equal(done.board.tasks.length, moved.value.board.tasks.length)
  assert.equal(done.board.tasks.find((t) => t.id === made.value.task.id)?.status, 'done')
})

test('crit. 3.17b: a weekly moved to a day off its pattern is not unknown', () => {
  const { b, s } = repeating({ every: 'week', interval: 1, days: [3] })
  const made = materializeOne(b, s.id, '2026-10-21', ctx())
  if (!made.ok) throw new Error('materialize')
  const moved = rescheduleTask(made.value.board, made.value.task.id, { due: '2026-10-22' }, ctx())
  if (!moved.ok) throw new Error('move')
  const key = keyOf(moved.value.task) as string
  const ack = value(decideAck(moved.value.board, pairedFile(), { deviceId: DEVICE, scheduled: [{ key, at: AT8('2026-10-22') }], permissions: PERMS }, NOW))
  assert.deepEqual(ack.body.unknown, [])
  assert.deepEqual(ack.body.accepted, [key])
})

test('crit. 3.17c: confirmed as virtual, the card born at midnight, its ack at 07:58:30 is accepted, not late', () => {
  const { b, s } = repeating()
  const virtual = seriesKey(s.id, '2026-10-15', AT8('2026-10-15'))
  const received = '2026-10-14T11:00:00.000Z'
  const file = pairedFile({ acks: { [virtual]: { at: AT8('2026-10-15'), receivedAt: received } } })
  const born = generate(b, ctx(local('2026-10-15T00:00:30+11:00')))
  assert.ok(born !== undefined)
  const card = born.board.tasks.find((t) => t.occurrence?.date === '2026-10-15') as Task
  const key = keyOf(card) as string
  const late = local('2026-10-15T07:58:30+11:00')
  const ack = value(decideAck(born.board, file, { deviceId: DEVICE, scheduled: [{ key, at: AT8('2026-10-15') }], permissions: PERMS }, late))
  assert.deepEqual(ack.body, { accepted: [key], late: [], unknown: [] })
  assert.equal(ack.file.acks[key]?.receivedAt, received)
  // At 07:59 both may be scheduled: the virtual keeps quiet, the card rings — once.
  assert.equal(value(decideCheck(born.board, ack.file, { deviceId: DEVICE, key: virtual, at: AT8('2026-10-15') }, late)).body.ring, false)
  assert.equal(value(decideCheck(born.board, ack.file, { deviceId: DEVICE, key, at: AT8('2026-10-15') }, late)).body.ring, true)
  assert.equal(fallbackOf({ ...card, remindAt: AT8('2026-10-15') }, ack.file, local('2026-10-15T08:00:30+11:00')), 'wait')
  // Without the virtual confirmation, the same ack is late, as before.
  const alone = value(decideAck(born.board, pairedFile(), { deviceId: DEVICE, scheduled: [{ key, at: AT8('2026-10-15') }], permissions: PERMS }, late))
  assert.deepEqual(alone.body.late, [key])
})

test('crit. 3.11c: made a card ahead and deleted, its virtual key is unknown to an ack', () => {
  const { b, s } = repeating()
  const made = materializeOne(b, s.id, '2026-10-17', ctx())
  if (!made.ok) throw new Error('materialize')
  const gone = removeTask(made.value.board, made.value.task.id)
  if (!gone.ok) throw new Error('remove')
  const key = seriesKey(s.id, '2026-10-17', AT8('2026-10-17'))
  const ack = value(decideAck(gone.value.board, pairedFile(), { deviceId: DEVICE, scheduled: [{ key, at: AT8('2026-10-17') }], permissions: PERMS }, NOW))
  assert.deepEqual(ack.body.unknown, [key])
  assert.equal(refusalOf(act(gone.value.board, key, AT8('2026-10-17'), 'complete')), 'stale')
})

test('O10: a forged virtual key (a day that is not one) is stale to an action and unknown to an ack: the board stays loadable', () => {
  const { b, s } = repeating()
  const key = seriesKey(s.id, '2027-02-30', '2027-03-02T08:00:00+11:00')
  assert.equal(refusalOf(act(b, key, '2027-03-02T08:00:00+11:00', 'dismiss')), 'stale')
  const ack = value(decideAck(b, pairedFile(), { deviceId: DEVICE, scheduled: [{ key, at: '2027-03-02T08:00:00+11:00' }], permissions: PERMS }, NOW))
  assert.deepEqual(ack.body.unknown, [key])
})

test('O10: an ack beyond the 14-day horizon is unknown, card or virtual: phone.json does not grow with far keys', () => {
  const { b, s } = repeating()
  const far = AT8('2026-11-20')
  const key = seriesKey(s.id, '2026-11-20', far)
  const ack = value(decideAck(b, pairedFile(), { deviceId: DEVICE, scheduled: [{ key, at: far }], permissions: PERMS }, NOW))
  assert.deepEqual(ack.body.unknown, [key])
  assert.deepEqual(ack.file.acks, {})
})
