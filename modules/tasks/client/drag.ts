/**
 * Dragging a card by its grip, in TWO AXES: the column by `clientX`, the place by `clientY` (design
 * D11). The pattern of the sessions module's drawer drag, written again here (criterion 44):
 *
 *  - ONLY THE GRIP starts a drag, and only it carries `touch-action: none`: anywhere else a tap opens
 *    the card. On the phone there is no grip at all — «Move to…» does it (criterion 7).
 *  - A line shows where the card will land; the board changes once, on release.
 *  - WITH PHYSICS (design D5, crit. 2.7): past `START_PX` a copy lifts (`drag-copy.ts`) and follows the
 *    pointer, its `translate · rotate · scale` written in the rAF below, with no re-render; it leans
 *    with the speed (`drag-model.ts`). The card's own place stays as a dimmed gap (`t-dragged`), IN the
 *    flow, so the measured boxes stay true. The cards from the drop open by the card's height
 *    (`Dragging.shift`, painted by `ColumnList`), and `dropAt` still reads the boxes of `measure()`,
 *    NOT shifted: the gap only shows the place, it never moves it — or the gap would move the card
 *    under the pointer, the drop would change, and the gap would move again: a loop that trembles.
 *  - ON RELEASE the copy lands on the line, as a flight of D1 (`onDrop` gets it and flies it): the
 *    drag stays `landing` until that flight lets go, so the line and the gap go in the frame the card
 *    shows in its place (crit. 1.6b, 1.6c). Escape, or a drop that sends nothing, flies it home.
 *  - REDUCED-MOTION (crit. 2.9): no copy and no gap — only the line, as before.
 *  - Near an edge of the board it scrolls, sideways and down, so a long column can be crossed.
 *  - Escape, or the browser taking the pointer back, cancels it. The Escape is the drag's alone: read
 *    on `window` in the capture phase and stopped there, so no view or sheet closes with it.
 *  - A copy that cannot be made (`liftCopy` throws) leaves the drag of the line only, with no gap, and
 *    is not tried again on the next move. A grip that cannot take the pointer still drags.
 *  - ONE AT A TIME, landing included: a press on a grip while a copy lands is ignored.
 *
 * Where it lands is decided by `dropAt` in `model.ts`; this only measures the screen — ONCE, when the
 * drag starts, and then shifts those boxes by what the board and the page scrolled. Measuring every
 * card on every pointer move, and re-rendering the board each time, is what a 2 000-card board cannot
 * afford (review of block K). The board re-renders only when the place under the pointer changes.
 * With `window.__tasksDebug` set, each `measure()` counts in `window.__tasksMeasureCount` (block H4).
 */

import type { RefObject } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import { lineTarget, liftCopy, settle, type Lifted, type Point } from './drag-copy.ts'
import { liftScaleAt, liftTransform, sampled, tiltOf, velocityOf, type Dragging } from './drag-model.ts'
import { dropAt, type CardBox, type Column, type ColumnBox, type Drop } from './model.ts'

/** The copies a landing flight has taken: from then on the flight removes them, not the drag. */
const flown = new WeakSet<HTMLElement>()

export type { Dragging } from './drag-model.ts'

/** How far the pointer moves before a press on the grip is a drag and not a tap. */
const START_PX = 4
/** How close to an edge the pointer has to be for the board to scroll, and how fast. */
const EDGE_PX = 48
const SCROLL_PX = 12

/** The copy and how it lands, handed to `onDrop` so the drop is a flight of D1 (`flyFrom`). */
export interface DropFlight {
  readonly copy: HTMLElement
  readonly animate: (copy: HTMLElement) => Promise<void>
}

/** What the board does with a drop: the send (resolving when it is done), or nothing to send. */
export type OnDrop = (id: string, drop: Drop, flight: DropFlight | undefined) => Promise<unknown> | undefined

/** Only with `window.__tasksDebug` set: the count of `measure()` calls, for block H4. */
interface DebugWindow {
  __tasksDebug?: unknown
  __tasksMeasureCount?: number
}

function countMeasure(): void {
  const debug = window as DebugWindow
  if (debug.__tasksDebug !== undefined) debug.__tasksMeasureCount = (debug.__tasksMeasureCount ?? 0) + 1
}

/** A column's box, and whether it scrolls with the board: the pinned rails stay put (redesign A). */
interface MeasuredColumn extends ColumnBox {
  readonly fixed: boolean
}

function measure(root: HTMLElement, strip: HTMLElement): { readonly columns: readonly MeasuredColumn[]; readonly cards: readonly CardBox[] } {
  countMeasure()
  const columns = Array.from(root.querySelectorAll<HTMLElement>('[data-column]')).map((element) => {
    const { left, right } = element.getBoundingClientRect()
    return { status: element.dataset['column'] as Column, left, right, fixed: !strip.contains(element) }
  })
  const cards = Array.from(root.querySelectorAll<HTMLElement>('[data-card]')).map((element) => {
    const { top, bottom } = element.getBoundingClientRect()
    return { id: element.dataset['card'] ?? '', status: element.dataset['status'] as Column, top, bottom }
  })
  return { columns, cards }
}

/** The element that scrolls the page vertically: the shell's, so it is found rather than named. */
function pageScroller(element: HTMLElement): HTMLElement {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

const sameDrop = (a: Drop | undefined, b: Drop | undefined): boolean => a?.status === b?.status && a?.index === b?.index

export function useBoardDrag(root: RefObject<HTMLElement>, onDrop: OnDrop) {
  const [dragging, setDragging] = useState<Dragging | undefined>(undefined)
  const stop = useRef<(() => void) | undefined>(undefined)
  // Which drag the state belongs to: a landing that ends late must not clear a newer drag.
  const session = useRef(0)
  // A copy is landing: no new drag until it lets go (the line and the gap are still the old drag's).
  const landing = useRef(false)
  // The callback of the LATEST render: a read that lands mid-drag must not leave the drop computing
  // its neighbours from the columns of the render where the drag began.
  const dropped = useRef(onDrop)
  dropped.current = onDrop
  useEffect(() => () => stop.current?.(), [])

  // Stable across renders (refs and a state setter only), so a `memo` card is not painted again for it.
  const start = useCallback((id: string, event: PointerEvent): void => {
    const board = root.current
    // One drag at a time: a second finger on another grip is ignored.
    if (board === null || event.button !== 0 || stop.current !== undefined || landing.current) return
    event.preventDefault()
    const handle = event.currentTarget as HTMLElement
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      // The pointer is already gone: its `pointerup` (or none) ends the drag as any other.
    }
    const page = pageScroller(board)
    // What scrolls sideways: the columns' strip when the board has one, else the board itself.
    const strip = board.querySelector<HTMLElement>('[data-scroll]') ?? board
    const boxes = measure(board, strip)
    const origin = { left: strip.scrollLeft, top: page.scrollTop }
    const from = { x: event.clientX, y: event.clientY }
    const token = ++session.current
    // Under reduced-motion there is no copy and no gap: the drag of before (crit. 2.9).
    const card = isReducedMotion() ? null : handle.closest<HTMLElement>('[data-card]')
    const own = boxes.cards.find((c) => c.id === id)
    let shift = card === null || own === undefined ? undefined : own.bottom - own.top
    let at = { ...from }
    let current: Dragging | undefined
    let lifted: Lifted | undefined
    let xs: readonly number[] = []
    let frame = 0

    const locate = () => {
      const dx = strip.scrollLeft - origin.left
      const dy = page.scrollTop - origin.top
      const columns = boxes.columns.map((c) => (c.fixed ? c : { ...c, left: c.left - dx, right: c.right - dx }))
      const cards = boxes.cards.map((c) => ({ ...c, top: c.top - dy, bottom: c.bottom - dy }))
      const drop = dropAt(columns, cards, at.x, at.y, id)
      if (current !== undefined && sameDrop(current.drop, drop)) return
      current = { id, drop, ...(shift === undefined ? {} : { shift }) }
      setDragging(current)
    }

    /** The copy where the pointer is, leaning with its speed and grown by its lift: no re-render. */
    const paint = () => {
      if (lifted === undefined) return
      xs = sampled(xs, at.x)
      const scale = liftScaleAt(performance.now() - lifted.since)
      lifted.copy.style.transform = liftTransform(at.x - from.x, at.y - from.y, tiltOf(velocityOf(xs)), scale)
    }

    const scroll = () => {
      frame = requestAnimationFrame(scroll)
      if (current === undefined) return
      paint()
      const box = strip.getBoundingClientRect()
      // Only over the strip itself: over the pinned rails, past its right edge, nothing scrolls.
      const over = at.x >= box.left && at.x <= box.right
      const sideways = !over ? 0 : at.x < box.left + EDGE_PX ? -SCROLL_PX : at.x > box.right - EDGE_PX ? SCROLL_PX : 0
      const down = at.y < EDGE_PX ? -SCROLL_PX : at.y > window.innerHeight - EDGE_PX ? SCROLL_PX : 0
      const before = { left: strip.scrollLeft, top: page.scrollTop }
      strip.scrollLeft += sideways
      page.scrollTop += down
      // Only when something actually scrolled: at an edge with nowhere to go, nothing is recomputed.
      if (strip.scrollLeft !== before.left || page.scrollTop !== before.top) locate()
    }

    const move = (moved: PointerEvent) => {
      at = { x: moved.clientX, y: moved.clientY }
      if (current === undefined && Math.hypot(at.x - from.x, at.y - from.y) < START_PX) return
      if (current === undefined && card !== null) lifted = lift(card)
      locate()
    }

    /** The copy, or none: a copy that cannot be made leaves the line only, with no gap (once). */
    const lift = (from: HTMLElement): Lifted | undefined => {
      try {
        return liftCopy(from)
      } catch {
        shift = undefined
        return undefined
      }
    }

    /** Where the card was, as the board and the page have scrolled since: the copy's way home. */
    const home = (copy: Lifted): Point => {
      const fixed = boxes.columns.find((c) => c.status === card?.dataset['status'])?.fixed === true
      const dx = fixed ? 0 : strip.scrollLeft - origin.left
      return { left: copy.box.left - dx, top: copy.box.top - (page.scrollTop - origin.top) }
    }
    const finish = () => {
      landing.current = false
      if (session.current === token) setDragging(undefined)
    }

    /** With a copy: it lands on the line as the drop's flight, or flies home if nothing is sent. */
    const land = (copy: Lifted, drop: Drop | undefined) => {
      landing.current = true
      try {
        landWith(copy, drop)
      } catch {
        // A throw here would leave `landing` set and every later grip ignored: the drag ends, and the copy
        // goes unless a flight already took it.
        if (!flown.has(copy.copy)) copy.copy.remove()
        finish()
      }
    }
    const landWith = (copy: Lifted, drop: Drop | undefined) => {
      let landed: () => void = () => undefined
      let animated = false
      const down = new Promise<void>((resolve) => (landed = resolve))
      const target = drop === undefined || card === null ? undefined : lineTarget(board, card, copy, drop)
      const animate = (c: HTMLElement) => {
        animated = true
        flown.add(copy.copy)
        return settle({ ...copy, copy: c }, target).finally(landed)
      }
      const sent = drop === undefined ? undefined : dropped.current(id, drop, { copy: copy.copy, animate })
      // A drop that answers without ever animating must not leave the drag landing forever, nor its copy on
      // the page. Both outcomes are handled, so a rejected drop raises nothing here.
      const unflown = () => {
        if (animated) return
        copy.copy.remove()
        landed()
      }
      sent?.then(unflown, unflown)
      if (sent === undefined) {
        // The gap closes as the copy goes back; the flight's copy is not ours to remove, this one is.
        setDragging({ id, drop: undefined, landing: true, home: true, ...(shift === undefined ? {} : { shift }) })
        void settle(copy, home(copy)).catch(() => undefined).finally(() => {
          copy.copy.remove()
          finish()
        })
        return
      }
      setDragging({ id, drop, landing: true, ...(shift === undefined ? {} : { shift }) })
      void Promise.all([down, sent]).catch(() => undefined).finally(finish)
    }

    const end = (commit: boolean) => {
      stop.current = undefined
      cancelAnimationFrame(frame)
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', cancel)
      handle.removeEventListener('lostpointercapture', cancel)
      window.removeEventListener('keydown', key, true)
      const drop = commit ? current?.drop : undefined
      if (lifted !== undefined) return land(lifted, drop)
      setDragging(undefined)
      if (drop !== undefined) void dropped.current(id, drop, undefined)
    }
    const up = () => end(true)
    const cancel = () => end(false)
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key !== 'Escape') return
      pressed.preventDefault()
      pressed.stopPropagation()
      end(false)
    }

    stop.current = cancel
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', cancel)
    handle.addEventListener('lostpointercapture', cancel)
    window.addEventListener('keydown', key, true)
    frame = requestAnimationFrame(scroll)
  }, [root])

  return { dragging, start }
}
