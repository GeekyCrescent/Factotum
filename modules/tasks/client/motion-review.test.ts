/**
 * The review's motion that can be stopped (crit. 5.2, 1.10): `countUp` and `paintDays` take an
 * `AbortSignal`, so `activity.tsx` stops them when its effect is cleaned up. Out of `motion.test.ts`,
 * which is near its 400 lines; the same fakes (`motion-fakes.ts`).
 */

import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as motion from './motion.ts'
import { FakeElement, fake, framesWaiting, runFrame, unfake } from './motion-fakes.ts'

afterEach(unfake)

const el = (text = ''): FakeElement => Object.assign(new FakeElement(), { textContent: text })

test('countUp stopped half way writes no more and asks for no more frames; its promise still settles', async () => {
  fake({ reduce: false, linear: true })
  const stop = new AbortController()
  const n = el()
  const counting = motion.countUp(n as unknown as Element, 20, motion.MS.countUp, stop.signal)
  runFrame(1000)
  runFrame(1200)
  const shown = n.textContent
  stop.abort()
  runFrame(1300)
  await counting
  assert.deepEqual([n.textContent, framesWaiting()], [shown, 0])
})

test('countUp already stopped does nothing at all', async () => {
  fake({ reduce: false, linear: true })
  const stop = new AbortController()
  stop.abort()
  const n = el('3')
  await motion.countUp(n as unknown as Element, 20, motion.MS.countUp, stop.signal)
  assert.deepEqual([n.textContent, framesWaiting()], ['3', 0])
})

test('crit. 5.2: countUp starts from the number shown, and the same number again is not counted from 0', async () => {
  fake({ reduce: false, linear: true })
  const same = el('12')
  await motion.countUp(same as unknown as Element, 12, motion.MS.countUp)
  assert.deepEqual([same.textContent, framesWaiting()], ['12', 0])
  const more = el('5')
  const counting = motion.countUp(more as unknown as Element, 20, motion.MS.countUp)
  assert.equal(more.textContent, '5')
  runFrame(1000)
  assert.equal(more.textContent, '5', 'the first frame is where it was')
  runFrame(1400)
  await counting
  assert.equal(more.textContent, '20')
})

test('crit. 1.10: countUp under reduced motion writes the value at once, from wherever it was', async () => {
  fake({ reduce: true, linear: true })
  const n = el('5')
  await motion.countUp(n as unknown as Element, 9, motion.MS.countUp, new AbortController().signal)
  assert.deepEqual([n.textContent, framesWaiting(), n.calls], ['9', 0, []])
})

for (const reduce of [false, true]) {
  test(`paintDays stopped cancels every day's animation and settles without a rejection${reduce ? ' (reduced motion)' : ''}`, async () => {
    fake({ reduce, linear: true })
    const days = [el(), el(), el()].map((day) => Object.assign(day, { hold: true }))
    const stop = new AbortController()
    const painting = motion.paintDays(days as unknown as readonly Element[], stop.signal)
    stop.abort()
    await painting
    assert.deepEqual(days.map((day) => day.canceled), [1, 1, 1])
  })
}

test('paintDays already stopped paints nothing', async () => {
  fake({ reduce: false, linear: true })
  const stop = new AbortController()
  stop.abort()
  const day = el()
  await motion.paintDays([day] as unknown as readonly Element[], stop.signal)
  assert.deepEqual(day.calls, [])
})
