/**
 * A card on the phone's board, in the shared swipe (design D5, «swipe-row.tsx»; crit. 2.1–2.4, 2.6).
 *
 * The row is the `<li data-card>` that `use-flip` and `cardIn` find; the card is its moving face
 * (`data-card-face`), over a background in `--ok` with a check in `--on-ok` that draws itself as the
 * finger goes (`stroke-dashoffset`). Left shows `--ask-bg` (2.4).
 *
 * WHILE IT MOVES, nothing re-renders: `onMove` paints the face's `translateX(rubber(dx))` and `t-lift`
 * on refs. Crossing the threshold pulses the check and taps the phone once (`navigator.vibrate`).
 * LET GO past the threshold to the right, the face flies to Done — the same flight as the view's
 * Complete (`use-motion-board.ts:complete`). Before it, the face springs back (`--ease-spring`,
 * `MS.back`) and nothing is sent (2.2). Past it to the LEFT, the face springs back the same way and
 * the snooze sheet opens (`snooze`, crit. 4.1): the card sinks only once a day is picked.
 *
 * REDUCED-MOTION (2.6): `base.css` cancels any transform, so there is none; the background and the
 * check show in opacity, in proportion to the way, with the same threshold and the same end.
 *
 * A TAP is the card's own button, untouched (and a keyboard's Enter with it); only the click that
 * ends a swipe that MOVED the face (`shown` not 0) is swallowed. Reduced-motion is read once, when the
 * finger goes down, not on every move. `touch-action: pan-y` is in `swipe.css`: a vertical move is the scroll.
 */

import { memo } from 'preact/compat'
import { useRef } from 'preact/hooks'
import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import { rubber, type Direction } from '../../shared/swipe/swipe-model.ts'
import { useSwipe } from '../../shared/swipe/use-swipe.ts'
import type { Task } from '../types.ts'
import { Card } from './card.tsx'
import { easing, fade, HAPTIC_MS, MS, pulse, SWIPE_THRESHOLD } from './motion.ts'
import { swipeOf } from './swipe-row-model.ts'

/** How much the check swells as the gesture crosses. */
const CHECK_PULSE_SCALE = 1.25

/** Where the face is drawn: only towards a direction that is on, and resisting past the knee. */
function shownOf(dx: number, enabled: ReadonlySet<Direction>): number {
  if (dx > 0) return enabled.has('right') ? dx : 0
  return enabled.has('left') ? dx : 0
}

export const SwipeRow = memo(function SwipeRow({
  task,
  today,
  open,
  complete,
  snooze,
}: {
  readonly task: Task
  readonly today: string
  readonly open: (id: string) => void
  /** `use-motion-board.ts:complete`: stable, so the row stays a `memo`. */
  readonly complete: (task: Task, face: HTMLElement) => void
  /** `use-snooze.ts:begin`: opens the snooze sheet; stable too. */
  readonly snooze: (task: Task) => void
}) {
  const face = useRef<HTMLDivElement>(null)
  const under = useRef<HTMLDivElement>(null)
  const check = useRef<SVGSVGElement>(null)
  const tick = useRef<SVGPathElement>(null)
  const width = useRef(0)
  const swiped = useRef(false)
  const reduced = useRef(false)
  // Only an open card swipes (`swipe-row-model.ts`); in Done and Canceled the row does not move.
  const enabled = swipeOf(task.status)

  const paint = (dx: number, progress: number): void => {
    const [f, u, c, t] = [face.current, under.current, check.current, tick.current]
    if (f === null || u === null || c === null || t === null) return
    const shown = shownOf(dx, enabled)
    if (shown !== 0) swiped.current = true
    const p = Math.min(progress, 1)
    u.dataset['side'] = shown < 0 ? 'left' : 'right'
    t.style.strokeDashoffset = String(1 - p)
    if (reduced.current) {
      u.style.opacity = String(shown === 0 ? 0 : p)
      c.style.opacity = String(p)
      return
    }
    u.style.opacity = shown === 0 ? '0' : '1'
    f.classList.add('t-lift')
    f.style.transform = `translateX(${rubber(shown, width.current)}px)`
  }

  const back = (): void => {
    const [f, u, c, t] = [face.current, under.current, check.current, tick.current]
    if (f === null || u === null || c === null || t === null) return
    const from = f.style.transform
    const shade = Number(u.style.opacity || 0)
    f.style.transform = ''
    f.classList.remove('t-lift')
    u.style.opacity = ''
    c.style.opacity = ''
    t.style.strokeDashoffset = ''
    if (shade === 0) return
    if (reduced.current) {
      void fade(u, shade, 0, 'none').catch(() => undefined)
      return
    }
    // The face springs home, and the background goes with it, not before.
    const timing = { duration: MS.back, easing: easing('--ease-spring') }
    if (from !== '') f.animate([{ transform: from }, { transform: 'translateX(0)' }], timing)
    u.animate([{ opacity: shade }, { opacity: 0 }], { duration: MS.back, easing: easing('--ease-out') })
  }

  const swipe = useSwipe({
    enabled,
    threshold: SWIPE_THRESHOLD,
    onMove: (dx, _dy, progress) => paint(dx, progress),
    onCross: () => {
      if (check.current !== null) void pulse(check.current, CHECK_PULSE_SCALE, MS.checkPulse).catch(() => undefined)
      navigator.vibrate?.(HAPTIC_MS)
    },
    onCommit: (direction) => {
      const f = face.current
      if (direction === 'left') {
        back()
        return snooze(task)
      }
      if (direction !== 'right' || f === null) return back()
      // The copy is made from the face as it is now; the row is hidden on the next render.
      complete(task, f)
      // Only if it was not (nothing could fly): the face must not stay where the finger left it.
      requestAnimationFrame(() => {
        if (face.current?.isConnected === true) back()
      })
    },
    onCancel: back,
  })

  const down = (event: PointerEvent): void => {
    swiped.current = false
    reduced.current = isReducedMotion()
    width.current = (event.currentTarget as HTMLElement).getBoundingClientRect().width
    swipe.onPointerDown(event)
  }
  // The click that ends a swipe is not a tap. A keyboard's click (`detail` 0) always goes through.
  const onClickCapture = (event: MouseEvent): void => {
    if (swiped.current && event.detail > 0) {
      event.preventDefault()
      event.stopPropagation()
    }
    swiped.current = false
  }

  return (
    <li class="t-swipe" data-card={task.id} data-status={task.status} {...(enabled.size === 0 ? {} : { onPointerDown: down })} onClickCapture={onClickCapture}>
      <div class="t-swipe-under" ref={under} aria-hidden="true">
        <svg class="t-swipe-check" ref={check} viewBox="0 0 24 24" width={28} height={28} focusable="false">
          <path ref={tick} d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
        </svg>
      </div>
      <Card task={task} today={today} open={open} dragged={false} faceRef={face} />
    </li>
  )
})
