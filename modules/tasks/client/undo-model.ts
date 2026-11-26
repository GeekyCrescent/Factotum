/**
 * Undo a Complete (design D5, «Deshacer»; crit. 2.5): what puts the card back in its column, in its
 * place, with the reminder that Done took away — and the stack of the last ones, with no DOM.
 *
 * THE PLACE is the card that followed it in its column (`before`), or, if it was the last, the one
 * before it (`after`); alone, the end of the column. The same `MoveInput` the package takes.
 *
 * THE REMINDER: moving to Done clears a reminder not yet sent (`moved()` in the package's `ops.ts`),
 * so the undo patches it back — only that one: a sent reminder stays as it was.
 *
 * THE TWO REQUESTS go in order, through the board's one queue: the move, then the patch. A move that
 * fails sends no patch.
 */

import type { Status, Task } from '../types.ts'

/** How many Completes can be undone, the newest last. */
export const UNDO_DEPTH = 10

/** The package's `MoveInput`: `before` is the card it goes in front of, `after` the one it follows. */
export interface UndoMove {
  readonly status: Status
  readonly before?: string
  readonly after?: string
}

export interface Undo {
  readonly id: string
  readonly move: UndoMove
  readonly patch?: { readonly remindAt: string }
}

/** An undo on the stack, with the number of the Complete it undoes (a failed one leaves by it). */
export interface Stacked {
  readonly seq: number
  readonly undo: Undo
}

function placeOf(id: string, column: readonly string[]): { readonly before?: string; readonly after?: string } {
  const at = column.indexOf(id)
  if (at < 0) return {}
  const next = column[at + 1]
  if (next !== undefined) return { before: next }
  const previous = column[at - 1]
  return previous === undefined ? {} : { after: previous }
}

/** `column`: the ids of the card's column, in order, with the card still in it. */
export function undoOf(task: Task, column: readonly string[]): Undo {
  const move: UndoMove = { status: task.status, ...placeOf(task.id, column) }
  // Only a reminder not yet sent (remindAt set, remindedAt not) was taken away by Done.
  if (task.remindAt === null || task.remindedAt !== null) return { id: task.id, move }
  return { id: task.id, move, patch: { remindAt: task.remindAt } }
}

export function pushUndo(stack: readonly Stacked[], undo: Undo, seq: number): readonly Stacked[] {
  return [...stack, { seq, undo }].slice(-UNDO_DEPTH)
}

/** The newest off the stack. The caller keeps `rest` AT ONCE, so a second undo takes the next one. */
export function popUndo(stack: readonly Stacked[]): { readonly top: Stacked | undefined; readonly rest: readonly Stacked[] } {
  return { top: stack[stack.length - 1], rest: stack.slice(0, -1) }
}

/** The stack without the Complete numbered `seq`: it failed, there is nothing to undo. */
export function withoutUndo(stack: readonly Stacked[], seq: number): readonly Stacked[] {
  return stack.filter((s) => s.seq !== seq)
}

export type UndoSend = (path: string, body: unknown) => Promise<{ readonly ok: boolean }>

/** The move, then the patch; a move that fails sends no patch. Resolves with whether all of it went. */
export async function sendUndo(undo: Undo, send: UndoSend): Promise<boolean> {
  const path = `tasks/${encodeURIComponent(undo.id)}`
  const moved = await send(`${path}/move`, undo.move)
  if (!moved.ok) return false
  if (undo.patch === undefined) return true
  return (await send(path, undo.patch)).ok
}

/**
 * The move as the column is NOW (`column`: its ids, the card not in it): a neighbour that has gone
 * since — completed, moved, deleted — would be a 400, so the card goes to the end of the column.
 */
export function placedIn(move: UndoMove, column: readonly string[]): UndoMove {
  const neighbour = move.before ?? move.after
  return neighbour === undefined || column.includes(neighbour) ? move : { status: move.status }
}

/**
 * The undo of a Complete, once that Complete is known (`completed`): one that failed is not undone,
 * nothing is sent. The column is read when it goes, not when the undo was asked for.
 */
export async function undoWhenDone(
  completed: Promise<boolean>,
  undo: Undo,
  columnOf: (status: Status) => readonly string[],
  send: UndoSend,
): Promise<boolean> {
  if (!(await completed)) return false
  return sendUndo({ ...undo, move: placedIn(undo.move, columnOf(undo.move.status)) }, send)
}
