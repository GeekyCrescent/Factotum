import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BoardView, NextResult, Task } from '../types.ts'
import { isOpen } from './status-model.ts'
import { answeredToday, todayDealAt, todayLane } from './today-model.ts'

const ZONE = 'Australia/Sydney'

function card(id: string, over: Partial<Task> = {}): Task {
  return {
    id,
    title: `Card ${id}`,
    notes: '',
    status: 'todo',
    order: 'V',
    cycle: '2026-W42',
    area: null,
    project: null,
    priority: 0,
    labels: [],
    estimate: null,
    due: null,
    remindAt: null,
    remindedAt: null,
    reminderMissed: false,
    subtasks: [],
    source: { kind: 'owner' },
    sessions: [],
    createdAt: 'a',
    updatedAt: 'a',
    completedAt: null,
    ...over,
  }
}

function view(tasks: readonly Task[], next: NextResult | null, today = '2026-10-14'): BoardView {
  return {
    timeZone: ZONE,
    openCycle: '2026-W42',
    openRange: { start: '2026-10-12', end: '2026-10-18' },
    currentCycle: '2026-W42',
    needsClose: false,
    tasks,
    triage: 0,
    areas: [],
    labels: [],
    projects: [],
    today,
    next,
  }
}

function answer(at: string, ids: readonly string[]): NextResult {
  return { at, items: ids.map((id) => ({ id, why: `why ${id}` })), note: '' }
}

const ids = (lane: readonly Task[]): readonly string[] => lane.map((t) => t.id)

test('crit. 3.1: an answer of today comes first, in its order; then what is due today', () => {
  const tasks = [card('a'), card('b'), card('due', { due: '2026-10-14' }), card('later', { due: '2026-10-15' })]
  // 10:00 in Sydney on the 14th.
  const lane = todayLane(view(tasks, answer('2026-10-13T23:00:00.000Z', ['b', 'a'])))
  assert.deepEqual(ids(lane), ['b', 'a', 'due'])
})

test('crit. 3.1: an answer of yesterday is not today\'s; only what is due today shows', () => {
  const tasks = [card('a'), card('due', { due: '2026-10-14' })]
  // 10:00 in Sydney on the 13th.
  assert.deepEqual(ids(todayLane(view(tasks, answer('2026-10-12T23:00:00.000Z', ['a'])))), ['due'])
  assert.deepEqual(ids(todayLane(view(tasks, null))), ['due'])
})

test('crit. 3.1: a card both suggested and due today shows once, where the answer put it', () => {
  const tasks = [card('due', { due: '2026-10-14' }), card('a')]
  const lane = todayLane(view(tasks, answer('2026-10-13T23:00:00.000Z', ['a', 'due', 'a'])))
  assert.deepEqual(ids(lane), ['a', 'due'])
})

test('crit. 3.1: only open cards — a finished one, one in Triage or one gone is left out', () => {
  const tasks = [
    card('done', { status: 'done' }),
    card('canceled', { status: 'canceled', due: '2026-10-14' }),
    card('tri', { status: 'triage', cycle: null, due: '2026-10-14' }),
    card('back', { status: 'backlog', cycle: null }),
    card('prog', { status: 'in_progress', due: '2026-10-14' }),
    card('stuck', { status: 'blocked' }),
  ]
  const lane = todayLane(view(tasks, answer('2026-10-13T23:00:00.000Z', ['done', 'gone', 'tri', 'back', 'stuck'])))
  assert.deepEqual(ids(lane), ['back', 'stuck', 'prog'])
})

test('crit. 3.1: the day of the answer is the board\'s zone, near midnight in Sydney', () => {
  const tasks = [card('a')]
  // 23:59 on the 13th in Sydney (AEDT, +11): still yesterday there, though the 13th in UTC too.
  assert.deepEqual(ids(todayLane(view(tasks, answer('2026-10-13T12:59:00.000Z', ['a'])))), [])
  // 00:01 on the 14th in Sydney, but still the 13th in UTC: today on the board.
  assert.deepEqual(ids(todayLane(view(tasks, answer('2026-10-13T13:01:00.000Z', ['a'])))), ['a'])
})

test('an answer whose time cannot be read is not today\'s, and does not throw', () => {
  const tasks = [card('a'), card('due', { due: '2026-10-14' })]
  assert.deepEqual(ids(todayLane(view(tasks, answer('not a date', ['a'])))), ['due'])
})

test('nothing suggested and nothing due: an empty lane', () => {
  assert.deepEqual(todayLane(view([card('a')], null)), [])
})

test('crit. 3.2: only an answer of today is dealt in Today; one of yesterday, or none, is not', () => {
  assert.equal(answeredToday(view([], answer('2026-10-13T23:00:00.000Z', ['a']))), true)
  assert.equal(answeredToday(view([], answer('2026-10-12T23:00:00.000Z', ['a']))), false)
  assert.equal(answeredToday(view([], null)), false)
})

test('crit. 3.2: Today deals an answer of today only while it is in view and has cards', () => {
  const at = '2026-10-13T23:00:00.000Z'
  const answered = view([card('a')], answer(at, ['a']))
  assert.equal(todayDealAt(answered, true, true), at)
  assert.equal(todayDealAt(answered, false, true), undefined, 'under the sheet, or with the tab hidden, nothing is dealt')
  assert.equal(todayDealAt(answered, true, false), undefined, 'no cards to deal')
  assert.equal(todayDealAt(view([card('a')], answer('2026-10-12T23:00:00.000Z', ['a'])), true, true), undefined, 'yesterday')
  assert.equal(todayDealAt(view([card('a')], null), true, true), undefined)
})

test('crit. 3.1: an open card is in Backlog, Todo, In progress or Blocked', () => {
  const open = (status: Task['status']): boolean => isOpen(card('x', { status }).status)
  assert.deepEqual(['backlog', 'todo', 'in_progress', 'blocked'].map((s) => open(s as Task['status'])), [true, true, true, true])
  assert.deepEqual(['triage', 'done', 'canceled'].map((s) => open(s as Task['status'])), [false, false, false])
})

test('crit. 4.2: a snoozed card is not in Today, suggested or due; one back today, or with no key, is', () => {
  const tasks = [
    card('later', { snoozedUntil: '2026-10-15' }),
    card('dueLater', { due: '2026-10-14', snoozedUntil: '2026-10-20' }),
    card('back', { snoozedUntil: '2026-10-14' }),
    card('plain'),
  ]
  const lane = todayLane(view(tasks, answer('2026-10-13T23:00:00.000Z', ['later', 'back', 'plain'])))
  assert.deepEqual(ids(lane), ['back', 'plain'])
})

test('calendario crit. 4.4: today’s occurrence of each series shows once, also suggested by What’s next; the overdue one does not', () => {
  const today = card('pills-14', { due: '2026-10-14', occurrence: { series: 'pills', date: '2026-10-14' } })
  const overdue = card('pills-13', { due: '2026-10-13', occurrence: { series: 'pills', date: '2026-10-13' } })
  const gym = card('gym-14', { due: '2026-10-14', occurrence: { series: 'gym', date: '2026-10-14' } })
  const next: NextResult = { at: '2026-10-13T23:30:00Z', items: [{ id: 'pills-14', why: 'due today' }], note: '' }
  assert.deepEqual(ids(todayLane(view([overdue, today, gym], next))), ['pills-14', 'gym-14'])
})
