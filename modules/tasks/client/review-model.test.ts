import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BoardView, Task } from '../types.ts'
import {
  allLine, carriedOf, closeOutcomeOf, decide, decideAll, decidedLine, decisionOf, DIRECTION_OF, focusAfter, isDeferred, liveOf, movesOf, remaining, reviewOf, routeOf,
  stackCommandOf, stillCarried, undo,
} from './review-model.ts'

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
const PAGE = { tag: 'BODY', editable: false, inDialog: false, inWidget: false }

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
  assert.equal(stackCommandOf('ArrowRight', NO_MODS, { ...PAGE, inWidget: true }), undefined, 'a menu, a slider, a tab list keep their arrows')
})

test('crit. 5.6: what the close does with its answer — done, closed elsewhere (409), or kept to retry', () => {
  assert.equal(closeOutcomeOf({ ok: true, value: {}, read: true }), 'closed')
  assert.equal(closeOutcomeOf({ ok: true, value: {}, read: false }), 'closed')
  assert.equal(closeOutcomeOf({ ok: false, status: 409, message: 'already closed' }), 'elsewhere')
  assert.equal(closeOutcomeOf({ ok: false, status: 400, message: 'bad' }), 'retry')
  assert.equal(closeOutcomeOf({ ok: false, status: 500, message: 'boom' }), 'retry')
  assert.equal(closeOutcomeOf({ ok: false, status: 0, message: 'Failed to fetch' }), 'retry', 'no answer is not a 409')
})

test('crit. 5.1: to the review with a close pending, on the board, not deferred and nothing in flight; back once nothing is to close', () => {
  const at = { needsClose: true, onBoard: true, reviewing: false, deferred: false, hasPending: false }
  assert.equal(routeOf(at), 'review')
  assert.equal(routeOf({ ...at, deferred: true }), undefined, '«Later» for this cycle')
  assert.equal(routeOf({ ...at, hasPending: true }), undefined, 'a Complete still to go out flies first')
  assert.equal(routeOf({ ...at, onBoard: false }), undefined, 'a card, a sheet or another page is open')
  assert.equal(routeOf({ ...at, needsClose: undefined }), undefined, 'the board is not read yet')
  const reviewing = { ...at, onBoard: false, reviewing: true }
  assert.equal(routeOf(reviewing), undefined, 'already there')
  assert.equal(routeOf({ ...reviewing, needsClose: false }), 'board')
  assert.equal(routeOf({ ...at, needsClose: false }), undefined, 'nothing to close, and on the board already')
})

test('crit. 5.4: a carried card done on another device leaves the stack; the rest keep the order the review opened with', () => {
  const frozen = [card('a', { status: 'in_progress' }), card('b'), card('c', { status: 'blocked' })]
  const live = carriedOf(viewOf([card('c', { status: 'blocked', title: 'C renamed' }), card('a', { status: 'done' }), card('b'), card('new')]), TODAY)
  const still = stillCarried(frozen, live)
  assert.deepEqual(ids(still), ['b', 'c'])
  assert.equal(still[1]?.title, 'C renamed', 'the live card, not the copy of the open')
  assert.equal(stillCarried(frozen, frozen).length, 3)
})

test('crit. 5.4: the decisions follow the stack — a card gone takes its decision with it, and a step left empty goes', () => {
  const s = decide(decideAll(decide(reviewOf(['a', 'b', 'c']), 'a', 'cancel'), 'backlog'), 'x', 'next')
  const live = liveOf(s, ['b', 'c'])
  assert.deepEqual(live, { ids: ['b', 'c'], steps: [[['b', 'backlog'], ['c', 'backlog']]] })
  assert.equal(liveOf(s, ['a', 'b', 'c']), s, 'nothing gone: the same state')
  assert.deepEqual(s.ids, ['a', 'b', 'c'], 'the state it got is untouched')
})

test('crit. 5.4: what a screen reader hears after a decision: the card, where it went, and the next', () => {
  assert.equal(decidedLine('Pay rent', 'next', 'W49', 'Call bank'), 'Pay rent to W49. Next: Call bank')
  assert.equal(decidedLine('Pay rent', 'backlog', 'W49', undefined), 'Pay rent to Backlog. Every card is decided')
  assert.equal(decidedLine('Pay rent', 'cancel', 'W49', 'Call bank'), 'Pay rent canceled. Next: Call bank')
  assert.equal(allLine(3, 'next', 'W49'), '3 cards to W49. Every card is decided')
  assert.equal(allLine(1, 'backlog', 'W49'), '1 card to Backlog. Every card is decided')
})

test('crit. 5.4: where the focus goes after a step: Close when none is left, the same way’s button, or the stack’s title', () => {
  assert.equal(focusAfter(0, 'next'), 'close')
  assert.equal(focusAfter(0, 'other'), 'close')
  assert.equal(focusAfter(2, 'backlog'), 'backlog')
  assert.equal(focusAfter(2, 'other'), 'heading')
})

test('calendario crit. 4.5: an open occurrence is not on the stack — it goes on to the new cycle by itself', () => {
  const view = viewOf([
    card('pills', { occurrence: { series: 's1', date: TODAY } }),
    card('gym', { status: 'in_progress', occurrence: { series: 's2', date: '2026-11-29' } }),
    card('essay'),
  ])
  assert.deepEqual(ids(carriedOf(view, TODAY)), ['essay'])
})
