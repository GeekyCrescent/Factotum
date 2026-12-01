/**
 * The occurrences' tick (spec 2026-11-28-calendario, design D4; crit. 3.4, 5.3): its own interval, a
 * first pass on start, and no push needed for it.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOARD_FILE, openBoardStore, type BoardStore } from './board/store.ts'
import { createOccurrences, OCCURRENCE_TICK_MS } from './occurrences.ts'
import { board, captureLog, eventually, manualTimers, ZONE } from './test-support.ts'
import type { Series } from './types.ts'

const SERIES: Series = {
  id: 's1',
  template: { title: 'SECRET-TITLE', notes: 'SECRET-NOTES', area: null, project: null, priority: 0, labels: [], estimate: null, subtasks: ['SECRET-SUB'] },
  repeat: { every: 'day', interval: 1 },
  start: '2026-10-13',
  since: '2026-10-13',
  until: null,
  remindTime: null,
  through: '2026-10-14',
  createdAt: 'x',
  updatedAt: 'x',
}

/** 23:59:30 on the 14th in Sydney, then half a minute past midnight. */
const BEFORE = new Date('2026-10-14T12:59:30Z')
const AFTER = new Date('2026-10-14T13:00:30Z')

async function rig(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-occurrences-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, BOARD_FILE), JSON.stringify(board([], { series: [SERIES] })), { mode: 0o600 })
  const log = captureLog()
  const clock = { now: BEFORE }
  const opened = await openBoardStore({ dir, timeZone: ZONE, now: clock.now, log })
  if (!opened.ok) throw new Error(opened.reason)
  const store: BoardStore = opened.store
  const timers = manualTimers()
  const occurrences = createOccurrences({ store, now: () => clock.now, timeZone: ZONE, timers: timers.timers, log })
  t.after(() => occurrences.stop())
  return { store, log, clock, timers, occurrences }
}

const dates = (store: BoardStore): readonly string[] => store.current().tasks.map((card) => card.occurrence?.date ?? '')

test('crit. 3.4: the first tick past midnight makes today’s card — with no device and no notifier at all', async (t) => {
  const { store, clock, timers, occurrences } = await rig(t)
  occurrences.start()
  await occurrences.tick()
  assert.deepEqual(dates(store), [])
  assert.deepEqual(timers.pending(), [OCCURRENCE_TICK_MS])
  clock.now = AFTER
  assert.equal(timers.fire(OCCURRENCE_TICK_MS), 1)
  // The interval's pass is not awaited by anyone: poll, never guess a delay (CLAUDE.md §7).
  await eventually(() => dates(store).length === 1, 'the card of the 15th')
  assert.deepEqual(dates(store), ['2026-10-15'])
  assert.equal(store.current().series?.[0]?.through, '2026-10-15')
})

test('a pass with nothing to make writes nothing and logs nothing', async (t) => {
  const { store, log, occurrences } = await rig(t)
  const before = store.current()
  await occurrences.tick()
  await occurrences.tick()
  assert.equal(store.current(), before)
  assert.deepEqual(log.lines.filter((line) => line.includes('occurrence')), [])
})

test('crit. 5.3: the log carries ids and counts, never a title, notes or subtasks', async (t) => {
  const { store, log, clock, occurrences } = await rig(t)
  clock.now = AFTER
  await occurrences.tick()
  const made = store.current().tasks[0]
  assert.ok(made !== undefined)
  const said = log.lines.join('\n')
  assert.match(said, /occurrences: created 1, lost 0/)
  assert.ok(said.includes(made.id))
  assert.ok(!said.includes('SECRET'), said)
})

test('stop ends the interval, and a tick after stop does nothing', async (t) => {
  const { store, clock, timers, occurrences } = await rig(t)
  occurrences.start()
  await occurrences.stop()
  assert.deepEqual(timers.pending(), [])
  clock.now = AFTER
  await occurrences.tick()
  assert.deepEqual(dates(store), [])
})
