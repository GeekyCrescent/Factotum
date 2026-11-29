import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, captureLog, eventually, manualTimers, NOW, task } from '../test-support.ts'
import type { Board, Result, Task } from '../types.ts'
import type { Fcm, FcmResult } from './fcm.ts'
import { createNudge, NUDGE_INTERVAL_MS } from './nudge.ts'
import { decidePair } from './routes-model.ts'
import { EMPTY_PHONE_FILE, type PhoneFile, type PhoneStore } from './store.ts'

const MIN = 60_000
const DEVICE = '6f1c3e0a-1b2c-4d5e-8f90-123456789abc'
const PERMS = { notifications: true, exactAlarm: true, fullScreen: true }
const iso = (ms: number): string => new Date(NOW.getTime() + ms).toISOString()
const alarm = (id: string, ms: number, over: Partial<Task> = {}): Task =>
  task({ id, status: 'todo', cycle: '2026-W42', remindAt: iso(ms), alarm: true, ...over })

const withToken = (token: string | null): PhoneFile =>
  decidePair(EMPTY_PHONE_FILE, { deviceId: DEVICE, name: 'Pixel 8', permissions: PERMS, ...(token === null ? {} : { fcmToken: token }) }, NOW).file

/** A phone store in memory: what `change` gives back is what `current` reads after. */
function memoryStore(initial: PhoneFile): PhoneStore {
  let file = initial
  return {
    current: () => file,
    change: async (op): Promise<Result<PhoneFile>> => {
      file = op(file)
      return { ok: true, value: file }
    },
    idle: async () => undefined,
  }
}

function rig(cards: readonly Task[], phone: PhoneFile = withToken('tok'), answer: FcmResult = 'sent', withFcm = true) {
  const state: { board: Board } = { board: board(cards) }
  const sent: string[] = []
  const fcm: Fcm = { sync: async (token) => (sent.push(token), answer) }
  const store = memoryStore(phone)
  const timers = manualTimers()
  const log = captureLog()
  const nudge = createNudge({ board: () => state.board, phone: store, fcm: withFcm ? fcm : undefined, now: () => NOW, timers: timers.timers, log })
  return { nudge, state, sent, store, timers, log }
}

test('crit. 26: start takes the first fingerprint without sending, and arms one interval of 5 s', async () => {
  const r = rig([alarm('a', 10 * MIN)])
  r.nudge.start()
  assert.deepEqual(r.timers.pending(), [NUDGE_INTERVAL_MS])
  assert.equal(NUDGE_INTERVAL_MS, 5_000)
  await r.nudge.check()
  assert.deepEqual(r.sent, [])
})

test('crit. 26: a burst of changes inside 5 s gives one message', async () => {
  const r = rig([alarm('a', 10 * MIN)])
  r.nudge.start()
  r.state.board = board([alarm('a', 20 * MIN)])
  r.state.board = board([alarm('a', 20 * MIN), alarm('b', 30 * MIN)])
  r.state.board = board([alarm('a', 20 * MIN, { title: 'renamed' }), alarm('b', 30 * MIN)])
  assert.equal(r.timers.fire(NUDGE_INTERVAL_MS), 1)
  await eventually(() => r.sent.length === 1, 'one sync')
  await r.nudge.check()
  assert.deepEqual(r.sent, ['tok'])
})

test('crit. 26: marking, unmarking, completing or removing changes the list and sends; a note or a label does not', async () => {
  const base = alarm('a', 10 * MIN)
  const changes: readonly [string, readonly Task[], number][] = [
    ['a note', [{ ...base, notes: 'more' }], 0],
    ['a label', [{ ...base, labels: ['x'] }], 0],
    ['unmarked', [task({ id: 'a', status: 'todo', cycle: '2026-W42', remindAt: base.remindAt })], 1],
    ['completed', [{ ...base, status: 'done' }], 1],
    ['removed', [], 1],
    ['marked', [base, alarm('b', 20 * MIN)], 1],
  ]
  for (const [why, cards, expected] of changes) {
    const r = rig([base])
    r.nudge.start()
    r.state.board = board(cards)
    await r.nudge.check()
    assert.equal(r.sent.length, expected, why)
  }
})

test('crit. 26: no phone, no token, a stale token or no FCM: nothing is sent', async () => {
  const stale = withToken('tok')
  const cases: readonly [string, PhoneFile, boolean][] = [
    ['no phone', EMPTY_PHONE_FILE, true],
    ['no token', withToken(null), true],
    ['stale', { ...stale, phone: stale.phone === null ? null : { ...stale.phone, fcmStale: true } }, true],
    ['no fcm', withToken('tok'), false],
  ]
  for (const [why, phone, withFcm] of cases) {
    const r = rig([alarm('a', 10 * MIN)], phone, 'sent', withFcm)
    r.nudge.start()
    r.state.board = board([alarm('a', 20 * MIN)])
    await r.nudge.check()
    assert.deepEqual(r.sent, [], why)
  }
})

test('crit. 27: an unregistered token marks the phone stale until the next pair, and the next change sends nothing', async () => {
  const r = rig([alarm('a', 10 * MIN)], withToken('tok'), 'unregistered')
  r.nudge.start()
  r.state.board = board([alarm('a', 20 * MIN)])
  await r.nudge.check()
  assert.equal(r.store.current().phone?.fcmStale, true)
  r.state.board = board([alarm('a', 30 * MIN)])
  await r.nudge.check()
  assert.equal(r.sent.length, 1)
})

test('crit. 27: a failed send leaves the phone as it was and is not retried on the same list', async () => {
  const r = rig([alarm('a', 10 * MIN)], withToken('tok'), 'failed')
  r.nudge.start()
  r.state.board = board([alarm('a', 20 * MIN)])
  await r.nudge.check()
  await r.nudge.check()
  assert.equal(r.sent.length, 1)
  assert.equal(r.store.current().phone?.fcmStale, false)
})

test('stop disarms the interval', async () => {
  const r = rig([])
  r.nudge.start()
  await r.nudge.stop()
  assert.deepEqual(r.timers.pending(), [])
})
