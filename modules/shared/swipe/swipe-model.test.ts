import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AXIS_SLOP_PX, axisOf, EDGE_GUARD_PX, fromEdge, outcomeOf, progressOf, RUBBER_FROM, RUBBER_PAST, rubber, type Direction } from './swipe-model.ts'

const WIDTH = 400
const THRESHOLD = 0.35
/** 35 % of 400 px: where the gesture crosses. */
const CROSS = WIDTH * THRESHOLD
const all: ReadonlySet<Direction> = new Set(['left', 'right', 'up'])
/** Equal to the float: 100 × 0.35 is not 35 exactly. */
const near = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≉ ${expected}`)
const rightOnly: ReadonlySet<Direction> = new Set(['right'])

test('axisOf: nothing is decided while neither axis passes 8 px (crit. 2.3)', () => {
  assert.equal(AXIS_SLOP_PX, 8)
  assert.equal(axisOf(0, 0), undefined)
  assert.equal(axisOf(8, 0), undefined)
  assert.equal(axisOf(-8, 8), undefined)
  assert.equal(axisOf(0, -8), undefined)
})

test('axisOf: past 8 px, the larger axis wins; more vertical than horizontal is a scroll (crit. 2.3)', () => {
  assert.equal(axisOf(9, 0), 'x')
  assert.equal(axisOf(-12, 5), 'x')
  assert.equal(axisOf(3, 9), 'y')
  assert.equal(axisOf(4, -20), 'y')
  // A tie is a scroll: the gesture never steals a scroll it is not sure of.
  assert.equal(axisOf(10, 10), 'y')
  assert.equal(axisOf(-10, -10), 'y')
})

test('progressOf: 0..1 up to the threshold, past 1 beyond it, the same either way (crit. 2.1)', () => {
  assert.equal(progressOf(0, WIDTH, THRESHOLD), 0)
  assert.equal(progressOf(CROSS / 2, WIDTH, THRESHOLD), 0.5)
  assert.equal(progressOf(CROSS, WIDTH, THRESHOLD), 1)
  assert.equal(progressOf(-CROSS, WIDTH, THRESHOLD), 1)
  assert.equal(progressOf(CROSS * 2, WIDTH, THRESHOLD), 2)
})

test('progressOf: a row with no width or no threshold has no progress, never NaN or Infinity', () => {
  assert.equal(progressOf(50, 0, THRESHOLD), 0)
  assert.equal(progressOf(50, WIDTH, 0), 0)
  assert.equal(progressOf(50, -10, THRESHOLD), 0)
})

test('rubber: 1:1 up to 55 % of the width, then 0.35 of what goes past (crit. 2.1)', () => {
  assert.equal(RUBBER_FROM, 0.55)
  assert.equal(RUBBER_PAST, 0.35)
  const knee = WIDTH * RUBBER_FROM
  assert.equal(rubber(0, WIDTH), 0)
  assert.equal(rubber(100, WIDTH), 100)
  assert.equal(rubber(knee, WIDTH), knee)
  near(rubber(knee + 100, WIDTH), knee + 35)
  near(rubber(-(knee + 100), WIDTH), -(knee + 35))
  assert.equal(rubber(-50, WIDTH), -50)
})

test('rubber: it only ever resists — past the knee the card moves less than the finger, never back', () => {
  const knee = WIDTH * RUBBER_FROM
  let last = rubber(knee, WIDTH)
  for (let dx = knee + 10; dx < WIDTH * 2; dx += 10) {
    const now = rubber(dx, WIDTH)
    assert.ok(now > last && now < dx, `${dx}`)
    last = now
  }
})

test('outcomeOf: right past the threshold is right, before it is nothing (crit. 2.1, 2.2)', () => {
  assert.equal(outcomeOf(CROSS, 0, WIDTH, THRESHOLD, all), 'right')
  assert.equal(outcomeOf(CROSS + 80, 20, WIDTH, THRESHOLD, all), 'right')
  assert.equal(outcomeOf(CROSS - 1, 0, WIDTH, THRESHOLD, all), undefined)
  assert.equal(outcomeOf(-CROSS, 0, WIDTH, THRESHOLD, all), 'left')
  assert.equal(outcomeOf(0, 0, WIDTH, THRESHOLD, all), undefined)
})

test('outcomeOf: a direction that is off gives nothing, however far it goes (crit. 2.4)', () => {
  assert.equal(outcomeOf(-CROSS * 2, 0, WIDTH, THRESHOLD, rightOnly), undefined)
  assert.equal(outcomeOf(0, -CROSS * 2, WIDTH, THRESHOLD, rightOnly), undefined)
  assert.equal(outcomeOf(CROSS * 2, 0, WIDTH, THRESHOLD, new Set()), undefined)
  assert.equal(outcomeOf(CROSS * 2, 0, WIDTH, THRESHOLD, rightOnly), 'right')
})

test('outcomeOf: a vertical move is a scroll, not right or left; up only when it is on', () => {
  assert.equal(outcomeOf(CROSS, CROSS + 5, WIDTH, THRESHOLD, all), undefined)
  assert.equal(outcomeOf(5, -CROSS, WIDTH, THRESHOLD, all), 'up')
  assert.equal(outcomeOf(5, -CROSS + 1, WIDTH, THRESHOLD, all), undefined)
  // Down is never a direction: it is always the scroll.
  assert.equal(outcomeOf(5, CROSS * 2, WIDTH, THRESHOLD, all), undefined)
})

test('fromEdge: a gesture that starts under 16 px from the left edge does not count (crit. 2.3)', () => {
  assert.equal(EDGE_GUARD_PX, 16)
  assert.equal(fromEdge(0), true)
  assert.equal(fromEdge(15.9), true)
  assert.equal(fromEdge(16), false)
  assert.equal(fromEdge(200), false)
})
