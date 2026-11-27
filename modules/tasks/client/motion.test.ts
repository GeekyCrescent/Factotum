/**
 * The motion module with no DOM (requirements §0.13): `matchMedia`, `CSS.supports`, `getComputedStyle`,
 * `document` and `requestAnimationFrame` are fakes on `globalThis` (`motion-fakes.ts`), and every
 * element is a fake whose `animate` is a spy.
 *
 * `easing()` reads the tokens ONCE per document, so each case fakes a new `document`.
 */

import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as motion from './motion.ts'
import { ARC, FakeElement, LIFT, OUT, REST, SPRING, TOKENS, appended, fake, framesWaiting, g, runFrame, unfake, type Call, type Rect } from './motion-fakes.ts'

/** Each animating function, run once on fresh elements; returns every `animate` call they made. */
async function everyCall(): Promise<readonly Call[]> {
  const fresh = (): FakeElement => new FakeElement()
  const [card, tab, faded, landed, flipped, sunk, dropped] = [fresh(), fresh(), fresh(), fresh(), fresh(), fresh(), fresh()]
  const target = new FakeElement({ left: 900, top: 20, width: 120, height: 40 })
  const field: Rect = { left: 0, top: 780, width: 390, height: 44 }
  await motion.flyArc(card as unknown as Element, target as unknown as Element, motion.MS.flyDesk)
  await motion.pulse(tab as unknown as Element, motion.TAB_PULSE_SCALE, motion.MS.tabPulse)
  await motion.fade(faded as unknown as Element, 1, 0, 'none')
  await motion.landFrom(landed as unknown as HTMLElement, field as DOMRect, motion.MS.capture)
  await motion.flipTo(flipped as unknown as HTMLElement, target as unknown as Element, 'Todo', motion.MS.accept)
  await motion.sink(sunk as unknown as Element, motion.MS.snooze)
  await motion.dropIn(dropped as unknown as Element, motion.MS.drop)
  const hand = [new FakeElement(), new FakeElement(), new FakeElement()]
  await motion.dealCards(hand as unknown as readonly Element[])
  const days = [new FakeElement(), new FakeElement(), new FakeElement(), new FakeElement()]
  await motion.paintDays(days as unknown as readonly Element[])
  const decided = fresh()
  await motion.stackFly(decided as unknown as Element, 'up', 'translateY(-30px)', motion.MS.stackFly)
  return [card, tab, faded, landed, flipped, sunk, dropped, ...hand, ...days, decided].flatMap((el) => el.calls)
}

afterEach(unfake)

test('with reduced-motion no function animates transform, and every one lasts 150 ms or less (crit. 1.10)', async () => {
  fake({ reduce: true, linear: true })
  const calls = await everyCall()
  assert.equal(calls.length, 15, 'each function still runs its fade, so «landed» still comes')
  for (const { keyframes, options } of calls) {
    assert.ok(keyframes.every((frame) => !('transform' in frame)), `a transform in ${JSON.stringify(keyframes)}`)
    assert.ok(keyframes.every((frame) => 'opacity' in frame))
    assert.ok((options.duration ?? 0) + (options.delay ?? 0) <= motion.REDUCED_FADE_MS)
  }
  assert.equal(motion.REDUCED_FADE_MS, 150)
  // The numbers of the review (crit. 5.2): already counted, with no animation and no frame asked for.
  const counted = new FakeElement()
  await motion.countUp(counted as unknown as Element, 12, motion.MS.countUp)
  assert.equal(counted.textContent, '12')
  assert.deepEqual([counted.calls, framesWaiting()], [[], 0])
})

test('fade never runs longer than REDUCED_FADE_MS, whatever it is asked', async () => {
  fake({ reduce: true, linear: true })
  const el = new FakeElement()
  await motion.fade(el as unknown as Element, 0, 1, 'none', 900)
  assert.equal(el.calls[0]?.options.duration, motion.REDUCED_FADE_MS)
  assert.deepEqual(el.calls[0]?.keyframes, [{ opacity: 0 }, { opacity: 1 }])
})

test('fade holds its last frame only when asked: a copy that is removed, never a real element', async () => {
  fake({ reduce: true, linear: true })
  const copy = new FakeElement()
  const real = new FakeElement()
  await motion.fade(copy as unknown as Element, 1, 0, 'forwards')
  await motion.fade(real as unknown as Element, 0, 1, 'none')
  assert.equal(copy.calls[0]?.options.fill, 'forwards')
  assert.equal(real.calls[0]?.options.fill, 'none')
})

test('with reduced-motion, pulse holds no opacity on the tab: it is a real element (crit. 1.10)', async () => {
  fake({ reduce: true, linear: true })
  const tab = new FakeElement()
  await motion.pulse(tab as unknown as Element, motion.TAB_PULSE_SCALE, motion.MS.tabPulse)
  assert.deepEqual(tab.calls, [{ keyframes: [{ opacity: 0.6 }, { opacity: 1 }], options: { duration: 150, fill: 'none' } }])
})

test('with reduced-motion, flyArc holds its fade: the copy stays gone until it is removed', async () => {
  fake({ reduce: true, linear: true })
  const copy = new FakeElement()
  await motion.flyArc(copy as unknown as Element, new FakeElement() as unknown as Element, motion.MS.flyDesk)
  assert.deepEqual(copy.calls, [{ keyframes: [{ opacity: 1 }, { opacity: 0 }], options: { duration: 150, fill: 'forwards' } }])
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

test('a fallback is not kept: once the stylesheet is there, the token is read (design D2)', async () => {
  fake({ reduce: false, linear: true })
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  assert.equal(motion.easing('--ease-arc'), 'ease-out')
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => TOKENS[name] ?? '' })
  assert.equal(motion.easing('--ease-arc'), ARC)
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

test('flyerOf: the copy is out of reach — no id, no data-* a query finds a card by, inert and hidden (design D1)', async () => {
  fake({ reduce: false, linear: true })
  const card = new FakeElement()
  for (const [name, value] of [['id', 'c1'], ['data-card', 'c1'], ['data-triage-card', 'c1'], ['data-today-card', 'c1'], ['class', 't-card']]) {
    card.setAttribute(name as string, value as string)
  }
  const button = new FakeElement()
  button.setAttribute('id', 'open-c1')
  button.setAttribute('data-triage-first', '')
  card.append(button)
  const copy = motion.flyerOf(card as unknown as HTMLElement) as unknown as FakeElement
  assert.deepEqual([...copy.attributes], [['class', 't-card'], ['inert', ''], ['aria-hidden', 'true']])
  assert.deepEqual([...(copy.children[0]?.attributes ?? [])], [], 'a button inside loses its id and its data-* too')
  assert.equal(card.attributes.get('data-card'), 'c1', 'the original keeps them')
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

test('landFrom: born from the field, lifted with --shadow-lift, it falls into its place with a light bounce (crit. 1.7)', async () => {
  fake({ reduce: false, linear: true })
  const card = new FakeElement({ left: 40, top: 200, width: 300, height: 80 })
  const field: Rect = { left: 16, top: 90, width: 600, height: 40 }
  await motion.landFrom(card as unknown as HTMLElement, field as DOMRect, motion.MS.capture)
  const [call] = card.calls
  assert.ok(call)
  assert.deepEqual(call.keyframes, [
    { transform: 'translate(-24px, -110px) scale(2, 0.4)', opacity: 0.4, boxShadow: LIFT, transformOrigin: 'top left' },
    { transform: 'translate(0, 0) scale(1.02)', opacity: 1, boxShadow: LIFT, transformOrigin: 'top left', offset: 0.7 },
    { transform: 'translate(0, 0) scale(1)', opacity: 1, boxShadow: REST, transformOrigin: 'top left' },
  ])
  assert.deepEqual(call.options, { duration: 240, easing: SPRING })
})

test('landFrom with reduced-motion: the card only fades in, in 150 ms or less (crit. 1.10)', async () => {
  fake({ reduce: true, linear: true })
  const card = new FakeElement()
  await motion.landFrom(card as unknown as HTMLElement, { left: 0, top: 0, width: 10, height: 10 } as DOMRect, motion.MS.capture)
  assert.deepEqual(card.calls, [{ keyframes: [{ opacity: 0 }, { opacity: 1 }], options: { duration: 150, fill: 'none' } }])
})

test('landFrom: a card with no width yet keeps its own width instead of an infinite scale', async () => {
  fake({ reduce: false, linear: true })
  const card = new FakeElement({ left: 0, top: 0, width: 0, height: 0 })
  await motion.landFrom(card as unknown as HTMLElement, { left: 0, top: 0, width: 300, height: 40 } as DOMRect, motion.MS.capture)
  assert.equal(card.calls[0]?.keyframes[0]?.['transform'], 'translate(0px, 0px) scale(1, 0.4)')
})

test('landFrom with no shadow tokens: the frames say none, never an empty value', async () => {
  fake({ reduce: false, linear: true })
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => (name.startsWith('--shadow') ? '' : (TOKENS[name] ?? '')) })
  const card = new FakeElement()
  await motion.landFrom(card as unknown as HTMLElement, { left: 0, top: 0, width: 300, height: 40 } as DOMRect, motion.MS.capture)
  assert.deepEqual(card.calls[0]?.keyframes.map((frame) => frame['boxShadow']), ['none', 'none', 'none'])
})

test('flipTo: turns on its vertical axis from the Triage face to the destination\'s, and goes down to it (crit. 1.8)', async () => {
  fake({ reduce: false, linear: true })
  const card = new FakeElement({ left: 20, top: 300, width: 300, height: 100 })
  const title = new FakeElement()
  const actions = new FakeElement()
  card.append(title, actions)
  const target = new FakeElement({ left: 400, top: 40, width: 100, height: 20 })
  await motion.flipTo(card as unknown as HTMLElement, target as unknown as Element, 'Backlog', motion.MS.accept)
  const [front, back] = card.children
  assert.ok(front && back)
  assert.equal(card.children.length, 2, 'the copy holds the two faces and nothing else')
  assert.equal(front.className, 't-flip-front')
  assert.deepEqual(front.children, [title, actions], 'the Triage face is the card as it was')
  assert.equal(back.className, 't-flip-back')
  assert.equal(back.textContent, 'Backlog')
  assert.ok(card.classes.has('t-flip'))
  const [call] = card.calls
  assert.ok(call)
  const tx = 400 + 50 - 20 - 150
  const ty = 40 + 10 - 300 - 50
  assert.deepEqual(call.keyframes, [
    { transform: 'perspective(800px) translate(0px, 0px) rotateY(0deg) scale(1)' },
    { transform: 'perspective(800px) translate(0px, 0px) rotateY(180deg) scale(0.9)', offset: 0.55 },
    { transform: `perspective(800px) translate(${tx}px, ${ty}px) rotateY(180deg) scale(0.2)` },
  ])
  assert.ok(call.keyframes.every((frame) => !('opacity' in frame)), 'opacity on the copy flattens its 3D: both faces would show, one mirrored')
  assert.deepEqual(call.options, { duration: 240, easing: ARC, fill: 'forwards' })
  for (const face of [front, back]) {
    assert.deepEqual(face.calls, [
      { keyframes: [{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0.2 }], options: { duration: 240, easing: ARC, fill: 'forwards' } },
    ])
  }
})

test('flipTo with reduced-motion: no back face and no turn, only a fade of 150 ms or less (crit. 1.10)', async () => {
  fake({ reduce: true, linear: true })
  const card = new FakeElement()
  await motion.flipTo(card as unknown as HTMLElement, new FakeElement() as unknown as Element, 'Todo', motion.MS.accept)
  assert.equal(card.children.length, 0)
  assert.deepEqual(card.calls, [{ keyframes: [{ opacity: 1 }, { opacity: 0 }], options: { duration: 150, fill: 'forwards' } }])
})

test('sink: a snoozed card sinks — scale 0.96 and opacity 0 in 200 ms — held at its end (crit. 4.2)', async () => {
  fake({ reduce: false, linear: true })
  const copy = new FakeElement()
  await motion.sink(copy as unknown as Element, motion.MS.snooze)
  assert.deepEqual(copy.calls, [
    { keyframes: [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.96)', opacity: 0 }], options: { duration: 200, easing: OUT, fill: 'forwards' } },
  ])
})

test('dropIn: a card back from a snooze falls from above into its place, 240 ms on --ease-spring (crit. 4.3)', async () => {
  fake({ reduce: false, linear: true })
  const card = new FakeElement()
  await motion.dropIn(card as unknown as Element, motion.MS.drop)
  const frames = [{ transform: 'translateY(-24px)', opacity: 0 }, { transform: 'none', opacity: 1 }]
  // A real card, not a copy: it holds nothing once it has landed.
  assert.deepEqual(card.calls, [{ keyframes: frames, options: { duration: 240, easing: SPRING, fill: 'none' } }])
})

test('dealCards: each card falls as a card of a hand, in 240 ms, 50 ms after the one before (crit. 1.9)', async () => {
  fake({ reduce: false, linear: true })
  const hand = [new FakeElement(), new FakeElement(), new FakeElement()]
  await motion.dealCards(hand as unknown as readonly Element[])
  const frames = [
    { transform: 'translateY(-28px) rotate(-6deg)', opacity: 0 },
    { transform: 'none', opacity: 1 },
  ]
  hand.forEach((card, i) => {
    // Held at the first frame until its turn comes, so no card shows before it falls.
    assert.deepEqual(card.calls, [{ keyframes: frames, options: { duration: 240, delay: i * 50, easing: SPRING, fill: 'backwards' } }])
  })
})

test('dealCards with reduced-motion: every card only fades in, at once, in 150 ms or less (crit. 1.10)', async () => {
  fake({ reduce: true, linear: true })
  const hand = Array.from({ length: 7 }, () => new FakeElement())
  await motion.dealCards(hand as unknown as readonly Element[])
  for (const card of hand) {
    assert.deepEqual(card.calls, [{ keyframes: [{ opacity: 0 }, { opacity: 1 }], options: { duration: 150, fill: 'none' } }])
  }
})

test('dealCards with no cards does nothing, and resolves', async () => {
  fake({ reduce: false, linear: true })
  await motion.dealCards([])
})

test('countUp: from 0 to its value in MS.countUp = 400, eased out, one frame at a time (crit. 5.2)', async () => {
  fake({ reduce: false, linear: true })
  const el = new FakeElement()
  let done = false
  const counting = motion.countUp(el as unknown as Element, 20, motion.MS.countUp).then(() => (done = true))
  assert.equal(el.textContent, '0', 'it starts at 0 before the first frame')
  const seen: number[] = []
  for (const now of [1000, 1100, 1200, 1300, 1399]) {
    runFrame(now)
    seen.push(Number(el.textContent))
  }
  assert.equal(seen[0], 0, 'the first frame is the start')
  assert.ok(seen.every((n, i) => i === 0 || n >= (seen[i - 1] ?? 0)), `never goes down: ${seen.join(',')}`)
  assert.ok((seen[2] ?? 0) > 10, 'eased out: past half of it at half the time')
  await Promise.resolve()
  assert.deepEqual([done, framesWaiting()], [false, 1], 'not done before 400 ms: one more frame asked for')
  runFrame(1400)
  await counting
  assert.deepEqual([el.textContent, done, framesWaiting(), el.calls], ['20', true, 0, []])
  assert.equal(motion.MS.countUp, 400)
})

test('countUp of 0 writes 0 at once: nothing to count', async () => {
  fake({ reduce: false, linear: true })
  const el = new FakeElement()
  el.textContent = '7'
  await motion.countUp(el as unknown as Element, 0, motion.MS.countUp)
  assert.deepEqual([el.textContent, framesWaiting()], ['0', 0])
})

test('paintDays: the heatmap is painted day by day, DAY_STAGGER_MS after the one before (crit. 5.2)', async () => {
  fake({ reduce: false, linear: true })
  const days = [new FakeElement(), new FakeElement(), new FakeElement()]
  await motion.paintDays(days as unknown as readonly Element[])
  const frames = [{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'none', opacity: 1 }]
  days.forEach((day, i) => {
    // Held at its first frame until its turn, so no day shows before it is painted.
    const options = { duration: motion.DAY_PAINT_MS, delay: i * motion.DAY_STAGGER_MS, easing: OUT, fill: 'backwards' }
    assert.deepEqual(day.calls, [{ keyframes: frames, options }])
  })
  assert.ok(27 * motion.DAY_STAGGER_MS + motion.DAY_PAINT_MS <= 500, 'the 28 days in half a second or less')
})

test('paintDays with reduced-motion: the heatmap comes whole, every day fading in at once (crit. 5.2, 1.10)', async () => {
  fake({ reduce: true, linear: true })
  const days = Array.from({ length: 28 }, () => new FakeElement())
  await motion.paintDays(days as unknown as readonly Element[])
  for (const day of days) {
    assert.deepEqual(day.calls, [{ keyframes: [{ opacity: 0 }, { opacity: 1 }], options: { duration: 150, fill: 'none' } }])
  }
})

test('stackFly: a decided card flies off from where the finger left it, towards its way, in MS.stackFly = 240 (crit. 5.4)', async () => {
  fake({ reduce: false, linear: true })
  const ways = { right: 'translate(120%, -40px) rotate(14deg)', up: 'translate(0, -120%) scale(0.9)', left: 'translate(-120%, -40px) rotate(-14deg)' } as const
  for (const [way, to] of Object.entries(ways) as [keyof typeof ways, string][]) {
    const card = new FakeElement()
    await motion.stackFly(card as unknown as Element, way, 'translateX(80px)', motion.MS.stackFly)
    assert.deepEqual(card.calls, [{ keyframes: [{ transform: 'translateX(80px)', opacity: 1 }, { transform: to, opacity: 0 }], options: { duration: 240, easing: ARC, fill: 'forwards' } }], way)
  }
  const still = new FakeElement()
  await motion.stackFly(still as unknown as Element, 'right', '', motion.MS.stackFly)
  assert.equal(still.calls[0]?.keyframes[0]?.['transform'], 'none', 'a button press starts it from rest')
})
