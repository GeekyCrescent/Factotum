/**
 * The desk's shortcuts (design D5, «Atajos»; crit. 2.10, 2.11): the thin hook over `keys-model.ts`.
 *
 * ONE `keydown` ON `window`, and only while `enabled`: the board on a desk, with no task view, no
 * «What's next?» and no other route (`<Board>` decides that). A sheet or dialog that opens over the
 * board is read at each key (`inDialog`), as `useCaptureKey` does. `N` stays in `useCaptureKey`.
 * While `paused` (a drag, or its landing) no key is the board's. A key is the board's only when its
 * command RUNS: only then is its default prevented.
 *
 * THE ORDER is read from the DOM at each key: the cards of `[data-card]` inside the desk's columns, in
 * document order — column by column and top to bottom. A card in flight is not drawn, and a flying
 * copy carries no `data-card` (it is `inert`, on `body`), so neither counts.
 *
 * - `j`/`k` move the selection (state of `<Board>`); the selected card takes the focus (`Card`).
 * - `x` is the swipe's Complete (`motion.complete`): the flight of D1 to Done in `MS.flyDesk`, onto the
 *   stack of Deshacer with «Done · Undo» (crit. 1.4, 2.5). The selection goes to its neighbour. Only
 *   on an open card (`status-model.ts`): on Triage, Done or Canceled it does nothing, selection included.
 * - `0`–`4` send `POST tasks/<id>` with `{ priority }`, only if it changes. `Enter` opens the view.
 * - `e` (or a double click on the title, `card-title.tsx`) edits the title in place; `rename` sends
 *   `{ title }`, already trimmed and checked by `renameOf`.
 * - `z` undoes the last Complete (it was `useUndoKey` of block G).
 * - `s` opens the snooze sheet for the selected card, if it is open (crit. 4.1); with the sheet up,
 *   no key is the board's (`inDialog`).
 * - `undoFromToast`: the toast's Undo button, which then gives the focus to the selected card, or to
 *   the board, and not to `body` (the button goes with the toast).
 */

import type { RefObject } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { cardIn } from './fly-targets.ts'
import { commandOf, neighbourOf, step, type Command, type KeyTarget } from './keys-model.ts'
import { isOpen } from './status-model.ts'
import type { Body } from './use-board.ts'

export interface BoardKeysInput {
  readonly enabled: boolean
  /** A drag, or its landing, is on: no shortcut. */
  readonly paused: boolean
  readonly root: RefObject<HTMLElement>
  /** The cards the board shows (after its filter): where a selected id is looked up. */
  readonly tasks: readonly Task[]
  readonly selected: string | undefined
  readonly select: (id: string | undefined) => void
  readonly open: (id: string) => void
  readonly act: (path: string, body?: Body) => Promise<boolean>
  readonly complete: (task: Task, face: HTMLElement) => void
  /** Opens the snooze sheet for a card (`use-snooze.ts`). */
  readonly snooze: (task: Task) => void
  readonly undo: () => boolean
}

/** What a `Card` needs for the selection and the edit in place: stable callbacks, so `memo` holds. */
export interface CardKeys {
  readonly selected: string | undefined
  readonly editing: string | undefined
  readonly edit: (id: string) => void
  readonly rename: (id: string, title: string) => void
  readonly cancel: () => void
}

export interface BoardKeys extends CardKeys {
  readonly undoFromToast: () => void
}

/** Widgets whose keys are their own (`keys-model.ts`). */
const WIDGETS = '[role="menu"], [role="menuitem"], [role="button"], [role="tab"], summary, label'

const taskPath = (id: string): string => `tasks/${encodeURIComponent(id)}`

/** The visible cards of the desk, column by column and top to bottom (see the top of the file). */
function orderIn(root: HTMLElement | null): readonly string[] {
  if (root === null) return []
  return Array.from(root.querySelectorAll<HTMLElement>('[data-card]')).map((el) => el.dataset['card'] ?? '').filter((id) => id !== '')
}

/** Where a key was pressed, as `keys-model.ts` reads it; the review's stack reads it too (`stack.tsx`). */
export function targetOf(event: KeyboardEvent): KeyTarget {
  const at = event.target instanceof HTMLElement ? event.target : null
  return {
    tag: at?.tagName ?? '',
    editable: at?.isContentEditable ?? false,
    inDialog: document.querySelector('.sheet, [role="dialog"]') !== null,
    inCard: at?.closest('[data-card]') != null,
    inWidget: at?.closest(WIDGETS) != null,
  }
}

export function useBoardKeys(input: BoardKeysInput): BoardKeys {
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const latest = useRef(input)
  latest.current = input
  const { select, act } = input

  /** A command on the selected card, if it is still on the board. Whether it ran. */
  const run = useCallback((command: Command, order: readonly string[]): boolean => {
    const { tasks, selected, open, complete, snooze } = latest.current
    const task = selected === undefined || !order.includes(selected) ? undefined : tasks.find((t) => t.id === selected)
    if (task === undefined) return false
    if (command.kind === 'open') open(task.id)
    else if (command.kind === 'edit') setEditing(task.id)
    else if (command.kind === 'priority') {
      if (task.priority === command.value) return false
      void act(taskPath(task.id), { priority: command.value })
    } else if (command.kind === 'complete') {
      // Checked BEFORE the selection moves: on a card that is not open, `x` touches nothing.
      const face = isOpen(task.status) ? cardIn(task.id) : null
      if (face === null) return false
      select(neighbourOf(order, task.id))
      complete(task, face)
    } else if (command.kind === 'snooze') {
      if (!isOpen(task.status)) return false
      snooze(task)
    } else return false
    return true
  }, [select, act])

  useEffect(() => {
    if (!input.enabled) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || latest.current.paused) return
      const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey }
      const command = commandOf(event.key, mods, targetOf(event))
      // Held down, only `j`/`k` repeat: a held `x` must not complete a run of cards.
      if (command === undefined || (event.repeat && command.kind !== 'select')) return
      if (ran(command)) event.preventDefault()
    }
    const ran = (command: Command): boolean => {
      if (command.kind === 'undo') return latest.current.undo()
      const order = orderIn(latest.current.root.current)
      if (command.kind !== 'select') return run(command, order)
      const next = step(order, latest.current.selected, command.step)
      if (next === undefined) return false
      select(next)
      return true
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [input.enabled, select, run])

  // Leaving the board (a view, a sheet's route) ends an edit with nothing sent.
  useEffect(() => {
    if (!input.enabled) setEditing(undefined)
  }, [input.enabled])

  const edit = useCallback((id: string): void => {
    select(id)
    setEditing(id)
  }, [select])
  const cancel = useCallback((): void => setEditing(undefined), [])
  const rename = useCallback((id: string, title: string): void => {
    setEditing(undefined)
    void act(taskPath(id), { title })
  }, [act])
  const undoFromToast = useCallback((): void => {
    const { undo, selected, root } = latest.current
    undo()
    const card = selected === undefined ? null : cardIn(selected)
    if (card !== null) card.focus()
    else root.current?.focus()
  }, [])
  return { selected: input.selected, editing, edit, rename, cancel, undoFromToast }
}
