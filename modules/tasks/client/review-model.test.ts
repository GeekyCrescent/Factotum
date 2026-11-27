import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BoardView, Task } from '../types.ts'
import { carriedOf, closeOutcomeOf, decide, decideAll, decisionOf, DIRECTION_OF, isDeferred, movesOf, remaining, reviewOf, stackCommandOf, undo } from './review-model.ts'

const TODAY = '2026-11-30' // a Monday
const OPEN = '2026-W48'

function card(id: string, over: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    notes: '',
    status: 'todo',
    order: 'V',
    cycle: OPEN,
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

function viewOf(tasks: readonly Task[]): BoardView {
  return {
    timeZone: 'Australia/Sydney',
    openCycle: OPEN,
    openRange: { start: '2026-11-23', end: '2026-11-29' },
    currentCycle: '2026-W49',
    needsClose: true,
    tasks,
    triage: 0,
    areas: [],
    labels: [],
    projects: [],
    today: TODAY,
    next: null,
  }
}

const ids = (tasks: readonly Task[]): readonly string[] => tasks.map((task) => task.id)

test('crit. 5.4: the carried cards come In progress, Todo, Blocked, each in its board order', () => {
  const view = viewOf([
    card('blocked', { status: 'blocked' }),
    card('todo-b', { order: 'b' }),
    card('todo-a', { order: 'a' }),
    card('doing', { status: 'in_progress' }),
    card('backlog', { status: 'backlog' }),
    card('done', { status: 'done' }),
    card('canceled', { status: 'canceled' }),
    card('other-cycle', { cycle: '2026-W47' }),
    card('no-cycle', { cycle: null }),
  ])
  assert.deepEqual(ids(carriedOf(view, TODAY)), ['doing', 'todo-a', 'todo-b', 'blocked'])
})

test('crit. 4.7: a snoozed card is not on the stack; one back today is', () => {
  const view = viewOf([card('snoozed', { snoozedUntil: '2026-12-02' }), card('back', { snoozedUntil: TODAY })])
  assert.deepEqual(ids(carriedOf(view, TODAY)), ['back'])
})

test('crit. 5.4: deciding takes the card off what remains, and never touches the state it got', () => {
  const start = reviewOf(['a', 'b', 'c'])
  const one = decide(start, 'a', 'cancel')
  assert.deepEqual(remaining(one), ['b', 'c'])
  assert.deepEqual(remaining(start), ['a', 'b', 'c'], 'the old state is as it was')
  assert.deepEqual(movesOf(decide(one, 'b', 'backlog')), { a: 'cancel', b: 'backlog' })
})

test('crit. 5.6: the moves leave out next, the default', () => {
  const all = decide(decide(decide(reviewOf(['a', 'b', 'c']), 'a', 'next'), 'b', 'backlog'), 'c', 'next')
  assert.deepEqual(remaining(all), [])
  assert.deepEqual(movesOf(all), { b: 'backlog' })
})

test('crit. 5.4: deciding a card already decided, or not on the stack, changes nothing', () => {
  const one = decide(reviewOf(['a', 'b']), 'a', 'backlog')
  assert.equal(decide(one, 'a', 'cancel'), one)
  assert.equal(decide(one, 'zzz', 'cancel'), one)
})

test('crit. 5.4: z undoes the last decision only, and puts the card back on top', () => {
  const two = decide(decide(reviewOf(['a', 'b', 'c']), 'a', 'cancel'), 'b', 'backlog')
  const back = undo(two)
  assert.deepEqual(remaining(back), ['b', 'c'])
  assert.deepEqual(movesOf(back), { a: 'cancel' })
  assert.deepEqual(remaining(undo(back)), ['a', 'b', 'c'])
})

test('crit. 5.4: undo with nothing decided changes nothing', () => {
  const start = reviewOf(['a'])
  assert.equal(undo(start), start)
})

test('crit. 5.5: All to … decides every card that remains at once, and leaves the ones decided alone', () => {
  const one = decide(reviewOf(['a', 'b', 'c']), 'a', 'cancel')
  const all = decideAll(one, 'backlog')
  assert.deepEqual(remaining(all), [])
  assert.deepEqual(movesOf(all), { a: 'cancel', b: 'backlog', c: 'backlog' })
  assert.deepEqual(movesOf(decideAll(one, 'next')), { a: 'cancel' })
})

test('crit. 5.5: undo after All to … takes back the whole batch', () => {
  const one = decide(reviewOf(['a', 'b', 'c']), 'a', 'cancel')
  const back = undo(decideAll(one, 'backlog'))
  assert.deepEqual(remaining(back), ['b', 'c'])
  assert.deepEqual(movesOf(back), { a: 'cancel' })
})

test('crit. 5.5: All to … with nothing left changes nothing', () => {
  const done = decideAll(reviewOf(['a']), 'next')
  assert.equal(decideAll(done, 'cancel'), done)
})

test('crit. 5.1: Later is deferred only for the cycle it was stored for', () => {
  assert.equal(isDeferred(null, OPEN), false, 'nothing stored: a new browser session')
  assert.equal(isDeferred('2026-W47', OPEN), false, 'stored for another cycle')
  assert.equal(isDeferred(OPEN, OPEN), true)
})

test('crit. 5.4: right is the next cycle, up is Backlog, left is Cancel — and back again', () => {
  assert.deepEqual(DIRECTION_OF, { next: 'right', backlog: 'up', cancel: 'left' })
  assert.deepEqual([decisionOf('right'), decisionOf('up'), decisionOf('left')], ['next', 'backlog', 'cancel'])
})

const NO_MODS = { meta: false, ctrl: false, alt: false, shift: false }
const PAGE = { tag: 'BODY', editable: false, inDialog: false }

test('crit. 5.4: → ↑ ← decide the top card and z undoes, with no modifier and not in a field', () => {
  assert.deepEqual(stackCommandOf('ArrowRight', NO_MODS, PAGE), { kind: 'decide', decision: 'next' })
  assert.deepEqual(stackCommandOf('ArrowUp', NO_MODS, { ...PAGE, tag: 'BUTTON' }), { kind: 'decide', decision: 'backlog' })
  assert.deepEqual(stackCommandOf('ArrowLeft', NO_MODS, PAGE), { kind: 'decide', decision: 'cancel' })
  assert.deepEqual(stackCommandOf('z', NO_MODS, PAGE), { kind: 'undo' })
  assert.deepEqual(stackCommandOf('Z', NO_MODS, PAGE), { kind: 'undo' })
  assert.equal(stackCommandOf('ArrowDown', NO_MODS, PAGE), undefined, 'down is no decision')
  assert.equal(stackCommandOf('x', NO_MODS, PAGE), undefined)
})

test('crit. 5.4: a key with a modifier, in a field or under a dialog is not the stack\'s', () => {
  for (const mod of ['meta', 'ctrl', 'alt', 'shift'] as const) assert.equal(stackCommandOf('ArrowRight', { ...NO_MODS, [mod]: true }, PAGE), undefined, mod)
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(stackCommandOf('z', NO_MODS, { ...PAGE, tag }), undefined, tag)
  assert.equal(stackCommandOf('ArrowLeft', NO_MODS, { ...PAGE, editable: true }), undefined)
  assert.equal(stackCommandOf('ArrowLeft', NO_MODS, { ...PAGE, inDialog: true }), undefined)
})

test('crit. 5.6: what the close does with its answer — done, closed elsewhere (409), or kept to retry', () => {
  assert.equal(closeOutcomeOf({ ok: true, value: {}, read: true }), 'closed')
  assert.equal(closeOutcomeOf({ ok: true, value: {}, read: false }), 'closed')
  assert.equal(closeOutcomeOf({ ok: false, status: 409, message: 'already closed' }), 'elsewhere')
  assert.equal(closeOutcomeOf({ ok: false, status: 400, message: 'bad' }), 'retry')
  assert.equal(closeOutcomeOf({ ok: false, status: 500, message: 'boom' }), 'retry')
  assert.equal(closeOutcomeOf({ ok: false, status: 0, message: 'Failed to fetch' }), 'retry', 'no answer is not a 409')
})
