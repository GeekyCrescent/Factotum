/**
 * The board's motion (design D2): the durations, the curves, and the animations themselves.
 *
 * ONE SOURCE PER THING. The curves live in `tokens.css` and are read here once; the durations live
 * ONLY here, because the WAAPI and the `style.transition`s set from JS both use them. No CSS writes one
 * of these durations.
 *
 * REDUCED-MOTION. Every animation starts with `if (isReducedMotion()) return fade(...)`: `base.css`
 * cancels the transform anyway, but the animation would still run its whole duration unseen (A1), and
 * a flight only lets go of its card when the copy lands. A fade of 150 ms or less is the landing.
 *
 * WHAT IS PORTED FROM THE MOCKUP (`lib/motion.ts`) is the geometry. What is not: the target is an
 * `Element` the caller finds by `data-tab` or `data-column`, never by class; the fixed copy carries
 * `t-flyer`; and nothing here hides the original or removes the copy — the flight does (design D1).
 */

import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import type { Direction } from '../../shared/swipe/swipe-model.ts'

export const MS = {
  lift: 120, checkPulse: 180, back: 260,
  flyPhone: 240, flyDesk: 400, gapPhone: 240, gapDesk: 360, tabPulse: 180,
  capture: 240, accept: 240, drag: 360, snooze: 200, drop: 240,
  hand: 240, handStagger: 50, countUp: 400, stackFly: 240,
} as const

export const REDUCED_FADE_MS = 150
export const SWIPE_THRESHOLD = 0.35
export const HAPTIC_MS = 10
export const LIFT_SCALE = 1.02
export const TAB_PULSE_SCALE = 1.12
export const SNOOZE_SCALE = 0.96
export const MAX_TILT_DEG = 2
/** A flight is let go after this, whatever happened: nothing stays hidden for ever (design D1). */
export const FLIGHT_GUARD_MS = 10_000

export type EasingToken = '--ease-out' | '--ease-spring' | '--ease-arc'

/** What `easing()` gives when not even `--ease-out` can be read: a keyword every browser knows. */
const LAST_RESORT = 'ease-out'
/** Once per document: a page has one, and a test hands each case a new one. Only good reads are kept. */
const curves = new WeakMap<object, Map<EasingToken, string>>()

function supported(value: string): boolean {
  return value !== '' && CSS.supports('transition-timing-function', value)
}

/**
 * The curve of a token, read once per page. A curve the browser does not take — `linear()` before
 * Safari 17.2 — comes back as `--ease-out`: no bounce, but no `TypeError` from `animate`. A fallback is
 * never kept: read before the stylesheet arrived, it would stand for the page's whole life.
 */
export function easing(name: EasingToken): string {
  const root = document.documentElement
  const known = curves.get(root) ?? new Map<EasingToken, string>()
  const cached = known.get(name)
  if (cached !== undefined) return cached
  const style = getComputedStyle(root)
  const value = style.getPropertyValue(name).trim()
  const out = style.getPropertyValue('--ease-out').trim()
  if (!supported(value)) return supported(out) ? out : LAST_RESORT
  curves.set(root, new Map(known).set(name, value))
  return value
}

async function run(animation: Animation): Promise<void> {
  await animation.finished
}

/**
 * Opacity only, never longer than `REDUCED_FADE_MS`. What every animation becomes under reduce. `fill`
 * is the caller's: `'forwards'` only for a copy that is removed after (`flyArc`, `flipTo`); a real
 * element (a tab, a rail, a card) gets `'none'`, or it keeps that opacity for ever.
 */
export function fade(el: Element, from: number, to: number, fill: 'none' | 'forwards', ms: number = REDUCED_FADE_MS): Promise<void> {
  return run(fading(el, from, to, fill, ms))
}

function fading(el: Element, from: number, to: number, fill: 'none' | 'forwards', ms: number = REDUCED_FADE_MS): Animation {
  return el.animate([{ opacity: from }, { opacity: to }], { duration: Math.min(ms, REDUCED_FADE_MS), fill })
}

/** The tab or the rail that receives a card swells and comes back (crit. 1.4). */
export function pulse(el: Element, scale: number, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(el, 0.6, 1, 'none')
  const frames = [{ transform: 'scale(1)' }, { transform: `scale(${scale})` }, { transform: 'scale(1)' }]
  return run(el.animate(frames, { duration: ms, easing: easing('--ease-out') }))
}

/** What a query finds a card by, or what is unique on the page: the copy carries none of them. */
const COPY_DROPS = ['id', 'data-card', 'data-triage-card', 'data-today-card', 'data-triage-first'] as const

/** The copy is decoration: no id twice on the page, no `[data-card]` a lookup could take, no focus. */
function outOfReach(copy: HTMLElement): void {
  const marked = Array.from(copy.querySelectorAll(COPY_DROPS.map((name) => `[${name}]`).join(',')))
  for (const el of [copy, ...marked]) for (const name of COPY_DROPS) el.removeAttribute(name)
  copy.setAttribute('inert', '')
  copy.setAttribute('aria-hidden', 'true')
}

/**
 * A fixed copy of `card` on `body`, exactly where the card is: the thing that flies. The original is
 * left alone (the flight hides it), and the caller removes the copy when it lands or the send fails.
 * The copy is inert and hidden from assistive tech, with no id and no `data-*` of a card (`outOfReach`).
 */
export function flyerOf(card: HTMLElement): HTMLElement {
  const r = card.getBoundingClientRect()
  const copy = card.cloneNode(true) as HTMLElement
  outOfReach(copy)
  copy.classList.add('t-flyer')
  Object.assign(copy.style, {
    left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    transform: 'none', visibility: 'visible',
  })
  document.body.append(copy)
  return copy
}

/**
 * The copy flies in an arc into the middle of `target`, shrinking as it goes (crit. 1.4). Held at its
 * last frame, so it never snaps back before it is removed.
 */
export function flyArc(card: Element, target: Element, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(card, 1, 0, 'forwards')
  const r = card.getBoundingClientRect()
  const t = target.getBoundingClientRect()
  const tx = t.left + t.width / 2 - r.left - r.width * 0.06
  const ty = t.top + t.height / 2 - r.top
  const frames = [
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${tx * 0.55}px, ${ty * 0.45 - 40}px) scale(0.45)`, opacity: 1, offset: 0.5 },
    { transform: `translate(${tx}px, ${ty}px) scale(0.12)`, opacity: 0.2 },
  ]
  return run(card.animate(frames, { duration: ms, easing: easing('--ease-arc'), fill: 'forwards' }))
}

/**
 * A snoozed card sinks out of its column (crit. 4.2): it shrinks to `SNOOZE_SCALE` as it fades. It is
 * the flight's copy, so it is held at its end until it is removed; under reduce, the fade alone.
 */
export function sink(card: Element, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(card, 1, 0, 'forwards')
  const frames = [{ transform: 'scale(1)', opacity: 1 }, { transform: `scale(${SNOOZE_SCALE})`, opacity: 0 }]
  return run(card.animate(frames, { duration: ms, easing: easing('--ease-out'), fill: 'forwards' }))
}

/** Where a card back from a snooze starts: a little above its place, as if it fell in. */
const DROP_FROM = 'translateY(-24px)'

/**
 * A card back from a snooze (crit. 4.3), the first time it is drawn in this visit: it falls from above
 * into its place, with a light bounce. It is the real card, so it holds nothing at its end; under reduce,
 * it only fades in.
 */
export function dropIn(card: Element, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(card, 0, 1, 'none')
  const frames = [{ transform: DROP_FROM, opacity: 0 }, { transform: 'none', opacity: 1 }]
  return run(card.animate(frames, { duration: ms, easing: easing('--ease-spring'), fill: 'none' }))
}

/** A shadow token as the current theme has it: read on every call, the theme can change. */
export function shadow(name: '--shadow' | '--shadow-lift'): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value === '' ? 'none' : value
}

/**
 * A card just captured (crit. 1.7): it is born from the field `from`, lifted with `--shadow-lift`, and
 * falls into its place in the column with a light bounce (`--ease-spring`). The card is the real one,
 * already painted where it belongs; the frames only start it where the field was.
 */
export function landFrom(card: HTMLElement, from: DOMRect, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(card, 0, 1, 'none')
  const r = card.getBoundingClientRect()
  const dx = from.left - r.left
  const dy = from.top - r.top
  const sx = r.width > 0 ? from.width / r.width : 1
  const lift = shadow('--shadow-lift')
  const origin = 'top left'
  const frames = [
    { transform: `translate(${dx}px, ${dy}px) scale(${sx}, 0.4)`, opacity: 0.4, boxShadow: lift, transformOrigin: origin },
    { transform: `translate(0, 0) scale(${LIFT_SCALE})`, opacity: 1, boxShadow: lift, transformOrigin: origin, offset: 0.7 },
    { transform: 'translate(0, 0) scale(1)', opacity: 1, boxShadow: shadow('--shadow'), transformOrigin: origin },
  ]
  return run(card.animate(frames, { duration: ms, easing: easing('--ease-spring') }))
}

/** The depth of the turn of `flipTo`: enough to read as a card, not a spin. */
const FLIP_PERSPECTIVE = 'perspective(800px)'
/** Where in the flip the card has turned over, and starts going down. */
const FLIP_TURNED = 0.55

/** A face of the flip: a plain box the copy's content or the destination's name goes in. */
function faceOf(className: string): HTMLElement {
  const face = document.createElement('div')
  face.className = className
  return face
}

/**
 * An accepted Triage card (crit. 1.8): the copy turns on its vertical axis, from its Triage face to a
 * back face that names the destination (`backLabel`), and goes down into `target`.
 *
 * TWO FACES, ONE AT A TIME. The copy's content moves into `.t-flip-front`, and `.t-flip-back` is the
 * other face; the copy itself keeps its 3D (`preserve-3d`) and each face hides its back. So the copy
 * never animates opacity — an opacity under 1 flattens its 3D, and then both faces show, one mirrored.
 * The fade goes on the faces, on the same timing. Held at its last frame, as `flyArc`.
 */
export function flipTo(card: HTMLElement, target: Element, backLabel: string, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(card, 1, 0, 'forwards')
  const r = card.getBoundingClientRect()
  const t = target.getBoundingClientRect()
  const front = faceOf('t-flip-front')
  front.append(...Array.from(card.childNodes))
  const back = faceOf('t-flip-back')
  back.textContent = backLabel
  card.classList.add('t-flip')
  card.append(front, back)
  const tx = t.left + t.width / 2 - r.left - r.width / 2
  const ty = t.top + t.height / 2 - r.top - r.height / 2
  const options = { duration: ms, easing: easing('--ease-arc'), fill: 'forwards' } as const
  const turn = [
    { transform: `${FLIP_PERSPECTIVE} translate(0px, 0px) rotateY(0deg) scale(1)` },
    { transform: `${FLIP_PERSPECTIVE} translate(0px, 0px) rotateY(180deg) scale(0.9)`, offset: FLIP_TURNED },
    { transform: `${FLIP_PERSPECTIVE} translate(${tx}px, ${ty}px) rotateY(180deg) scale(0.2)` },
  ]
  const dim = [{ opacity: 1 }, { opacity: 1, offset: FLIP_TURNED }, { opacity: 0.2 }]
  for (const face of [front, back]) face.animate(dim, options)
  return run(card.animate(turn, options))
}

/** Where a card of the hand starts: a little above its place, tilted, as the mockup deals it. */
const HAND_FROM = 'translateY(-28px) rotate(-6deg)'

/**
 * A new answer of «What's next?» (crit. 1.9): each card falls into its place as a card of a hand,
 * `MS.handStagger` after the one before. Each is held at its first frame until its turn, so none shows
 * early. Under reduce they all fade in at once: a stagger would stretch past `REDUCED_FADE_MS`.
 */
export async function dealCards(cards: readonly Element[]): Promise<void> {
  if (isReducedMotion()) {
    await Promise.all(cards.map((card) => fade(card, 0, 1, 'none')))
    return
  }
  const frames = [{ transform: HAND_FROM, opacity: 0 }, { transform: 'none', opacity: 1 }]
  const curve = easing('--ease-spring')
  await Promise.all(
    cards.map((card, i) => run(card.animate(frames, { duration: MS.hand, delay: i * MS.handStagger, easing: curve, fill: 'backwards' }))),
  )
}

/** The ease-out of the count: fast at first, settling on the value. */
const countEase = (k: number): number => 1 - (1 - k) ** 3

/**
 * A number of the review counts up to `to` in `ms` (crit. 5.2), one rAF at a time, written as `el`'s
 * text — `el` holds nothing else, so the caller renders it empty. It counts FROM the number shown, so a
 * value that did not change is not counted again from 0. It is text, not a transform: under reduce it is
 * written already counted, with no frame asked for. `stop` ends it where it is; the promise still settles.
 */
export function countUp(el: Element, to: number, ms: number, stop?: AbortSignal): Promise<void> {
  if (stop?.aborted === true) return Promise.resolve()
  const shown = Number(el.textContent)
  const from = Number.isInteger(shown) ? shown : 0
  if (isReducedMotion() || to <= 0 || from === to) {
    el.textContent = String(to)
    return Promise.resolve()
  }
  el.textContent = String(from)
  return new Promise((resolve) => {
    stop?.addEventListener('abort', () => resolve(), { once: true })
    let start: number | undefined
    const step = (now: number): void => {
      if (stop?.aborted === true) return
      start ??= now
      const k = Math.min(1, (now - start) / ms)
      el.textContent = String(Math.round(from + (to - from) * countEase(k)))
      if (k < 1) requestAnimationFrame(step)
      else resolve()
    }
    requestAnimationFrame(step)
  })
}

/** One day of the heatmap, and the wait before the next: the 28 days in under half a second. */
export const DAY_PAINT_MS = 160
export const DAY_STAGGER_MS = 12
/** Where a day of the heatmap starts: small, so it reads as painted in. */
const DAY_FROM = 'scale(0.6)'

/**
 * The heatmap of the review is painted day by day (crit. 5.2), oldest first, as `dealCards` deals: each
 * day held at its first frame until its turn. Under reduce it comes whole: every day fades in at once.
 * `stop` cancels every day's animation; the promise settles all the same, never with a rejection.
 */
export async function paintDays(days: readonly Element[], stop?: AbortSignal): Promise<void> {
  if (stop?.aborted === true) return
  const frames = [{ transform: DAY_FROM, opacity: 0 }, { transform: 'none', opacity: 1 }]
  const painting = isReducedMotion()
    ? days.map((day) => fading(day, 0, 1, 'none'))
    : days.map((day, i) => day.animate(frames, { duration: DAY_PAINT_MS, delay: i * DAY_STAGGER_MS, easing: easing('--ease-out'), fill: 'backwards' }))
  const cancel = (): void => painting.forEach((animation) => animation.cancel())
  stop?.addEventListener('abort', cancel, { once: true })
  try {
    await Promise.all(painting.map(run))
  } catch {
    // Only a canceled animation rejects its `finished`: stopped is an end, not a failure.
  } finally {
    stop?.removeEventListener('abort', cancel)
  }
}

/** Where a decided card of the review's stack goes: off the page, the way it was sent (as the mockup's). */
const STACK_OUT: Readonly<Record<Direction, string>> = {
  right: 'translate(120%, -40px) rotate(14deg)',
  up: 'translate(0, -120%) scale(0.9)',
  left: 'translate(-120%, -40px) rotate(-14deg)',
}

/**
 * A card of the review's stack, decided (crit. 5.4): it flies off towards its way — right, up or left —
 * from `from`, the transform the finger left it at (`''` from a button or a key: from rest). It is
 * dropped from the stack when it lands, so it is held at its end; under reduce, the fade alone.
 */
export function stackFly(card: Element, way: Direction, from: string, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(card, 1, 0, 'forwards')
  const frames = [{ transform: from === '' ? 'none' : from, opacity: 1 }, { transform: STACK_OUT[way], opacity: 0 }]
  return run(card.animate(frames, { duration: ms, easing: easing('--ease-arc'), fill: 'forwards' }))
}
