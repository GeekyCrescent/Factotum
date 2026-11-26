/**
 * A notice of what the last action did, with one button, for `TOAST_MS` (design D5, «Deshacer»):
 * «Done · Undo». Read out by a screen reader (`role="status"`, always mounted, so a new line is heard).
 *
 * `seq` is the notice: `undefined` shows nothing, and a new number restarts the 4 s. Prefixed `st-`,
 * with no shadow and no spring (requirements §5). Imports nothing from a module: `modules/shared`
 * depends on none. `inbox` keeps its own until block X.
 */

import { useEffect } from 'preact/hooks'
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
  useEffect(() => {
    if (seq === undefined) return
    const timer = setTimeout(onHide, TOAST_MS)
    return () => clearTimeout(timer)
  }, [seq, onHide])

  return (
    <div class="st-toast" role="status" aria-live="polite">
      {seq === undefined ? null : (
        <div class="st-toast-box" key={seq}>
          <span class="st-toast-text">{message}</span>
          <button type="button" class="st-toast-action" onClick={onAction}>
            {action}
          </button>
        </div>
      )}
    </div>
  )
}
