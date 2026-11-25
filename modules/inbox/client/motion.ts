/**
 * The pile's choreography: the «Fichero» direction of the mockup (vault: factotum/mockup/
 * 05-visual-direction.md, direction c) in Grafito's colours and eases. One function per action, so
 * each one has its own motion: done stamps, later folds the corner into its tray, Tasks files the card
 * into its tab, a batch is struck through and collapses.
 *
 * WEB ANIMATIONS, not CSS: each motion ends in a promise the pile waits on before the card is gone.
 * With «reduce motion» every one becomes the change itself, or a fade of 120 ms at most.
 */

export const COMMIT_PX = 90
const REDUCED_FADE_MS = 120
/** `--ease-out` and an in-out of the same family; a module cannot read a custom property in a keyframe. */
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)'
const STAMP_BASE = 'translate(-50%, -50%) rotate(-8deg)'
const OUT_RIGHT = 'translateX(115%) rotate(2deg)'

const stampFrames = (base: string): Keyframe[] => [
  { opacity: 0, transform: `${base} scale(1.6)` },
  { opacity: 1, transform: `${base} scale(.94)`, offset: 0.75 },
  { opacity: 1, transform: `${base} scale(1)` },
]

export function isReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Bumped by `settle`: a motion of several steps reads it at the start and stops between steps when it
 * changed — Undo pressed while the card was still on its way out must not be followed by the next step.
 */
const generations = new WeakMap<HTMLElement, number>()
const generationOf = (card: HTMLElement): number => generations.get(card) ?? 0

/**
 * Runs one animation; under reduced motion, nothing, or a short fade when the element is leaving.
 * A cancelled animation RESOLVES: cancelling is how a motion is stopped here, not an error.
 */
function play(el: Element | null, keyframes: Keyframe[], options: KeyframeAnimationOptions, fadeOut = false): Promise<unknown> {
  if (el === null) return Promise.resolve()
  if (isReducedMotion()) {
    if (!fadeOut) return Promise.resolve()
    return el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: REDUCED_FADE_MS, fill: 'forwards' }).finished.catch(() => undefined)
  }
  return el.animate(keyframes, { fill: 'forwards', ...options }).finished.catch(() => undefined)
}

function centerDelta(from: Element, to: Element | null): { readonly dx: number; readonly dy: number } {
  if (to === null) return { dx: 0, dy: -200 }
  const a = from.getBoundingClientRect()
  const b = to.getBoundingClientRect()
  return { dx: b.left + b.width / 2 - (a.left + a.width / 2), dy: b.top + b.height / 2 - (a.top + a.height / 2) }
}

const part = (card: HTMLElement, selector: string): HTMLElement | null => card.querySelector<HTMLElement>(selector)

/** Opening the screen: the cards settle one on another, 60 ms apart, each a little askew. */
export function dealIn(cards: readonly HTMLElement[]): void {
  if (isReducedMotion()) return
  cards.forEach((card, i) => {
    const tilt = (Math.random() * 4 - 2).toFixed(2)
    card.animate([{ transform: `translateY(-12px) rotate(${tilt}deg)`, opacity: 0 }, { transform: 'none', opacity: 1 }], {
      duration: 240,
      delay: i * 60,
      easing: EASE_OUT,
      fill: 'backwards',
      composite: 'add',
    })
  })
}

/** Done: the stamp presses in, then the card slides out to the right. */
export async function stampDone(card: HTMLElement, start: string): Promise<void> {
  const generation = generationOf(card)
  await play(part(card, '.i-stamp'), stampFrames(STAMP_BASE), { duration: 220, easing: 'ease-out' })
  await wait(isReducedMotion() ? 0 : 120)
  if (generationOf(card) !== generation) return
  await play(card, [{ transform: start }, { transform: OUT_RIGHT }], { duration: 260, easing: EASE_OUT }, true)
}

/** Later: the corner folds, and the card goes into the Later tray. */
export async function foldLater(card: HTMLElement, start: string, tray: HTMLElement | null): Promise<void> {
  const generation = generationOf(card)
  await play(part(card, '.i-fold'), [{ width: '0px', height: '0px' }, { width: '48px', height: '48px' }], { duration: 180, easing: 'ease-out' })
  if (generationOf(card) !== generation) return
  const { dx, dy } = centerDelta(card, tray)
  await play(card, [{ transform: start, opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.15)`, opacity: 0 }], { duration: 280, easing: EASE_IN_OUT }, true)
}

/** Tasks: the card shrinks to a slip and slides into the Tasks tab, which lifts once. */
export async function fileToTasks(card: HTMLElement, start: string, tab: HTMLElement | null): Promise<void> {
  const generation = generationOf(card)
  await play(card, [{ transform: start }, { transform: 'scale(.35)' }], { duration: 160, easing: EASE_OUT })
  if (generationOf(card) !== generation) return
  const { dx, dy } = centerDelta(card, tab)
  await play(card, [{ transform: 'scale(.35)', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.08)`, opacity: 0 }], { duration: 240, easing: EASE_IN_OUT }, true)
  void play(tab, [{ transform: 'translateY(0)' }, { transform: 'translateY(-5px)' }, { transform: 'translateY(0)' }], { duration: 240, easing: 'ease-out', fill: 'none' })
}

/** A card the filter no longer takes slides behind the divider. */
export function fileBehind(card: HTMLElement, start: string): Promise<unknown> {
  return play(card, [{ transform: start, opacity: 1 }, { transform: 'translateY(70px) scale(.96)', opacity: 0 }], { duration: 260, easing: EASE_IN_OUT }, true)
}

/** While dragging: the card follows the thumb, a faint stamp or a lifting corner says what will happen. */
export function dragTo(card: HTMLElement, x: number, y: number): void {
  card.style.transform = `translate(${x}px, ${Math.min(0, y)}px) rotate(${x / 30}deg)`
  const stamp = part(card, '.i-stamp')
  if (stamp !== null) stamp.style.opacity = String(Math.max(0, Math.min(0.35, x / COMMIT_PX / 3)))
  const fold = part(card, '.i-fold')
  if (fold !== null) {
    const size = `${Math.max(0, Math.min(24, (-x / COMMIT_PX) * 24))}px`
    fold.style.width = size
    fold.style.height = size
  }
}

export function clearDrag(card: HTMLElement): void {
  card.style.transform = ''
  const stamp = part(card, '.i-stamp')
  if (stamp !== null) stamp.style.opacity = ''
  const fold = part(card, '.i-fold')
  if (fold !== null) {
    fold.style.width = ''
    fold.style.height = ''
  }
}

/**
 * Every motion here holds its last frame (`fill: forwards`), so a card the pile keeps — or gets back —
 * would stay stamped, folded or invisible. This lets go of all of them, the card's and its parts'.
 */
export function settle(card: HTMLElement): void {
  generations.set(card, generationOf(card) + 1)
  for (const animation of card.getAnimations({ subtree: true })) animation.cancel()
  clearDrag(card)
}

/** Undo: the card comes back from where it went; the stamp is wiped, the corner unfolds. */
export async function returnCard(card: HTMLElement, kind: 'done' | 'later' | 'tasks', origin: HTMLElement | null): Promise<void> {
  settle(card)
  if (kind === 'done') {
    const stamp = part(card, '.i-stamp')
    if (stamp !== null && !isReducedMotion()) stamp.style.opacity = '1'
    await play(card, [{ transform: OUT_RIGHT }, { transform: 'none' }], { duration: 260, easing: EASE_OUT, fill: 'none' })
    await play(stamp, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'linear', fill: 'none' })
    if (stamp !== null) stamp.style.opacity = ''
    return
  }
  const { dx, dy } = centerDelta(card, origin)
  await play(card, [{ transform: `translate(${dx}px, ${dy}px) scale(.15)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: EASE_OUT, fill: 'none' })
  if (kind === 'later') {
    await play(part(card, '.i-fold'), [{ width: '48px', height: '48px', opacity: 1 }, { width: '0px', height: '0px', opacity: 0 }], { duration: 160, easing: 'linear', fill: 'none' })
  }
}

/** Opening a card: it unfolds downwards to its new height. */
export function unfold(card: HTMLElement, fromPx: number, toPx: number): Promise<unknown> {
  return play(card, [{ height: `${fromPx}px` }, { height: `${toPx}px` }], { duration: 260, easing: EASE_OUT, fill: 'none' })
}

/** A counter changes like a numbering stamp: the old figure rolls out, the new one presses in. */
export function numberer(el: HTMLElement, direction: 'down' | 'up'): void {
  const sign = direction === 'down' ? 1 : -1
  void play(
    el,
    [{ transform: `translateY(${55 * sign}%)`, opacity: 0.2 }, { transform: 'translateY(0) scale(1.08)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }],
    { duration: 200, easing: 'ease-out', fill: 'none' },
  )
}

/** The Later tray: one more tab peeks out. */
export function peekTab(tab: HTMLElement | null): void {
  void play(tab, [{ transform: 'translateY(6px)' }, { transform: 'translateY(0)' }], { duration: 200, easing: EASE_OUT, fill: 'none' })
}

/** Inbox zero is stamped. */
export function stampZero(stamp: HTMLElement | null): void {
  void play(stamp, stampFrames('rotate(-6deg)'), { duration: 220, easing: 'ease-out', fill: 'none' })
}

/** A batch: each marked row is struck through, then they collapse one after the other. */
export async function strikeAndCollapse(rows: readonly HTMLElement[]): Promise<void> {
  await Promise.all(rows.map((row) => play(part(row, '.i-strike'), [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 120, easing: 'ease-out' })))
  await Promise.all(
    rows.map((row, i) => play(row, [{ height: `${row.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 200, delay: i * 60, easing: EASE_OUT }, true)),
  )
}
