import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actionOf, clockOf, FOCUS_MS, isRunning, pause, press, remainingMs, resume, startFocus } from './focus-model.ts'

const T0 = 1_000_000
const MINUTE = 60_000

test('focus counts down 25 minutes from the moment it starts (crit. 3.4)', () => {
  assert.equal(FOCUS_MS, 25 * MINUTE)
  const state = startFocus(T0)
  assert.equal(isRunning(state), true, 'it runs by itself')
  assert.equal(remainingMs(state, T0), FOCUS_MS)
  assert.equal(remainingMs(state, T0 + MINUTE), 24 * MINUTE)
  assert.equal(remainingMs(state, T0 + 10 * MINUTE + 30_000), 14 * MINUTE + 30_000)
})

test('paused, the countdown stands still; resumed, it goes on from where it stopped (crit. 3.4)', () => {
  const paused = pause(startFocus(T0), T0 + 5 * MINUTE)
  assert.equal(isRunning(paused), false)
  assert.equal(remainingMs(paused, T0 + 5 * MINUTE), 20 * MINUTE)
  assert.equal(remainingMs(paused, T0 + 60 * MINUTE), 20 * MINUTE, 'time passing while paused does not count')

  const resumed = resume(paused, T0 + 60 * MINUTE)
  assert.equal(isRunning(resumed), true)
  assert.equal(remainingMs(resumed, T0 + 61 * MINUTE), 19 * MINUTE)
})

test('several pauses add up, and pausing or resuming twice changes nothing', () => {
  const once = pause(startFocus(T0), T0 + MINUTE)
  assert.equal(pause(once, T0 + 9 * MINUTE), once, 'pausing a paused focus is the same state')
  const again = resume(once, T0 + 2 * MINUTE)
  assert.equal(resume(again, T0 + 3 * MINUTE), again, 'resuming a running focus is the same state')
  const twice = pause(again, T0 + 4 * MINUTE)
  // Ran 1 minute, then 2 more: 22 left.
  assert.equal(remainingMs(twice, T0 + 30 * MINUTE), 22 * MINUTE)
})

test('the end is 0 and never negative, running or paused (crit. 3.4)', () => {
  const state = startFocus(T0)
  assert.equal(remainingMs(state, T0 + FOCUS_MS), 0)
  assert.equal(remainingMs(state, T0 + FOCUS_MS + 5 * MINUTE), 0)
  const late = pause(state, T0 + FOCUS_MS + MINUTE)
  assert.equal(remainingMs(late, T0 + FOCUS_MS + 2 * MINUTE), 0)
  assert.equal(resume(late, T0 + FOCUS_MS + 3 * MINUTE), late, 'an ended focus does not resume')
})

test('a clock that goes back never shows more than was left', () => {
  const state = startFocus(T0)
  assert.equal(remainingMs(state, T0 - MINUTE), FOCUS_MS)
  assert.equal(remainingMs(pause(state, T0 - MINUTE), T0), FOCUS_MS)
})

test('pausing and resuming return new states and leave the old one as it was', () => {
  const state = startFocus(T0)
  const before = { ...state }
  pause(state, T0 + MINUTE)
  assert.deepEqual(state, before)
  const paused = pause(state, T0 + MINUTE)
  const pausedBefore = { ...paused }
  resume(paused, T0 + 2 * MINUTE)
  assert.deepEqual(paused, pausedBefore)
})

test('the clock reads mm:ss, rounding a part second up so it shows 00:00 only at the end', () => {
  assert.equal(clockOf(FOCUS_MS), '25:00')
  assert.equal(clockOf(FOCUS_MS - 1), '25:00')
  assert.equal(clockOf(FOCUS_MS - 1_000), '24:59')
  assert.equal(clockOf(61_000), '01:01')
  assert.equal(clockOf(1), '00:01')
  assert.equal(clockOf(0), '00:00')
  assert.equal(clockOf(-5), '00:00')
})

test('crit. 3.4: the one button pauses a running focus, resumes a paused one, and restarts an ended one', () => {
  const running = startFocus(T0)
  assert.equal(actionOf(running, T0 + MINUTE), 'pause')
  const paused = press(running, T0 + MINUTE)
  assert.equal(isRunning(paused), false)
  assert.equal(actionOf(paused, T0 + 2 * MINUTE), 'resume')
  const resumed = press(paused, T0 + 2 * MINUTE)
  assert.equal(remainingMs(resumed, T0 + 2 * MINUTE), 24 * MINUTE)
  const end = T0 + FOCUS_MS + 5 * MINUTE
  assert.equal(actionOf(running, end), 'restart', 'time is up')
  const again = press(running, end)
  assert.equal(remainingMs(again, end), FOCUS_MS, 'a new 25 minutes, running')
  assert.equal(isRunning(again), true)
})
