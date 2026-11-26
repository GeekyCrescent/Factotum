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
/** Once per document: a page has one, and a test hands each case a new one. */
const curves = new WeakMap<object, Map<EasingToken, string>>()

function supported(value: string): boolean {
  return value !== '' && CSS.supports('transition-timing-function', value)
}

/**
 * The curve of a token, read once per page. A curve the browser does not take — `linear()` before
 * Safari 17.2 — comes back as `--ease-out`: no bounce, but no `TypeError` from `animate`.
 */
export function easing(name: EasingToken): string {
  const root = document.documentElement
  const known = curves.get(root) ?? new Map<EasingToken, string>()
  const cached = known.get(name)
  if (cached !== undefined) return cached
  const style = getComputedStyle(root)
  const value = style.getPropertyValue(name).trim()
  const out = style.getPropertyValue('--ease-out').trim()
  const curve = supported(value) ? value : supported(out) ? out : LAST_RESORT
  curves.set(root, new Map(known).set(name, curve))
  return curve
}

async function run(animation: Animation): Promise<void> {
  await animation.finished
}

/** Opacity only, never longer than `REDUCED_FADE_MS`. What every animation becomes under reduce. */
export function fade(el: Element, from: number, to: number, ms: number = REDUCED_FADE_MS): Promise<void> {
  return run(el.animate([{ opacity: from }, { opacity: to }], { duration: Math.min(ms, REDUCED_FADE_MS), fill: 'forwards' }))
}

/** The tab or the rail that receives a card swells and comes back (crit. 1.4). */
export function pulse(el: Element, scale: number, ms: number): Promise<void> {
  if (isReducedMotion()) return fade(el, 0.6, 1)
  const frames = [{ transform: 'scale(1)' }, { transform: `scale(${scale})` }, { transform: 'scale(1)' }]
  return run(el.animate(frames, { duration: ms, easing: easing('--ease-out') }))
}

/**
 * A fixed copy of `card` on `body`, exactly where the card is: the thing that flies. The original is
 * left alone (the flight hides it), and the caller removes the copy when it lands or the send fails.
 */
export function flyerOf(card: HTMLElement): HTMLElement {
  const r = card.getBoundingClientRect()
  const copy = card.cloneNode(true) as HTMLElement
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
  if (isReducedMotion()) return fade(card, 1, 0)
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
