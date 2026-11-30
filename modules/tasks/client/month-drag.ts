/**
 * Dragging a card from one day to another on a wide screen (spec 2026-11-28-calendario, design D7;
 * crit. 2.5, 2.9). The rules are in `month-drag-model.ts`; this measures, lifts and lets go.
 *
 *  - A press on a card's line starts it once the pointer has moved `START_PX`: before that it is a click,
 *    and the click opens the day. After a drag, the click that follows is swallowed.
 *  - THE 42 DAYS ARE MEASURED ONCE when it starts (`[data-day]`), and again only if the page scrolls.
 *  - The day under the pointer is outlined (`dropOn`; `2px solid var(--accent)` inside the cell). The
 *    screen re-renders only when that day changes.
 *  - WITH MOTION: a copy lifts (`liftCopy`, `--shadow-lift`), follows the pointer in a rAF and leans
 *    with the speed (`tiltOf`), the line it left dimmed. On release it settles on the day it lands on,
 *    or back home. REDUCED-MOTION: no copy, no tilt — only the outline (crit. 2.5).
 *  - On a drop on another day `onDrop` is called, which holds the card there while the move is on its
 *    way and puts it back with the notice if it fails (`use-month.ts`, crit. 2.9).
 *  - Escape, or the browser taking the pointer back, cancels it. One drag at a time.
 */

import type { RefObject } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import { liftCopy, settle, type Lifted } from './drag-copy.ts'
import { liftScaleAt, liftTransform, sampled, tiltOf, velocityOf } from './drag-model.ts'
import { dropOf, type CellBox } from './month-drag-model.ts'

/** How far the pointer moves before a press is a drag and not a click. */
const START_PX = 4

export interface MonthDrag {
  /** The day the card would land on, outlined. */
  readonly dropOn: string | undefined
  /** The card being dragged with a copy: its line is dimmed. */
  readonly dragging: string | undefined
  /** On `pointerdown` over a card's line that `canDrag`. */
  readonly start: (event: PointerEvent, id: string, from: string) => void
}

interface Live {
  readonly id: string
  readonly from: string
  readonly line: HTMLElement
  readonly x0: number
  readonly y0: number
  x: number
  y: number
  xs: readonly number[]
  started: boolean
  boxes: readonly CellBox[]
  lifted: Lifted | undefined
  frame: number
  to: string | undefined
}

function measure(grid: HTMLElement | null): readonly CellBox[] {
  return Array.from(grid?.querySelectorAll<HTMLElement>('[data-day]') ?? []).map((cell) => {
    const box = cell.getBoundingClientRect()
    return { date: cell.dataset.day ?? '', left: box.left, top: box.top, right: box.right, bottom: box.bottom }
  })
}

/** A click right after a drag is not a click on the day: swallowed once, in the capture phase. */
function swallowNextClick(): void {
  const stop = (event: Event): void => {
    event.stopPropagation()
    event.preventDefault()
  }
  window.addEventListener('click', stop, { capture: true, once: true })
  // A drag that ends with no click (off the window) must not eat the next real one.
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
}

export function useMonthDrag(grid: RefObject<HTMLElement>, enabled: boolean, onDrop: (id: string, to: string) => void): MonthDrag {
  const [dropOn, setDropOn] = useState<string | undefined>(undefined)
  const [dragging, setDragging] = useState<string | undefined>(undefined)
  const live = useRef<Live | undefined>(undefined)
  const drop = useRef(onDrop)
  drop.current = onDrop

  const paint = useCallback((): void => {
    const now = live.current
    if (now?.lifted === undefined) return
    const { copy, since } = now.lifted
    copy.style.transform = liftTransform(now.x - now.x0, now.y - now.y0, tiltOf(velocityOf(now.xs)), liftScaleAt(performance.now() - since))
    now.frame = requestAnimationFrame(paint)
  }, [])

  const end = useCallback((commit: boolean): void => {
    const now = live.current
    if (now === undefined) return
    live.current = undefined
    cancelAnimationFrame(now.frame)
    setDropOn(undefined)
    setDragging(undefined)
    if (!now.started) return
    swallowNextClick()
    const to = commit ? now.to : undefined
    if (to !== undefined) drop.current(now.id, to)
    const lifted = now.lifted
    if (lifted === undefined) return
    const target = to === undefined ? undefined : now.boxes.find((box) => box.date === to)
    // Lands at the top of its new day, or back where it was lifted from; then the real line shows.
    const point = target === undefined ? { left: lifted.box.left, top: lifted.box.top } : { left: target.left + 4, top: target.top + 24 }
    void settle(lifted, point)
      .catch(() => undefined)
      .finally(() => lifted.copy.remove())
  }, [])

  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const now = live.current
      if (now === undefined) return
      now.x = event.clientX
      now.y = event.clientY
      now.xs = sampled(now.xs, event.clientX)
      if (!now.started) {
        if (Math.hypot(now.x - now.x0, now.y - now.y0) < START_PX) return
        now.started = true
        now.boxes = measure(grid.current)
        if (!isReducedMotion()) {
          try {
            now.lifted = liftCopy(now.line)
            setDragging(now.id)
            now.frame = requestAnimationFrame(paint)
          } catch {
            // No copy: the drag goes on with the outline only, as with reduced motion.
            now.lifted = undefined
          }
        }
      }
      const to = dropOf(now.from, now.boxes, now.x, now.y)
      if (to !== now.to) {
        now.to = to
        setDropOn(to)
      }
    }
    const onUp = (): void => end(true)
    const onCancel = (): void => end(false)
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || live.current === undefined) return
      event.stopPropagation()
      event.preventDefault()
      end(false)
    }
    const onScroll = (): void => {
      if (live.current?.started === true) live.current.boxes = measure(grid.current)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, { capture: true })
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, { capture: true })
      window.removeEventListener('scroll', onScroll, { capture: true })
      end(false)
    }
  }, [grid, paint, end])

  const start = useCallback(
    (event: PointerEvent, id: string, from: string): void => {
      if (!enabled || live.current !== undefined || event.button !== 0) return
      const line = event.currentTarget as HTMLElement
      try {
        line.setPointerCapture(event.pointerId)
      } catch {
        // A line that cannot take the pointer still drags: the window listens.
      }
      live.current = { id, from, line, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, xs: [event.clientX], started: false, boxes: [], lifted: undefined, frame: 0, to: undefined }
    },
    [enabled],
  )

  return { dropOn, dragging, start }
}
