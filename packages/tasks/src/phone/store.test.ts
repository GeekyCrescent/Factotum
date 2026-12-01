import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board, captureLog, ctx, NOW, task } from '../test-support.ts'
import { repeatTask, stopSeries } from '../board/series-ops.ts'
import type { Task } from '../types.ts'
import { alarmKey, seriesKey } from './alarms.ts'
import { EMPTY_PHONE_FILE, MAX_OUTCOMES, openPhoneStore, PHONE_FILE, pruneFile, type PairedPhone, type PhoneFile } from './store.ts'

const AT = '2026-10-14T09:00:00.000Z'
const KEY = alarmKey('a', AT)

const PHONE: PairedPhone = {
  deviceId: '6f1c3e0a-1b2c-4d5e-8f90-123456789abc',
  name: 'Pixel 8',
  fcmToken: null,
  fcmStale: false,
  permissions: { notifications: true, exactAlarm: true, fullScreen: true },
  pairedAt: NOW.toISOString(),
  lastSeenAt: NOW.toISOString(),
}

async function folder(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-phone-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const open = (dir: string, log = captureLog()) => openPhoneStore({ dir, now: NOW, log })

const alarm = (over: Partial<Task> = {}): Task => task({ id: 'a', status: 'todo', cycle: '2026-W42', remindAt: AT, alarm: true, ...over })
const withAck = (over: Partial<PhoneFile> = {}): PhoneFile => ({ ...EMPTY_PHONE_FILE, acks: { [KEY]: { at: AT, receivedAt: NOW.toISOString() } }, ...over })

test('B3: no file is no phone, and nothing is written until a change', async (t) => {
  const dir = await folder(t)
  const store = await open(dir)
  assert.deepEqual(store.current(), EMPTY_PHONE_FILE)
  assert.deepEqual(await readdir(dir), [])
})

test('B3: a change is written atomically, 0600, and read back by the next open', async (t) => {
  const dir = await folder(t)
  const store = await open(dir)
  const written = await store.change((file) => ({ ...file, phone: PHONE }))
  assert.equal(written.ok, true)
  assert.deepEqual(await readdir(dir), [PHONE_FILE])
  assert.equal((await stat(join(dir, PHONE_FILE))).mode & 0o777, 0o600)
  assert.deepEqual((await open(dir)).current().phone, PHONE)
})

test('B3: the same file back writes nothing', async (t) => {
  const dir = await folder(t)
  const store = await open(dir)
  await store.change((file) => file)
  assert.deepEqual(await readdir(dir), [])
})

test('B3: a write that fails leaves memory as it was, and says so', async (t) => {
  const dir = await folder(t)
  const store = await open(join(dir, 'missing', 'deeper'))
  await rm(dir, { recursive: true, force: true })
  const result = await store.change((file) => ({ ...file, phone: PHONE }))
  assert.equal(result.ok, false)
  assert.equal(store.current().phone, null)
})

test('B3: an op that throws is a module-error, and the queue goes on', async (t) => {
  const store = await open(await folder(t))
  const thrown = await store.change(() => {
    throw new Error('boom')
  })
  assert.equal(thrown.ok ? '' : thrown.error.code, 'module-error')
  assert.equal((await store.change((file) => ({ ...file, phone: PHONE }))).ok, true)
})

test('B3: a damaged phone.json is copied aside and the store starts with no phone', async (t) => {
  for (const content of ['{ not json', JSON.stringify({ version: 1, phone: null, acks: {}, outcomes: {}, extra: 1 })]) {
    const dir = await folder(t)
    await writeFile(join(dir, PHONE_FILE), content)
    const log = captureLog()
    const store = await open(dir, log)
    assert.deepEqual(store.current(), EMPTY_PHONE_FILE)
    const names = await readdir(dir)
    const bad = names.find((name) => name.startsWith(`${PHONE_FILE}.bad-`))
    assert.ok(bad !== undefined, 'a copy aside')
    assert.equal(await readFile(join(dir, bad), 'utf8'), content)
    assert.ok(log.lines.some((line) => line.startsWith('warn') && line.includes('alarms go by push')))
  }
})

test('crit. 7c: a confirmation stays past the hour while the card is open and unanswered', () => {
  const kept = pruneFile(withAck(), board([alarm()]))
  assert.deepEqual(Object.keys(kept.acks), [KEY])
})

test('crit. 7c: a confirmation goes when the hour moves, the card closes, goes, is unmarked or is answered', () => {
  const cases: readonly [string, readonly Task[]][] = [
    ['moved', [alarm({ remindAt: '2026-10-14T10:00:00.000Z' })]],
    ['done', [alarm({ status: 'done' })]],
    ['canceled', [alarm({ status: 'canceled' })]],
    ['removed', []],
    ['unmarked', [task({ id: 'a', status: 'todo', remindAt: AT })]],
    ['dismissed or pushed', [alarm({ remindedAt: NOW.toISOString() })]],
    ['not answered', [alarm({ reminderMissed: true })]],
  ]
  for (const [why, tasks] of cases) assert.deepEqual(pruneFile(withAck(), board(tasks)).acks, {}, why)
})

test('crit. 7c: an ack whose at is not its key\'s is dropped', () => {
  const odd = withAck({ acks: { [KEY]: { at: '2026-10-14T10:00:00.000Z', receivedAt: NOW.toISOString() } } })
  assert.deepEqual(pruneFile(odd, board([alarm()])).acks, {})
})

test('D3: an outcome stays while its key resolves, archived too, and goes when it does not', () => {
  const archived = alarm({ status: 'done' })
  const b = board([], { cycles: [{ id: '2026-W41', closedAt: AT, done: [archived], canceled: [], carried: [] }] })
  const file = { ...EMPTY_PHONE_FILE, outcomes: { [KEY]: 'completed' as const, [alarmKey('gone', AT)]: 'dismissed' as const } }
  assert.deepEqual(pruneFile(file, b).outcomes, { [KEY]: 'completed' })
})

test('D3: at most 500 outcomes, the oldest go first', () => {
  const tasks = Array.from({ length: MAX_OUTCOMES + 3 }, (_, i) => alarm({ id: `c${i}` }))
  const outcomes = Object.fromEntries(tasks.map((card) => [alarmKey(card.id, AT), 'dismissed' as const]))
  const pruned = pruneFile({ ...EMPTY_PHONE_FILE, outcomes }, board(tasks))
  const keys = Object.keys(pruned.outcomes)
  assert.equal(keys.length, MAX_OUTCOMES)
  assert.equal(keys[0], alarmKey('c3', AT))
})

test('D3: pruning what needs none gives the same file back, so nothing is written', () => {
  const file = withAck()
  assert.equal(pruneFile(file, board([alarm()])), file)
})

// --- a virtual key (spec 2026-11-28-calendario, D10; crit. 3.16) -----------------------------------

test('crit. 3.16: a virtual confirmation is kept while it stands — also through another ack — and goes when the series stops', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-14', remindAt: '2026-10-14T08:00:00+11:00', alarm: true })
  const made = repeatTask(board([card]), 'c', { repeat: { every: 'day', interval: 1 } }, ctx())
  if (!made.ok) throw new Error('repeat')
  const at = '2026-10-15T08:00:00+11:00'
  const virtual = seriesKey(made.value.series.id, '2026-10-15', at)
  const other = alarmKey('x', AT)
  const file: PhoneFile = { ...EMPTY_PHONE_FILE, phone: PHONE, acks: { [virtual]: { at, receivedAt: NOW.toISOString() }, [other]: { at: AT, receivedAt: NOW.toISOString() } } }
  const kept = pruneFile(file, made.value.board)
  assert.deepEqual(Object.keys(kept.acks), [virtual])
  assert.deepEqual(Object.keys(pruneFile(kept, made.value.board).acks), [virtual])
  const stopped = stopSeries(made.value.board, made.value.series.id, ctx())
  if (!stopped.ok) throw new Error('stop')
  assert.deepEqual(pruneFile(kept, stopped.value.board).acks, {})
})

test('a virtual outcome is kept while the key resolves, and goes once its date is dealt with and has no card', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-14', remindAt: '2026-10-14T08:00:00+11:00', alarm: true })
  const made = repeatTask(board([card]), 'c', { repeat: { every: 'day', interval: 1 } }, ctx())
  if (!made.ok) throw new Error('repeat')
  const today = seriesKey(made.value.series.id, '2026-10-14', '2026-10-14T08:00:00+11:00')
  const file: PhoneFile = { ...EMPTY_PHONE_FILE, phone: PHONE, outcomes: { [today]: 'dismissed' } }
  assert.deepEqual(pruneFile(file, made.value.board).outcomes, { [today]: 'dismissed' })
  // Its card left the board (lost, or deleted): the 14th is dealt with, the key no longer resolves.
  assert.deepEqual(pruneFile(file, { ...made.value.board, tasks: [] }).outcomes, {})
})
