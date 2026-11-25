/** What the last action did, with Undo, for four seconds. Read out by a screen reader. */

import { useEffect } from 'preact/hooks'
import type { Toast as ToastValue } from './use-pile.ts'

const TOAST_MS = 4_000

export function Toast({ toast, onUndo, onHide }: { readonly toast: ToastValue | undefined; readonly onUndo: () => void; readonly onHide: () => void }) {
  useEffect(() => {
    if (toast === undefined) return
    const timer = setTimeout(onHide, TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast, onHide])

  return (
    <div class="i-toast" role="status" aria-live="polite">
      {toast === undefined ? null : (
        <div class="i-toast-box" key={toast.seq}>
          <span>{toast.text}</span>
          {toast.canUndo ? (
            <button type="button" onClick={onUndo}>
              Undo
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}
