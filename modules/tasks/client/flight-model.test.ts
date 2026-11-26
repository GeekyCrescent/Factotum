import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AFTER_FRAMES,
  confirm,
  expire,
  fail,
  flightsKey,
  hasPendingEffects,
  hide,
  inFlightFrom,
  isHidden,
  land,
  pendingKey,
  settled,
  stepOf,
  type Flight,
  type PendingEffect,
  type Source,
} from './flight-model.ts'
import { FLIGHT_GUARD_MS } from './motion.ts'

const T0 = 1_000_000
const flight = (id: string, source: Source, since = T0): Flight => ({ id, source, since, confirmed: false, landed: false })
const none: readonly Flight[] = []

test('hide: a card in flight is hidden from EVERY list, not only the one it leaves — the read that lands mid-flight puts it in its destination, and that would be two cards (crit. 1.6c, 1.8)', () => {
  const flights = hide(hide(none, flight('a', 'todo')), flight('b', 'triage'))
  assert.equal(isHidden(flights, 'a', 'todo'), true)
  assert.equal(isHidden(flights, 'a', 'done'), true)
  assert.equal(isHidden(flights, 'b', 'triage'), true)
  assert.equal(isHidden(flights, 'b', 'todo'), true)
  assert.equal(isHidden(flights, 'c', 'todo'), false)
})

test('hide: the same card again replaces its flight instead of stacking a second', () => {
  const flights = hide(hide(none, flight('a', 'todo', T0)), flight('a', 'todo', T0 + 5))
  assert.equal(flights.length, 1)
  assert.equal(flights[0]?.since, T0 + 5)
})

test('no function changes the list it is given', () => {
  const start = Object.freeze([Object.freeze(flight('a', 'todo'))])
  confirm(start, 'a')
  land(start, 'a')
  fail(start, 'a')
  settled(start)
  expire(start, T0 + FLIGHT_GUARD_MS + 1)
  hide(start, flight('b', 'done'))
  assert.deepEqual(start, [flight('a', 'todo')])
})

for (const source of ['in_progress', 'triage'] as const) {
  test(`confirmed but not landed does NOT let go — no two cards while the copy flies (crit. 1.6c, ${source})`, () => {
    const flights = settled(confirm(hide(none, flight('a', source)), 'a'))
    assert.equal(isHidden(flights, 'a', source), true)
  })

  test(`landed but not confirmed does NOT let go — the old state is never shown (crit. 1.6c, ${source})`, () => {
    const flights = settled(land(hide(none, flight('a', source)), 'a'))
    assert.equal(isHidden(flights, 'a', source), true)
  })

  test(`both let go, in either order (crit. 1.6c, ${source})`, () => {
    const start = hide(none, flight('a', source))
    assert.deepEqual(settled(land(confirm(start, 'a'), 'a')), [])
    assert.deepEqual(settled(confirm(land(start, 'a'), 'a')), [])
  })

  test(`fail lets go at once, landed or not, so the card comes back (crit. 1.5, ${source})`, () => {
    const start = hide(none, flight('a', source))
    assert.equal(isHidden(fail(start, 'a'), 'a', source), false)
    assert.equal(isHidden(fail(land(start, 'a'), 'a'), 'a', source), false)
  })
}

test('confirm, land and fail touch only the card they name', () => {
  const start = hide(hide(none, flight('a', 'todo')), flight('b', 'todo'))
  const after = settled(land(confirm(start, 'a'), 'a'))
  assert.deepEqual(after, [flight('b', 'todo')])
  assert.deepEqual(fail(start, 'a'), [flight('b', 'todo')])
  assert.deepEqual(confirm(start, 'zzz'), start)
})

test('a reorder in the same column lets go exactly like a change of column: never at the guard (crit. 1.6b)', () => {
  // The card leaves `todo` and lands in `todo`: the source is all the model knows, and all it needs.
  const reorder = hide(none, flight('a', 'todo'))
  const landedAndConfirmed = settled(confirm(land(reorder, 'a'), 'a'))
  assert.equal(isHidden(landedAndConfirmed, 'a', 'todo'), false)
  assert.deepEqual(expire(reorder, T0 + 1), reorder, 'nothing about a reorder waits for the 10 s')
})

test('a read in the middle of the flight does not let it go: only confirm + land, fail or the guard do (crit. 1.6)', () => {
  // A read is NOT an input of the model: whatever view arrives, the flight is still there until one of
  // the four things that let go of it happens. settled() and expire() before the guard keep it.
  let flights = hide(none, flight('a', 'todo'))
  for (let read = 0; read < 3; read += 1) flights = expire(settled(flights), T0 + 400 * read)
  assert.equal(isHidden(flights, 'a', 'todo'), true)
})

test(`expire lets go of a flight older than FLIGHT_GUARD_MS (${FLIGHT_GUARD_MS} ms), and of nothing younger`, () => {
  const flights = hide(hide(none, flight('old', 'todo', T0)), flight('young', 'todo', T0 + 5_000))
  assert.equal(FLIGHT_GUARD_MS, 10_000)
  assert.deepEqual(expire(flights, T0 + FLIGHT_GUARD_MS), flights)
  assert.deepEqual(expire(flights, T0 + FLIGHT_GUARD_MS + 1), [flight('young', 'todo', T0 + 5_000)])
})

test('inFlightFrom: the desk keeps the Triage column while a card from it flies, and drops it once the flight lets go (crit. 1.8)', () => {
  const flying = hide(hide(none, flight('a', 'triage')), flight('b', 'todo'))
  assert.equal(inFlightFrom(flying, 'triage'), true)
  assert.equal(inFlightFrom(flying, 'backlog'), false)
  assert.equal(inFlightFrom(settled(land(confirm(flying, 'a'), 'a')), 'triage'), false)
  assert.equal(inFlightFrom(none, 'triage'), false)
})

const complete: PendingEffect = { kind: 'complete', id: 'a', status: 'in_progress' }

test('stepOf: on the phone with the wrong tab, switch to the card\'s tab first (crit. 1.4)', () => {
  assert.deepEqual(stepOf(complete, false, 'todo', 0), { kind: 'switch-tab', to: 'in_progress' })
})

test('stepOf: mounted in a column, animate — on the phone or on the desk', () => {
  assert.deepEqual(stepOf(complete, true, 'in_progress', 0), { kind: 'animate' })
  assert.deepEqual(stepOf(complete, true, undefined, 2), { kind: 'animate' })
})

test('stepOf: not mounted yet, wait; after AFTER_FRAMES, send with no animation (crit. 1.4)', () => {
  assert.equal(AFTER_FRAMES, 3)
  for (const frames of [0, 1, 2]) assert.deepEqual(stepOf(complete, false, undefined, frames), { kind: 'wait' })
  assert.deepEqual(stepOf(complete, false, undefined, 3), { kind: 'send-plain' })
  assert.deepEqual(stepOf(complete, false, 'in_progress', 3), { kind: 'send-plain' })
})

test('stepOf: the 3 frames run whatever the body is — the view, the focus or the review never mount the card (crit. 1.4)', () => {
  // None of those bodies has `[data-columns]`, so for `after()` the card is never mounted; and on the
  // phone the tab can stay wrong if the switch never paints columns. The cap still sends it.
  for (const body of ['task view', 'focus', 'review']) {
    for (const tab of [undefined, 'todo', 'in_progress'] as const) {
      const steps = [0, 1, 2, 3].map((frames) => stepOf(complete, false, tab, frames).kind)
      assert.equal(steps.at(-1), 'send-plain', `${body}, tab ${tab ?? 'desk'}`)
      assert.ok(steps.slice(0, -1).every((kind) => kind !== 'send-plain' && kind !== 'animate'), `${body}: ${steps.join()}`)
    }
  }
})

test('hasPendingEffects: the review waits while a Complete is still to go out, never longer (crit. 5.1)', () => {
  assert.equal(hasPendingEffects([]), false)
  assert.equal(hasPendingEffects([complete]), true)
})

test('flightsKey: marking a flight confirmed or landed hides nothing new, so the lists need not paint again (design D1)', () => {
  const one = hide(none, flight('a', 'todo'))
  assert.equal(flightsKey(confirm(one, 'a')), flightsKey(one))
  assert.equal(flightsKey(land(one, 'a')), flightsKey(one))
  assert.notEqual(flightsKey(hide(one, flight('b', 'todo'))), flightsKey(one))
  assert.notEqual(flightsKey(fail(one, 'a')), flightsKey(one))
  assert.notEqual(flightsKey(hide(none, flight('a', 'triage'))), flightsKey(one), 'the source counts: inFlightFrom reads it')
})

test('pendingKey: a frame that only counts does not change the pending effects; adding or sending one does (crit. 1.4)', () => {
  const a: PendingEffect = { kind: 'complete', id: 'a', status: 'todo' }
  const b: PendingEffect = { kind: 'complete', id: 'b', status: 'blocked' }
  assert.equal(pendingKey([a]), pendingKey([{ ...a }]))
  assert.notEqual(pendingKey([a, b]), pendingKey([a]))
  assert.notEqual(pendingKey([]), pendingKey([a]))
})
