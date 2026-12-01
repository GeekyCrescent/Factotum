/**
 * Creating, editing, stopping and materializing a series (spec 2026-11-28-calendario, design D4; crit.
 * 3.3, 3.3b, 3.8–3.11c, 3.15). The daily generation is in `generate.test.ts`. Sydney; `NOW` is
 * Wednesday 2026-10-14, 10:00 there.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, ctx, NOW, task } from '../test-support.ts'
import type { Board, Result, Series, Task } from '../types.ts'
import { moveTask, removeTask, snoozeTask } from './ops.ts'
import { rescheduleTask } from './reschedule.ts'
import { generate, materializeOne, patchSeries, repeatTask, stopSeries } from './series-ops.ts'

const DAILY = { every: 'day', interval: 1 } as const
const TOMORROW = new Date(NOW.getTime() + 24 * 60 * 60 * 1000)

function ok<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

function refused<T>(result: Result<T>): { readonly code: string; readonly field?: string } {
  if (result.ok) throw new Error('expected a refusal')
  return result.error.code === 'invalid' ? { code: 'invalid', field: result.error.field } : { code: result.error.code }
}

function open(id: string, over: Partial<Task> = {}): Task {
  return task({ id, status: 'todo', cycle: '2026-W42', ...over })
}

function seriesOf(b: Board): Series {
  const s = b.series?.[0]
  if (s === undefined) throw new Error('no series')
  return s
}

/** A daily series made from a card due today: the board, its series and the card. */
function daily(over: Partial<Task> = {}): { readonly b: Board; readonly s: Series; readonly card: Task } {
  const made = ok(repeatTask(board([open('c', { due: '2026-10-14', ...over })]), 'c', { repeat: DAILY }, ctx()))
  return { b: made.board, s: made.series, card: made.task }
}

// --- repeatTask -------------------------------------------------------------------------------

test('crit. 3.3: a card becomes the first occurrence; the series takes its template, its day and its hour', () => {
  const card = open('c', {
    title: 'Pills',
    notes: 'with water',
    area: 'home',
    priority: 2,
    labels: ['health'],
    estimate: 1,
    due: '2026-10-14',
    remindAt: '2026-10-14T08:00:00+11:00',
    alarm: true,
    subtasks: [{ id: 'x', text: 'one', done: true }],
  })
  const made = ok(repeatTask(board([card]), 'c', { repeat: DAILY }, ctx()))
  assert.deepEqual(made.series.template, { title: 'Pills', notes: 'with water', area: 'home', project: null, priority: 2, labels: ['health'], estimate: 1, subtasks: ['one'] })
  assert.equal(made.series.start, '2026-10-14')
  assert.equal(made.series.since, '2026-10-14')
  assert.equal(made.series.through, '2026-10-14')
  assert.equal(made.series.remindTime, '08:00')
  assert.equal(made.series.alarm, true)
  assert.equal(made.series.until, null)
  assert.deepEqual(made.task.occurrence, { series: made.series.id, date: '2026-10-14' })
  // crit. 3.19: its reminder, and so its alarm's key, are those it had.
  assert.equal(made.task.remindAt, card.remindAt)
  assert.equal(made.task.alarm, true)
  assert.deepEqual(made.board.series, [made.series])
  assert.equal(made.board.tasks.length, 1)
})

test('crit. 3.3: with no due, the card gets today; the body’s hour and alarm win over the card’s', () => {
  const made = ok(repeatTask(board([open('c', { status: 'backlog', cycle: null })]), 'c', { repeat: DAILY, remindTime: '07:30', alarm: true, until: '2026-12-31' }, ctx()))
  assert.equal(made.task.due, '2026-10-14')
  assert.equal(made.series.start, '2026-10-14')
  assert.equal(made.series.remindTime, '07:30')
  assert.equal(made.series.alarm, true)
  assert.equal(made.series.until, '2026-12-31')
  assert.equal('alarm' in ok(repeatTask(board([open('c')]), 'c', { repeat: DAILY }, ctx())).series, false)
})

test('crit. 3.3b: a start off the pattern is accepted; the card stays the first, and the pattern goes on from the next day', () => {
  // Tuesday the 13th in «Mon, Wed, Fri»: the card stays there, and today (Wed) is generated in the same write.
  const made = ok(repeatTask(board([open('c', { due: '2026-10-13' })]), 'c', { repeat: { every: 'week', interval: 1, days: [1, 3, 5] } }, ctx()))
  assert.deepEqual(made.task.occurrence?.date, '2026-10-13')
  assert.equal(made.series.through, '2026-10-14')
  assert.deepEqual(
    made.board.tasks.map((t) => t.occurrence?.date),
    ['2026-10-13', '2026-10-14'],
  )
})

test('crit. 3.15: an alarm needs a time — the body’s or the one deduced from the card — or it is a 400 on `alarm`', () => {
  assert.deepEqual(refused(repeatTask(board([open('c', { due: '2026-10-14' })]), 'c', { repeat: DAILY, alarm: true }, ctx())), { code: 'invalid', field: 'alarm' })
  assert.deepEqual(refused(repeatTask(board([open('c', { due: '2026-10-20' })]), 'c', { repeat: DAILY, until: '2026-10-19' }, ctx())), { code: 'invalid', field: 'until' })
})

test('crit. 3.3: Triage, Done, Canceled, a card already an occurrence, one not on the board, or 100 series: refused', () => {
  for (const status of ['triage', 'done', 'canceled'] as const) {
    assert.deepEqual(refused(repeatTask(board([open('c', { status })]), 'c', { repeat: DAILY }, ctx())), { code: 'conflict' }, status)
  }
  const { b } = daily()
  assert.deepEqual(refused(repeatTask(b, 'c', { repeat: DAILY }, ctx())), { code: 'conflict' })
  assert.deepEqual(refused(repeatTask(b, 'ghost', { repeat: DAILY }, ctx())), { code: 'not-found' })
  const full = Array.from({ length: 100 }, (_, i) => ({ ...seriesOf(b), id: `s${i}` }))
  assert.deepEqual(refused(repeatTask(board([open('d')], { series: full }), 'd', { repeat: DAILY }, ctx())), { code: 'conflict' })
})

test('crit. 3.3: a pending reminder after the start would ring twice: 409 and nothing changes; the evening before is fine', () => {
  const tomorrow8 = open('c', { remindAt: '2026-10-15T08:00:00+11:00', alarm: true })
  const b = board([tomorrow8])
  assert.deepEqual(refused(repeatTask(b, 'c', { repeat: DAILY, remindTime: '08:00' }, ctx())), { code: 'conflict' })
  const eve = open('c', { due: '2026-10-16', remindAt: '2026-10-15T18:00:00+11:00' })
  const made = ok(repeatTask(board([eve]), 'c', { repeat: DAILY, remindTime: '08:00' }, ctx()))
  assert.equal(made.task.remindAt, eve.remindAt)
})

// --- patchSeries --------------------------------------------------------------------------------

test('crit. 3.9: a new pattern moves `since` to today; the same one does not; no card is made or touched', () => {
  const { b, s } = daily({ due: '2026-10-10' })
  const tasks = b.tasks
  const weekly = ok(patchSeries(b, s.id, { repeat: { every: 'week', interval: 1, days: [1] } }, ctx(TOMORROW)))
  assert.equal(weekly.series.since, '2026-10-15')
  assert.equal(weekly.board.tasks, tasks)
  const same = ok(patchSeries(b, s.id, { repeat: DAILY, until: '2026-11-30' }, ctx(TOMORROW)))
  assert.equal(same.series.since, s.since)
  assert.equal(same.series.until, '2026-11-30')
})

test('crit. 3.15: `alarm: false` takes the key away; dropping the hour drops the alarm; an alarm with no hour is a 400', () => {
  const { b, s } = daily({ remindAt: '2026-10-14T08:00:00+11:00', alarm: true })
  assert.equal('alarm' in ok(patchSeries(b, s.id, { alarm: false }, ctx())).series, false)
  assert.equal('alarm' in ok(patchSeries(b, s.id, { remindTime: null }, ctx())).series, false)
  const plain = daily()
  assert.deepEqual(refused(patchSeries(plain.b, plain.s.id, { alarm: true }, ctx())), { code: 'invalid', field: 'alarm' })
  assert.equal(ok(patchSeries(plain.b, plain.s.id, { remindTime: '09:15', alarm: true }, ctx())).series.alarm, true)
})

test('crit. 3.9: templateFrom copies an occurrence of this series, live or archived; another card is a 400', () => {
  const { b, s, card } = daily()
  const edited = { ...card, title: 'Pills, two', priority: 1 as const }
  const live = ok(patchSeries({ ...b, tasks: [edited] }, s.id, { templateFrom: card.id }, ctx()))
  assert.equal(live.series.template.title, 'Pills, two')
  assert.equal(live.series.template.priority, 1)
  const archived = { ...b, tasks: [], cycles: [{ id: '2026-W41', closedAt: 'x', done: [{ ...edited, status: 'done' as const }], canceled: [], carried: [] }] }
  assert.equal(ok(patchSeries(archived, s.id, { templateFrom: card.id }, ctx())).series.template.title, 'Pills, two')
  const foreign = { ...b, tasks: [...b.tasks, open('plain')] }
  assert.deepEqual(refused(patchSeries(foreign, s.id, { templateFrom: 'plain' }, ctx())), { code: 'invalid', field: 'templateFrom' })
  assert.deepEqual(refused(patchSeries(b, 'ghost', {}, ctx())), { code: 'not-found' })
})

// --- stopSeries -----------------------------------------------------------------------------------

test('crit. 3.10: stop ends the series today, keeps its cards, and twice is no change', () => {
  const { b, s } = daily()
  const stopped = ok(stopSeries(b, s.id, ctx()))
  assert.equal(stopped.series.until, '2026-10-14')
  assert.equal(stopped.board.tasks, b.tasks)
  const again = ok(stopSeries(stopped.board, s.id, ctx()))
  assert.equal(again.board, stopped.board)
  // An end already before today stays where it was.
  const ended = { ...b, series: [{ ...s, until: '2026-10-12' }] }
  assert.equal(ok(stopSeries(ended, s.id, ctx())).series.until, '2026-10-12')
  assert.deepEqual(refused(stopSeries(b, 'ghost', ctx())), { code: 'not-found' })
})

// --- materializeOne ---------------------------------------------------------------------------

test('crit. 3.11: a future date becomes a card, noted in `ahead`; `through` does not move', () => {
  const { b, s } = daily({ remindAt: '2026-10-14T08:00:00+11:00', alarm: true })
  const made = ok(materializeOne(b, s.id, '2026-10-17', ctx()))
  assert.deepEqual(made.task.occurrence, { series: s.id, date: '2026-10-17' })
  assert.equal(made.task.due, '2026-10-17')
  assert.equal(made.task.status, 'todo')
  assert.equal(made.task.remindAt, '2026-10-17T08:00:00+11:00')
  assert.equal(made.task.alarm, true)
  const after = seriesOf(made.board)
  assert.deepEqual(after.ahead, ['2026-10-17'])
  assert.equal(after.through, s.through)
  // Again: the card there is, with no write.
  const again = ok(materializeOne(made.board, s.id, '2026-10-17', ctx()))
  assert.equal(again.board, made.board)
  assert.equal(again.task.id, made.task.id)
})

test('crit. 3.11: the card there is comes back as it is, also from the history', () => {
  const { b, s, card } = daily()
  const archived = { ...b, tasks: [], cycles: [{ id: '2026-W41', closedAt: 'x', done: [], canceled: [{ ...card, status: 'canceled' as const }], carried: [] }] }
  const found = ok(materializeOne(archived, s.id, '2026-10-14', ctx()))
  assert.equal(found.task.id, card.id)
  assert.equal(found.board, archived)
})

test('crit. 3.11, 3.11c: off the pattern, in the past, after the end, or dealt with already: a 400 on `date`; `ahead` full: 409', () => {
  const { b, s } = daily()
  const ended = { ...b, series: [{ ...s, repeat: { every: 'day' as const, interval: 2 }, until: '2026-10-20' }] }
  for (const date of ['2026-10-15', '2026-10-12', '2026-10-22']) assert.deepEqual(refused(materializeOne(ended, s.id, date, ctx())), { code: 'invalid', field: 'date' }, date)
  // The 14th was generated and its card removed: dealt with.
  assert.deepEqual(refused(materializeOne({ ...b, tasks: [] }, s.id, '2026-10-14', ctx())), { code: 'invalid', field: 'date' })
  const days = Array.from({ length: 366 }, (_, i) => new Date(Date.UTC(2026, 9, 16 + i)).toISOString().slice(0, 10))
  const full = { ...b, series: [{ ...s, ahead: days }] }
  assert.deepEqual(refused(materializeOne(full, s.id, '2026-10-15', ctx())), { code: 'conflict' })
  assert.deepEqual(refused(materializeOne(b, 'ghost', '2026-10-15', ctx())), { code: 'not-found' })
})

test('crit. 3.11c: materialized and deleted — also after moving it — it never comes back, and is no longer made', () => {
  const { b, s } = daily()
  const made = ok(materializeOne(b, s.id, '2026-10-17', ctx()))
  const removed = ok(removeTask(made.board, made.task.id)).board
  assert.deepEqual(refused(materializeOne(removed, s.id, '2026-10-17', ctx())), { code: 'invalid', field: 'date' })
  const moved = ok(rescheduleTask(made.board, made.task.id, { due: '2026-10-19' }, ctx())).board
  const gone = ok(removeTask(moved, made.task.id)).board
  assert.deepEqual(refused(materializeOne(gone, s.id, '2026-10-17', ctx())), { code: 'invalid', field: 'date' })
  // On its day, the generation does not bring it back either.
  const onTheDay = generate(gone, ctx(new Date(Date.UTC(2026, 9, 16, 23))))
  assert.equal(onTheDay?.board.tasks.some((t) => t.occurrence?.date === '2026-10-17') ?? false, false)
})

// --- the series goes on -------------------------------------------------------------------------

test('crit. 3.8: completing, canceling, snoozing or moving an occurrence acts on it alone; tomorrow comes all the same', () => {
  for (const act of ['done', 'canceled', 'snooze', 'move'] as const) {
    const { b, card } = daily()
    const after =
      act === 'snooze'
        ? ok(snoozeTask(b, card.id, '2026-10-20', ctx())).board
        : act === 'move'
          ? ok(rescheduleTask(b, card.id, { due: '2026-10-16' }, ctx())).board
          : ok(moveTask(b, card.id, { status: act }, ctx())).board
    const tomorrow = generate(after, ctx(TOMORROW))
    assert.ok(tomorrow !== undefined, act)
    assert.ok(tomorrow.board.tasks.some((t) => t.occurrence?.date === '2026-10-15'), act)
    assert.equal(tomorrow.board.tasks.find((t) => t.id === card.id)?.occurrence?.date, '2026-10-14', act)
  }
})

// --- the review of phase 3 (O10) ------------------------------------------------------------------

test('O10: a card made to repeat whose later pattern day has passed stays, overdue; no day behind is made', () => {
  // Due Mon the 12th, weekly Mon and Tue, today Wed the 14th: Tue the 13th is behind, and is not made.
  const made = ok(repeatTask(board([open('c', { due: '2026-10-12' })]), 'c', { repeat: { every: 'week', interval: 1, days: [1, 2] } }, ctx()))
  assert.deepEqual(made.board.tasks.map((t) => t.id), ['c'])
  assert.equal(made.series.through, '2026-10-13')
})

test('O10: a new pattern never makes a day behind — the overdue card the owner has is not lost to it', () => {
  const made = ok(repeatTask(board([open('c', { due: '2026-10-12' })]), 'c', { repeat: { every: 'week', interval: 1, days: [1] } }, ctx()))
  const tuesdays = ok(patchSeries(made.board, made.series.id, { repeat: { every: 'week', interval: 1, days: [2] } }, ctx()))
  assert.equal(tuesdays.series.through, '2026-10-13')
  assert.equal(generate(tuesdays.board, ctx()), undefined)
  assert.deepEqual(tuesdays.board.tasks.map((t) => t.id), ['c'])
})

test('O10: a new pattern keeps every day made ahead — one made and deleted never comes back, even if the pattern comes back', () => {
  const { b, s } = daily()
  const ahead = ok(materializeOne(b, s.id, '2026-10-16', ctx()))
  const deleted = ok(removeTask(ahead.board, ahead.task.id)).board
  const weekly = ok(patchSeries(deleted, s.id, { repeat: { every: 'week', interval: 1, days: [1] } }, ctx()))
  const back = ok(patchSeries(weekly.board, s.id, { repeat: DAILY }, ctx()))
  assert.deepEqual(back.series.ahead, ['2026-10-16'])
  assert.deepEqual(refused(materializeOne(back.board, s.id, '2026-10-16', ctx())), { code: 'invalid', field: 'date' })
})

test('O10: an alarm the card had, with no time to give the series, is simply not carried; asked for, it is a 400', () => {
  const eve = open('c', { due: '2026-10-16', remindAt: '2026-10-15T20:00:00+11:00', alarm: true })
  const made = ok(repeatTask(board([eve]), 'c', { repeat: DAILY }, ctx()))
  assert.equal('alarm' in made.series, false)
  assert.equal(made.series.remindTime, null)
  assert.deepEqual(refused(repeatTask(board([eve]), 'c', { repeat: DAILY, alarm: true }, ctx())), { code: 'invalid', field: 'alarm' })
})

test('O10: an end before the start is a 400 on `until`, as when the series is made', () => {
  const { b, s } = daily()
  assert.deepEqual(refused(patchSeries(b, s.id, { until: '2026-10-01' }, ctx())), { code: 'invalid', field: 'until' })
})

test('O10: a day more than 366 days ahead cannot be made a card', () => {
  const { b, s } = daily()
  assert.deepEqual(refused(materializeOne(b, s.id, '2027-10-16', ctx())), { code: 'invalid', field: 'date' })
  assert.equal(ok(materializeOne(b, s.id, '2027-10-15', ctx())).task.due, '2027-10-15')
})
