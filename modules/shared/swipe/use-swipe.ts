/**
 * The shared swipe (design D5): the thin hook over `swipe-model.ts`.
 *
 * - A start under `EDGE_GUARD_PX` from the left edge is the system's «back»: ignored (crit. 2.3).
 * - Nothing is decided until one axis passes `AXIS_SLOP_PX`. Then the axis is LOCKED for the gesture:
 *   `x` takes the pointer (`setPointerCapture`); `y` lets it go, because that is the scroll — unless
 *   `up` is one of the directions.
 * - Let go with no axis decided is a tap (`onTap`).
 * - `onCross` once per gesture, the first time it passes the threshold in a direction that is on.
 * - A new press while a gesture is still on (its `pointerup` never came) ends that one first, with
 *   its `onCancel` if it had moved: the row is never left where the old finger put it.
 *
 * IT TOUCHES NO STYLE and renders nothing: the caller paints in `onMove`, on its own ref, with no
 * re-render. `touch-action: pan-y` on the row is the caller's too, in its CSS. The row's width is
 * measured once, at the start. Imports nothing from a module: `modules/shared` depends on none.
 */

import { useEffect, useRef } from 'preact/hooks'
import { axisOf, fromEdge, outcomeOf, progressOf, type Axis, type Direction } from './swipe-model.ts'

export interface SwipeOptions {
  readonly enabled: ReadonlySet<Direction>
  /** The fraction of the row's width where a gesture crosses. */
  readonly threshold: number
  /** `dx`, `dy` along the locked axis (the other is 0), and `progress` (1 at the threshold). */
  readonly onMove: (dx: number, dy: number, progress: number) => void
  readonly onCross?: (direction: Direction) => void
  readonly onCommit: (direction: Direction) => void
  /** Let go before the threshold, in a direction that is off, or cut by the browser. */
  readonly onCancel: () => void
  readonly onTap?: () => void
}

interface Gesture {
  readonly el: HTMLElement
  readonly pointerId: number
  readonly x0: number
  readonly y0: number
  readonly width: number
  axis: Axis | undefined
  crossed: boolean
  dx: number
  dy: number
}

const MAIN_BUTTON = 0

export function useSwipe(options: SwipeOptions): { readonly onPointerDown: (event: PointerEvent) => void } {
  const latest = useRef(options)
  latest.current = options
  const stop = useRef<(() => void) | undefined>(undefined)

  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = (event: PointerEvent): void => {
    if (!event.isPrimary || event.button !== MAIN_BUTTON || fromEdge(event.clientX)) return
    stop.current?.()
    const el = event.currentTarget as HTMLElement
    const g: Gesture = {
      el, pointerId: event.pointerId, x0: event.clientX, y0: event.clientY,
      width: el.getBoundingClientRect().width, axis: undefined, crossed: false, dx: 0, dy: 0,
    }

    const release = (): void => {
      if (g.el.hasPointerCapture(g.pointerId)) g.el.releasePointerCapture(g.pointerId)
    }
    const end = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      release()
      stop.current = undefined
    }
    const lock = (axis: Axis): boolean => {
      g.axis = axis
      if (axis === 'y' && !latest.current.enabled.has('up')) {
        end() // a scroll: the browser has it (crit. 2.3)
        return false
      }
      try {
        g.el.setPointerCapture(g.pointerId)
      } catch {
        // The pointer is already gone: the next event ends the gesture.
      }
      return true
    }
    const onMove = (move: PointerEvent): void => {
      if (move.pointerId !== g.pointerId) return
      const dx = move.clientX - g.x0
      const dy = move.clientY - g.y0
      if (g.axis === undefined) {
        const axis = axisOf(dx, dy)
        if (axis === undefined || !lock(axis)) return
      }
      g.dx = g.axis === 'x' ? dx : 0
      g.dy = g.axis === 'y' ? dy : 0
      const { enabled, threshold, onMove: paint, onCross } = latest.current
      paint(g.dx, g.dy, progressOf(g.axis === 'x' ? dx : dy, g.width, threshold))
      const out = outcomeOf(g.dx, g.dy, g.width, threshold, enabled)
      if (out !== undefined && !g.crossed) {
        g.crossed = true
        onCross?.(out)
      }
    }
    const onUp = (up: PointerEvent): void => {
      if (up.pointerId !== g.pointerId) return
      end()
      const { enabled, threshold, onCommit, onCancel: back, onTap } = latest.current
      if (g.axis === undefined) {
        onTap?.()
        return
      }
      const out = outcomeOf(g.dx, g.dy, g.width, threshold, enabled)
      if (out === undefined) back()
      else onCommit(out)
    }
    const onCancel = (cancel: PointerEvent): void => {
      if (cancel.pointerId !== g.pointerId) return
      end()
      if (g.axis !== undefined) latest.current.onCancel()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    stop.current = () => {
      end()
      if (g.axis !== undefined) latest.current.onCancel()
    }
  }

  return { onPointerDown }
}
