/**
 * The motion module with no DOM (requirements §0.13): `matchMedia`, `CSS.supports`, `getComputedStyle`
 * and `document` are fakes on `globalThis`, and every element is a fake whose `animate` is a spy.
 *
 * `easing()` reads the tokens ONCE per document, so each case fakes a new `document`.
 */

import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as motion from './motion.ts'

type Keyframe = Record<string, unknown>
interface Call {
  readonly keyframes: readonly Keyframe[]
  readonly options: { readonly duration?: number; readonly delay?: number; readonly easing?: string; readonly fill?: string }
}
interface Rect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

const OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
const SPRING = 'linear(0, 0.35 12%, 0.78 28%, 1.04 45%, 1.06 55%, 1.01 72%, 1)'
const ARC = 'cubic-bezier(0.4, 0, 0.6, 1)'
const TOKENS: Readonly<Record<string, string>> = { '--ease-out': ` ${OUT}`, '--ease-spring': SPRING, '--ease-arc': ARC }

const g = globalThis as Record<string, unknown>
const FAKED = ['matchMedia', 'CSS', 'getComputedStyle', 'document'] as const
let appended: FakeElement[] = []

class FakeElement {
  readonly calls: Call[] = []
  readonly classes = new Set<string>()
  readonly style: Record<string, string> = {}
  readonly classList = { add: (...names: string[]) => names.forEach((n) => this.classes.add(n)) }
  readonly rect: Rect
  constructor(rect: Rect = { left: 0, top: 0, width: 300, height: 80 }) {
    this.rect = rect
  }
  animate(keyframes: Keyframe[], options: Call['options']) {
    this.calls.push({ keyframes, options })
    return { finished: Promise.resolve() }
  }
  getBoundingClientRect(): Rect {
    return this.rect
  }
  cloneNode(): FakeElement {
    return new FakeElement(this.rect)
  }
}

function fake(world: { readonly reduce: boolean; readonly linear: boolean }): void {
  g.matchMedia = (query: string) => ({ matches: world.reduce && query.includes('reduce') })
  g.CSS = { supports: (_property: string, value: string) => world.linear || !value.startsWith('linear(') }
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => TOKENS[name] ?? '' })
  g.document = { documentElement: {}, body: { append: (el: FakeElement) => appended.push(el) } }
}

/** Each animating function, run once on fresh elements; returns every `animate` call they made. */
async function everyCall(): Promise<readonly Call[]> {
  const card = new FakeElement()
  const target = new FakeElement({ left: 900, top: 20, width: 120, height: 40 })
  const tab = new FakeElement()
  const faded = new FakeElement()
  await motion.flyArc(card as unknown as Element, target as unknown as Element, motion.MS.flyDesk)
  await motion.pulse(tab as unknown as Element, motion.TAB_PULSE_SCALE, motion.MS.tabPulse)
  await motion.fade(faded as unknown as Element, 1, 0)
  return [card, tab, faded].flatMap((el) => el.calls)
}

beforeEach(() => {
  appended = []
})

afterEach(() => {
  for (const name of FAKED) delete g[name]
})

test('with reduced-motion no function animates transform, and every one lasts 150 ms or less (crit. 1.10)', async () => {
  fake({ reduce: true, linear: true })
  const calls = await everyCall()
  assert.equal(calls.length, 3, 'each function still runs its fade, so «landed» still comes')
  for (const { keyframes, options } of calls) {
    assert.ok(keyframes.every((frame) => !('transform' in frame)), `a transform in ${JSON.stringify(keyframes)}`)
    assert.ok(keyframes.every((frame) => 'opacity' in frame))
    assert.ok((options.duration ?? 0) + (options.delay ?? 0) <= motion.REDUCED_FADE_MS)
  }
  assert.equal(motion.REDUCED_FADE_MS, 150)
})

test('fade never runs longer than REDUCED_FADE_MS, whatever it is asked', async () => {
  fake({ reduce: true, linear: true })
  const el = new FakeElement()
  await motion.fade(el as unknown as Element, 0, 1, 900)
  assert.equal(el.calls[0]?.options.duration, motion.REDUCED_FADE_MS)
  assert.deepEqual(el.calls[0]?.keyframes, [{ opacity: 0 }, { opacity: 1 }])
})

test('without linear(), easing(--ease-spring) is the curve of --ease-out: no bounce, but no TypeError (design D2)', async () => {
  fake({ reduce: false, linear: false })
  assert.equal(motion.easing('--ease-spring'), OUT)
  assert.equal(motion.easing('--ease-arc'), ARC)
})

test('with linear(), easing(--ease-spring) is the token as tokens.css writes it', async () => {
  fake({ reduce: false, linear: true })
  assert.equal(motion.easing('--ease-spring'), SPRING)
})

test('easing reads the tokens once: a later change of the stylesheet is not read again', async () => {
  fake({ reduce: false, linear: true })
  let reads = 0
  g.getComputedStyle = () => {
    reads += 1
    return { getPropertyValue: (name: string) => TOKENS[name] ?? '' }
  }
  motion.easing('--ease-arc')
  motion.easing('--ease-arc')
  assert.equal(reads, 1)
})

test('a token that is missing falls back to --ease-out, and with no tokens at all to the keyword', async () => {
  fake({ reduce: false, linear: true })
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => (name === '--ease-out' ? OUT : '') })
  assert.equal(motion.easing('--ease-spring'), OUT)
  g.document = { documentElement: {}, body: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  assert.equal(motion.easing('--ease-arc'), 'ease-out')
})

test('flyArc: the arc of the mockup, towards the middle of the target, on --ease-arc, held at its end', async () => {
  fake({ reduce: false, linear: true })
  const card = new FakeElement({ left: 100, top: 300, width: 300, height: 80 })
  const target = new FakeElement({ left: 900, top: 20, width: 120, height: 40 })
  await motion.flyArc(card as unknown as Element, target as unknown as Element, motion.MS.flyPhone)
  const [call] = card.calls
  assert.ok(call)
  const tx = 900 + 60 - 100 - 300 * 0.06
  const ty = 20 + 20 - 300
  assert.deepEqual(call.keyframes, [
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${tx * 0.55}px, ${ty * 0.45 - 40}px) scale(0.45)`, opacity: 1, offset: 0.5 },
    { transform: `translate(${tx}px, ${ty}px) scale(0.12)`, opacity: 0.2 },
  ])
  assert.deepEqual(call.options, { duration: 240, easing: ARC, fill: 'forwards' })
})

test('pulse: a scale out and back, for the tab or the rail that receives a card (crit. 1.4)', async () => {
  fake({ reduce: false, linear: true })
  const tab = new FakeElement()
  await motion.pulse(tab as unknown as Element, motion.TAB_PULSE_SCALE, motion.MS.tabPulse)
  assert.deepEqual(tab.calls[0]?.keyframes, [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }])
  assert.deepEqual(tab.calls[0]?.options, { duration: 180, easing: OUT })
})

test('flyerOf: a fixed copy on body, with the class t-flyer, where the card is and visible (design D2)', async () => {
  fake({ reduce: false, linear: true })
  const card = new FakeElement({ left: 12, top: 340, width: 366, height: 90 })
  const copy = motion.flyerOf(card as unknown as HTMLElement) as unknown as FakeElement
  assert.notEqual(copy, card)
  assert.deepEqual(appended, [copy])
  assert.ok(copy.classes.has('t-flyer'))
  assert.equal(card.classes.size, 0, 'the original is not touched: the flight hides it')
  assert.deepEqual(copy.style, { left: '12px', top: '340px', width: '366px', height: '90px', transform: 'none', visibility: 'visible' })
})

test('the durations and constants of design D2', async () => {
  fake({ reduce: false, linear: true })
  assert.deepEqual(motion.MS, {
    lift: 120, checkPulse: 180, back: 260,
    flyPhone: 240, flyDesk: 400, gapPhone: 240, gapDesk: 360, tabPulse: 180,
    capture: 240, accept: 240, drag: 360, snooze: 200, drop: 240,
    hand: 240, handStagger: 50, countUp: 400, stackFly: 240,
  })
  assert.deepEqual(
    [motion.SWIPE_THRESHOLD, motion.HAPTIC_MS, motion.LIFT_SCALE, motion.TAB_PULSE_SCALE, motion.SNOOZE_SCALE, motion.MAX_TILT_DEG, motion.FLIGHT_GUARD_MS],
    [0.35, 10, 1.02, 1.12, 0.96, 2, 10_000],
  )
})
