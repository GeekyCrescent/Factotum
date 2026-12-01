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
 *  - Escape, the window losing focus, a pointer let go out of sight (`buttons === 0`) or the browser
 *    taking the pointer back cancels it; a click on release after a cancel is swallowed too. One drag
 *    at a time, one pointer (its `pointerId`), mouse or pen only: on a touch screen a card is moved with
 *    its sheet, and a swipe on it still scrolls.
 *  - It ends by itself when it can no longer be (`enabled` false: the phone's width, a month in flight).
 */

import type { RefObject } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import { liftCopy, settle, type Lifted } from './drag-copy.ts'
import { liftScaleAt, liftTransform, sampled, tiltOf, velocityOf } from './drag-model.ts'
import { dropOf, type CellBox, type DayBounds } from './month-drag-model.ts'

/** How far the pointer moves before a press is a drag and not a click. */
const START_PX = 4
/** Where the copy settles inside the day it lands on: under the day's number. */
const LAND_DX = 4
const LAND_DY = 24

export interface MonthDrag {
  /** The day the card would land on, outlined. */
  readonly dropOn: string | undefined
  /** The card being dragged with a copy, until the copy has landed: its line is dimmed. */
  readonly dragging: string | undefined
  /** On `pointerdown` over a card's line that `canDrag`. */
  readonly start: (event: PointerEvent, id: string, from: string) => void
}

/** The drag in progress: held in a ref and changed in place, so a pointer move costs no render. */
interface Live {
  readonly id: string
  readonly from: string
  readonly line: HTMLElement
  readonly pointerId: number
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
  return Array.from(grid?.querySelectorAll<HTMLElement>('[data-day]') ?? []).flatMap((cell) => {
    const date = cell.dataset.day
    if (date === undefined || date === '') return []
    const box = cell.getBoundingClientRect()
    return [{ date, left: box.left, top: box.top, right: box.right, bottom: box.bottom }]
  })
}

/** The click that a release makes is not a click on the day: swallowed once, in the capture phase. */
function swallowNextClick(): void {
  const stop = (event: Event): void => {
    event.stopPropagation()
    event.preventDefault()
  }
  window.addEventListener('click', stop, { capture: true, once: true })
  // A release with no click after it (off the window) must not eat the next real one.
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
}

export function useMonthDrag(grid: RefObject<HTMLElement>, enabled: boolean, onDrop: (id: string, to: string) => void, bounds?: DayBounds): MonthDrag {
  const [dropOn, setDropOn] = useState<string | undefined>(undefined)
  const [dragging, setDragging] = useState<string | undefined>(undefined)
  const live = useRef<Live | undefined>(undefined)
  /** A drag cancelled with the button still down: its release must not open the day. */
  const swallowOnUp = useRef(false)
  const drop = useRef(onDrop)
  drop.current = onDrop
  const limits = useRef(bounds)
  limits.current = bounds

  const paint = useCallback((): void => {
    const now = live.current
    if (now?.lifted === undefined) return
    const { copy, since } = now.lifted
    copy.style.transform = liftTransform(now.x - now.x0, now.y - now.y0, tiltOf(velocityOf(now.xs)), liftScaleAt(performance.now() - since))
    now.frame = requestAnimationFrame(paint)
  }, [])

  /** `released`: the pointer went up now. Otherwise (Escape, blur, cancel) its release is still to come. */
  const end = useCallback((commit: boolean, released: boolean): void => {
    const now = live.current
    if (now === undefined) return
    live.current = undefined
    cancelAnimationFrame(now.frame)
    setDropOn(undefined)
    if (!now.started) return
    if (released) swallowNextClick()
    else swallowOnUp.current = true
    const to = commit ? now.to : undefined
    const lifted = now.lifted
    if (lifted !== undefined) {
      const target = to === undefined ? undefined : now.boxes.find((box) => box.date === to)
      // Lands under the number of its new day, or back where it was lifted from.
      const point = target === undefined ? { left: lifted.box.left, top: lifted.box.top } : { left: target.left + LAND_DX, top: target.top + LAND_DY }
      void settle(lifted, point)
        // An interrupted landing (the copy removed, the tab hidden) is not an error: the move is sent
        // either way, and the copy goes in `finally` whatever happened.
        .catch(() => undefined)
        .finally(() => {
          lifted.copy.remove()
          // Only this drag's dim: another may have started while this copy landed.
          setDragging((was) => (was === now.id ? undefined : was))
        })
    }
    if (to !== undefined) drop.current(now.id, to)
  }, [])

  useEffect(() => {
    const mine = (event: PointerEvent): Live | undefined => (live.current?.pointerId === event.pointerId ? live.current : undefined)
    const onMove = (event: PointerEvent): void => {
      const now = mine(event)
      if (now === undefined) return
      // The release happened where this window could not see it.
      if (event.buttons === 0) {
        end(false, true)
        return
      }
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
          } catch {
            // `liftCopy` removes a half-made copy itself: the drag goes on with the outline only.
            now.lifted = undefined
          }
          if (now.lifted !== undefined) {
            setDragging(now.id)
            now.frame = requestAnimationFrame(paint)
          }
        }
      }
      const to = dropOf(now.from, now.boxes, now.x, now.y, limits.current)
      if (to !== now.to) {
        now.to = to
        setDropOn(to)
      }
    }
    const onUp = (event: PointerEvent): void => {
      if (mine(event) !== undefined) {
        end(true, true)
        return
      }
      if (swallowOnUp.current) {
        swallowOnUp.current = false
        swallowNextClick()
      }
    }
    const onCancel = (event: PointerEvent): void => {
      if (mine(event) !== undefined) end(false, true)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || live.current === undefined) return
      event.stopPropagation()
      event.preventDefault()
      end(false, false)
    }
    // Back from another window the release was never seen here: nothing waits for it.
    const onBlur = (): void => end(false, true)
    const onScroll = (): void => {
      if (live.current?.started === true) live.current.boxes = measure(grid.current)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, { capture: true })
    window.addEventListener('blur', onBlur)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, { capture: true })
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('scroll', onScroll, { capture: true })
      end(false, false)
    }
  }, [grid, paint, end])

  // No longer possible (the phone's width, a month on its way, a move held): the drag in progress goes home.
  useEffect(() => {
    if (!enabled) end(false, false)
  }, [enabled, end])

  const start = useCallback(
    (event: PointerEvent, id: string, from: string): void => {
      if (!enabled || live.current !== undefined || event.button !== 0 || event.pointerType === 'touch') return
      // A new press: whatever release an old cancel waited for is not coming.
      swallowOnUp.current = false
      const line = event.currentTarget as HTMLElement
      try {
        line.setPointerCapture(event.pointerId)
      } catch {
        // A line that cannot take the pointer still drags: the window listens, by `pointerId`.
      }
      live.current = {
        id,
        from,
        line,
        pointerId: event.pointerId,
        x0: event.clientX,
        y0: event.clientY,
        x: event.clientX,
        y: event.clientY,
        xs: [event.clientX],
        started: false,
        boxes: [],
        lifted: undefined,
        frame: 0,
        to: undefined,
      }
    },
    [enabled],
  )

  return { dropOn, dragging, start }
}
