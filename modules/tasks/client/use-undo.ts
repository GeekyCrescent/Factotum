/**
 * The stack of Deshacer (design D5; crit. 2.5), the thin hook over `undo-model.ts`. It lives in
 * `use-motion-board`, which pushes a Complete onto it as the card flies, with the promise of its send.
 *
 * THE POP IS SYNCHRONOUS, from a ref, as in `inbox` (`use-pile.ts:undo`): two `z` in a row undo two
 * different steps, never the same one twice. The requests go through the board's one queue (`send`),
 * the move and then the patch; a move that fails sends no patch, and its message is in `board.error`.
 *
 * A COMPLETE THAT FAILED is not undone: it leaves the stack when its send fails, and an undo asked
 * for before that waits for it (`undoWhenDone`) and sends nothing. The undo's neighbour is checked
 * against the column as it is when the move goes (`placedIn`, via `columnOf`).
 *
 * The desk's `z` is `use-board-keys.ts` (crit. 2.10), with the other shortcuts: it calls `undo`.
 */

import { useCallback, useRef, useState } from 'preact/hooks'
import type { Status } from '../types.ts'
import { popUndo, pushUndo, undoWhenDone, withoutUndo, type Stacked, type Undo, type UndoSend } from './undo-model.ts'

/** The notice of the last Complete: `seq` restarts its 4 s when another comes; `title` names the card. */
export interface UndoToast {
  readonly seq: number
  readonly title: string
}

export interface Undoing {
  /** A Complete that can be undone, with its card's title and whether its send went through. */
  readonly push: (undo: Undo, title: string, completed: Promise<boolean>) => void
  /** Undoes the newest. Never rejects. `false` when there was nothing to undo. */
  readonly undo: () => boolean
  readonly toast: UndoToast | undefined
  readonly hide: () => void
}

export function useUndo(send: UndoSend, columnOf: (status: Status) => readonly string[]): Undoing {
  const stack = useRef<readonly Stacked[]>([])
  const sends = useRef<ReadonlyMap<number, Promise<boolean>>>(new Map())
  const seqs = useRef(0)
  const latest = useRef({ send, columnOf })
  latest.current = { send, columnOf }
  const [toast, setToast] = useState<UndoToast | undefined>(undefined)

  /** The stack and the sends kept in step: a send is kept only while its undo is on the stack. */
  const keep = useCallback((next: readonly Stacked[]): void => {
    stack.current = next
    const on = new Set(next.map((s) => s.seq))
    sends.current = new Map([...sends.current].filter(([seq]) => on.has(seq)))
  }, [])

  const push = useCallback((undo: Undo, title: string, completed: Promise<boolean>): void => {
    const seq = ++seqs.current
    sends.current = new Map([...sends.current, [seq, completed]])
    keep(pushUndo(stack.current, undo, seq))
    setToast({ seq, title })
    void completed.then((ok) => {
      if (ok) return
      keep(withoutUndo(stack.current, seq))
      setToast((was) => (was?.seq === seq ? undefined : was))
    })
  }, [keep])

  const undo = useCallback((): boolean => {
    const { top, rest } = popUndo(stack.current)
    const completed = top === undefined ? undefined : sends.current.get(top.seq)
    keep(rest)
    setToast(undefined)
    if (top === undefined) return false
    // `send` never rejects; a failure is already in `board.error`.
    void undoWhenDone(completed ?? Promise.resolve(true), top.undo, latest.current.columnOf, latest.current.send)
    return true
  }, [keep])

  const hide = useCallback((): void => setToast(undefined), [])
  return { push, undo, toast, hide }
}
