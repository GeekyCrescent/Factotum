/**
 * A notice of what the last action did, with one button, for `TOAST_MS` (design D5, «Deshacer»):
 * «Done: <title> · Undo». Read out by a screen reader (`role="status"`, always mounted, so a new line is heard).
 *
 * `seq` is the notice: `undefined` shows nothing, and a new number restarts the 4 s. The time stops
 * while the pointer is over the notice or the focus is on its button (WCAG 2.2.1), and goes on with
 * what was left. `onHide` is read from a ref: a new callback each render does not restart it. Prefixed `st-`,
 * with no shadow and no spring (requirements §5). Imports nothing from a module: `modules/shared`
 * depends on none. `inbox` keeps its own until block X.
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import './toast.css'

export const TOAST_MS = 4_000

export function Toast({
  seq,
  message,
  action,
  onAction,
  onHide,
}: {
  readonly seq: number | undefined
  readonly message: string
  /** The button's label: «Undo». */
  readonly action: string
  readonly onAction: () => void
  /** The 4 s are up. */
  readonly onHide: () => void
}) {
  const hide = useRef(onHide)
  hide.current = onHide
  // Which notice the pointer or the focus holds: a new notice starts unheld.
  const [hovered, setHovered] = useState<number | undefined>(undefined)
  const [focused, setFocused] = useState<number | undefined>(undefined)
  const held = seq !== undefined && (hovered === seq || focused === seq)
  // What is left of the notice `left.seq`: a new notice starts with the whole `TOAST_MS`.
  const left = useRef<{ seq: number | undefined; ms: number }>({ seq: undefined, ms: TOAST_MS })

  useEffect(() => {
    if (seq === undefined || held) return
    if (left.current.seq !== seq) left.current = { seq, ms: TOAST_MS }
    const since = performance.now()
    const timer = setTimeout(() => hide.current(), left.current.ms)
    return () => {
      clearTimeout(timer)
      if (left.current.seq === seq) left.current = { seq, ms: Math.max(0, left.current.ms - (performance.now() - since)) }
    }
  }, [seq, held])

  return (
    <div class="st-toast" role="status" aria-live="polite">
      {seq === undefined ? null : (
        <div class="st-toast-box" key={seq} onPointerEnter={() => setHovered(seq)} onPointerLeave={() => setHovered(undefined)}>
          <span class="st-toast-text">{message}</span>
          <button type="button" class="st-toast-action" onClick={onAction} onFocus={() => setFocused(seq)} onBlur={() => setFocused(undefined)}>
            {action}
          </button>
        </div>
      )}
    </div>
  )
}
