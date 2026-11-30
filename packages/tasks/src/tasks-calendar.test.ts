/**
 * `Tasks.calendar` (spec 2026-11-28-calendario, design D3): the facade shapes `?month=` and reads the
 * board of that moment with the daemon's clock. Its own file: `tasks.test.ts` does not grow.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTasks } from './tasks.ts'
import { captureLog, fakeTimers, NOW, silentNotify, ZONE } from './test-support.ts'
import type { Tasks } from './types.ts'

async function started(t: { after: (fn: () => Promise<void>) => void }, now: () => Date): Promise<Tasks> {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-calendar-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const created = await createTasks({ config: { timeZone: ZONE }, stateDir: dir, log: captureLog(), now, timers: fakeTimers(), notify: silentNotify })
  if (!created.ok || !('tasks' in created)) throw new Error('expected a board')
  t.after(() => created.tasks.stop())
  return created.tasks
}

test('crit. 1.1: without a month, the daemon’s month in the board zone; with one, that month', async (t) => {
  // 2026-10-31T14:00Z is already 1 November in Sydney: the month is the board's, never UTC's.
  const clock = { now: new Date('2026-10-31T14:00:00.000Z') }
  const tasks = await started(t, () => clock.now)
  const today = tasks.calendar(undefined)
  assert.ok(today.ok)
  assert.equal(today.value.month, '2026-11')
  assert.equal(today.value.today, '2026-11-01')
  const february = tasks.calendar('2027-02')
  assert.ok(february.ok)
  assert.equal(february.value.month, '2027-02')
  assert.equal(february.value.start, '2027-02-01')
})

test('crit. 1.1: a month that is not YYYY-MM is a 400 on `month`', async (t) => {
  const tasks = await started(t, () => NOW)
  assert.deepEqual(tasks.calendar('2026-13'), { ok: false, error: { code: 'invalid', field: 'month', reason: 'a month is YYYY-MM' } })
})

test('the month reads the board as it is now: a card created shows on its day', async (t) => {
  const tasks = await started(t, () => NOW)
  const made = await tasks.create({ title: 'Essay', status: 'todo', due: '2026-10-20' })
  assert.ok(made.ok)
  const view = tasks.calendar('2026-10')
  assert.ok(view.ok)
  assert.deepEqual(
    view.value.items.map((item) => [item.date, item.kind, item.card.id]),
    [['2026-10-20', 'card', made.value.id]],
  )
})

test('crit. 2.4: reschedule shapes the body, moves the card on the board, and refuses what it must', async (t) => {
  const tasks = await started(t, () => NOW)
  const made = await tasks.create({ title: 'Essay', status: 'todo', due: '2026-10-20', remindAt: '2026-10-20T08:00:00+11:00' })
  assert.ok(made.ok)
  const moved = await tasks.reschedule(made.value.id, { due: '2026-10-23' })
  assert.ok(moved.ok)
  assert.equal(moved.value.due, '2026-10-23')
  assert.equal(moved.value.remindAt, '2026-10-23T08:00:00+11:00')
  assert.equal(tasks.get(made.value.id)?.due, '2026-10-23')
  assert.deepEqual(await tasks.reschedule(made.value.id, { due: 'soon' }), { ok: false, error: { code: 'invalid', field: 'due', reason: 'a due date is a real day, YYYY-MM-DD' } })
  const ghost = await tasks.reschedule('ghost', { due: '2026-10-23' })
  assert.equal(ghost.ok ? 'ok' : ghost.error.code, 'not-found')
})
