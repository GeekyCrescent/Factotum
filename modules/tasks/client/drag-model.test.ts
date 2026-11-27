import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Task } from '../types.ts'
import {
  landingOf,
  liftScaleAt,
  liftTransform,
  liveDrag,
  moveOf,
  sampled,
  shiftStyleOf,
  tiltOf,
  TILT_PER_PX,
  velocityOf,
  type Dragging,
} from './drag-model.ts'
import { LIFT_SCALE, MAX_TILT_DEG, MS } from './motion.ts'
import { columnsOf } from './model.ts'

function card(id: string, over: Partial<Task> = {}): Task {
  return {
    id, title: id, notes: '', status: 'todo', order: 'V', cycle: '2026-W48', area: null, project: null, priority: 0,
    labels: [], estimate: null, due: null, remindAt: null, remindedAt: null, reminderMissed: false, subtasks: [],
    source: { kind: 'owner' }, sessions: [], createdAt: 'a', updatedAt: 'a', completedAt: null, ...over,
  }
}

// --- The tilt: the horizontal speed of the last two frames (crit. 2.7) -------------------------

test('sampled keeps the last three x, one per frame, in a new array (crit. 2.7)', () => {
  const was = [1, 2, 3] as const
  const now = sampled(was, 4)
  assert.deepEqual(now, [2, 3, 4])
  assert.deepEqual(was, [1, 2, 3])
  assert.deepEqual(sampled([], 7), [7])
})

test('velocityOf is the mean of the last two frame-to-frame moves (crit. 2.7)', () => {
  assert.equal(velocityOf([0, 10, 30]), 15)
  assert.equal(velocityOf([30, 10, 0]), -15)
  // One move only: that move. None: still.
  assert.equal(velocityOf([0, 8]), 8)
  assert.equal(velocityOf([5]), 0)
  assert.equal(velocityOf([]), 0)
})

test('tiltOf leans with the speed, up to ±MAX_TILT_DEG and no further (crit. 2.7)', () => {
  assert.equal(tiltOf(0), 0)
  assert.equal(tiltOf(4), 4 * TILT_PER_PX)
  assert.equal(tiltOf(-4), -4 * TILT_PER_PX)
  assert.equal(tiltOf(1_000), MAX_TILT_DEG)
  assert.equal(tiltOf(-1_000), -MAX_TILT_DEG)
  assert.equal(MAX_TILT_DEG, 2)
})

test('liftScaleAt grows from 1 to LIFT_SCALE in MS.lift, and stays there (crit. 2.7)', () => {
  assert.equal(liftScaleAt(0), 1)
  const half = liftScaleAt(MS.lift / 2)
  assert.ok(half > 1 && half < LIFT_SCALE)
  assert.equal(liftScaleAt(MS.lift), LIFT_SCALE)
  assert.equal(liftScaleAt(MS.lift * 10), LIFT_SCALE)
  assert.equal(liftScaleAt(-5), 1)
})

test('liftTransform is translate, then rotate, then scale (crit. 2.7)', () => {
  assert.equal(liftTransform(12, -3, 1.5, 1.02), 'translate(12px, -3px) rotate(1.5deg) scale(1.02)')
})

// --- The gap in the destination (crit. 2.7, design D5) -----------------------------------------

test('shiftStyleOf puts the shift and its transition, the duration set from JS (crit. 2.7)', () => {
  assert.equal(
    shiftStyleOf(64, 360, 'ease-out'),
    '--t-shift: 64px; transition: transform 360ms ease-out, opacity var(--dur-fade)',
  )
})

test('liveDrag: a drag in flight stays while its card is hidden, and goes the frame it shows (crit. 1.6c)', () => {
  const drag: Dragging = { id: 'a', drop: { status: 'todo', index: 1 }, landing: true }
  assert.equal(liveDrag(drag, () => true), drag)
  assert.equal(liveDrag(drag, () => false), undefined)
  const held = { id: 'a', drop: undefined }
  assert.equal(liveDrag(held, () => false), held)
  assert.equal(liveDrag(undefined, () => true), undefined)
  // Going home after Escape: never hidden, kept until the copy is back.
  const home: Dragging = { id: 'a', drop: undefined, landing: true, home: true }
  assert.equal(liveDrag(home, () => false), home)
})

// --- Where the copy lands (crit. 1.6b) ---------------------------------------------------------

test('landingOf: on the line, in another column (crit. 1.6b)', () => {
  const line = { left: 300, top: 401, height: 2 }
  assert.deepEqual(landingOf(line, { top: 100, height: 60 }, false, 12), { left: 300, top: 402 })
})

test('landingOf: in its own column below where it was, the place moves up as its gap closes (crit. 1.6b)', () => {
  const line = { left: 20, top: 401, height: 2 }
  assert.deepEqual(landingOf(line, { top: 100, height: 60 }, true, 12), { left: 20, top: 402 - 72 })
})

test('landingOf: in its own column above where it was, nothing above it moves (crit. 1.6b)', () => {
  const line = { left: 20, top: 101, height: 2 }
  assert.deepEqual(landingOf(line, { top: 300, height: 60 }, true, 12), { left: 20, top: 102 })
})

// --- What the drop sends ------------------------------------------------------------------------

test('moveOf: a move in front of the card it lands before, from its column', () => {
  const shown = [card('a'), card('b'), card('c', { status: 'blocked' })]
  const move = moveOf(shown, columnsOf(shown), 'a', { status: 'blocked', index: 0 })
  assert.deepEqual(move, { from: 'todo', path: 'tasks/a/move', body: { status: 'blocked', before: 'c' } })
})

test('moveOf: a reorder in its own column leaves itself out of the neighbours (crit. 1.6b)', () => {
  const shown = [card('a'), card('b'), card('c')]
  assert.deepEqual(moveOf(shown, columnsOf(shown), 'a', { status: 'todo', index: 2 })?.body, { status: 'todo', after: 'c' })
})

test('moveOf: nothing for the place it holds, an unknown card, or a Triage card', () => {
  const shown = [card('a'), card('b'), card('t', { status: 'triage' })]
  const columns = columnsOf(shown)
  assert.equal(moveOf(shown, columns, 'a', { status: 'todo', index: 0 }), undefined)
  assert.equal(moveOf(shown, columns, 'zz', { status: 'todo', index: 0 }), undefined)
  assert.equal(moveOf(shown, columns, 't', { status: 'todo', index: 0 }), undefined)
})

test('moveOf: an id with a slash is encoded in the path', () => {
  const shown = [card('a/b')]
  assert.equal(moveOf(shown, columnsOf(shown), 'a/b', { status: 'done', index: 0 })?.path, 'tasks/a%2Fb/move')
})
