import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Activity, BoardView, Task } from '../types.ts'
import { activityOf, heatLevel, heatOf, streakLine, tallyOf, weekdayLetters } from './activity-model.ts'

const OPEN = '2026-W48'

function card(id: string, over: Partial<Task> = {}): Task {
  return {
    id, title: id, notes: '', status: 'todo', order: 'V', cycle: OPEN, area: null, project: null, priority: 0,
    labels: [], estimate: null, due: null, remindAt: null, remindedAt: null, reminderMissed: false, subtasks: [],
    source: { kind: 'owner' }, sessions: [], createdAt: 'a', updatedAt: 'a', completedAt: null, ...over,
  }
}

function viewOf(tasks: readonly Task[]): BoardView {
  return {
    timeZone: 'Australia/Sydney', openCycle: OPEN, openRange: { start: '2026-11-23', end: '2026-11-29' },
    currentCycle: '2026-W49', needsClose: true, tasks, triage: 0, areas: [], labels: [], projects: [],
    today: '2026-11-30', next: null,
  }
}

/** 28 days that end on Monday 30 Nov 2026, the first a Tuesday. */
function days(done: (i: number) => number = () => 0): Activity['days'] {
  return Array.from({ length: 28 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 10, 3 + i)).toISOString().slice(0, 10)
    return { date: d, done: done(i) }
  })
}

test('crit. 5.2: done and canceled are the cards of the cycle that closes, nothing of another cycle', () => {
  const view = viewOf([
    card('d1', { status: 'done' }),
    card('d2', { status: 'done' }),
    card('c1', { status: 'canceled' }),
    card('t1', { status: 'todo' }),
    card('older', { status: 'done', cycle: '2026-W47' }),
    card('newer', { status: 'canceled', cycle: '2026-W49' }),
  ])
  assert.deepEqual(tallyOf(view), { done: 2, canceled: 1 })
})

test('the heatmap levels: none is 0, then 1, 2, and 3 for three or more', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 40].map(heatLevel), [0, 1, 2, 3, 3, 3])
  assert.deepEqual([-1, Number.NaN, 1.5].map(heatLevel), [0, 0, 1])
})

test('crit. 5.2: the heatmap is the 28 days day by day, oldest first, today marked as the last', () => {
  const cells = heatOf(days((i) => i % 4), '2026-11-30')
  assert.equal(cells.length, 28)
  assert.deepEqual(cells[0], { date: '2026-11-03', done: 0, level: 0, isToday: false })
  assert.deepEqual(cells[3], { date: '2026-11-06', done: 3, level: 3, isToday: false })
  assert.deepEqual(cells.at(-1), { date: '2026-11-30', done: 3, level: 3, isToday: true })
  assert.equal(cells.filter((c) => c.isToday).length, 1)
})

test('the letters over the heatmap follow its first week: a grid that starts on Tuesday starts with T', () => {
  assert.deepEqual(weekdayLetters(days()), ['T', 'W', 'T', 'F', 'S', 'S', 'M'])
  assert.deepEqual(weekdayLetters([]), [])
})

test('the streak in words: one day, several, none', () => {
  assert.deepEqual([0, 1, 12].map(streakLine), ['days', 'day', 'days'])
})

test('GET /activity is checked at the edge: what is not days and a streak reads as nothing', () => {
  const good: Activity = { days: days((i) => i), streak: 4 }
  assert.deepEqual(activityOf(good), good)
  for (const bad of [null, 'x', {}, { days: [], streak: -1 }, { days: [{ date: 3, done: 1 }], streak: 0 }, { days: [{ date: '2026-11-03', done: 'many' }], streak: 0 }, { days: 'x', streak: 0 }]) {
    assert.equal(activityOf(bad), undefined, JSON.stringify(bad))
  }
})
