/**
 * The stack of Deshacer (design D5; crit. 2.5), the thin hook over `undo-model.ts`. It lives in
 * `use-motion-board`, which pushes a Complete onto it as the card flies.
 *
 * THE POP IS SYNCHRONOUS, from a ref, as in `inbox` (`use-pile.ts:undo`): two `z` in a row undo two
 * different steps, never the same one twice. The requests go through the board's one queue (`send`),
 * the move and then the patch; a move that fails sends no patch, and its message is in `board.error`.
 *
 * The desk's `z` is `use-board-keys.ts` (crit. 2.10), with the other shortcuts: it calls `undo`.
 */

import { useCallback, useRef, useState } from 'preact/hooks'
import { popUndo, pushUndo, sendUndo, withoutUndo, type Stacked, type Undo, type UndoSend } from './undo-model.ts'

/** The notice of the last Complete: `seq` restarts its 4 s when another comes. */
export interface UndoToast {
  readonly seq: number
}

export interface Undoing {
  /** A Complete that can be undone: on the stack, and the notice shows. Gives its number. */
  readonly push: (undo: Undo) => number
  /** That Complete failed: off the stack, and its notice goes. */
  readonly drop: (seq: number) => void
  /** Undoes the newest. Never rejects. */
  readonly undo: () => void
  readonly toast: UndoToast | undefined
  readonly hide: () => void
}

export function useUndo(send: UndoSend): Undoing {
  const stack = useRef<readonly Stacked[]>([])
  const seqs = useRef(0)
  const [toast, setToast] = useState<UndoToast | undefined>(undefined)

  const push = useCallback((undo: Undo): number => {
    const seq = ++seqs.current
    stack.current = pushUndo(stack.current, undo, seq)
    setToast({ seq })
    return seq
  }, [])

  const drop = useCallback((seq: number): void => {
    stack.current = withoutUndo(stack.current, seq)
    setToast((was) => (was?.seq === seq ? undefined : was))
  }, [])

  const undo = useCallback((): void => {
    const { top, rest } = popUndo(stack.current)
    stack.current = rest
    setToast(undefined)
    if (top === undefined) return
    // `send` never rejects; a failure is already in `board.error`.
    void sendUndo(top.undo, send)
  }, [send])

  const hide = useCallback((): void => setToast(undefined), [])
  return { push, drop, undo, toast, hide }
}
