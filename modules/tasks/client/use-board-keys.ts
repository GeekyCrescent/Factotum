/**
 * The desk's shortcuts (design D5, «Atajos»; crit. 2.10, 2.11): the thin hook over `keys-model.ts`.
 *
 * ONE `keydown` ON `window`, and only while `enabled`: the board on a desk, with no task view, no
 * «What's next?» and no other route (`<Board>` decides that). A sheet or dialog that opens over the
 * board is read at each key (`inDialog`), as `useCaptureKey` does. `N` stays in `useCaptureKey`.
 *
 * THE ORDER is read from the DOM at each key: the cards of `[data-card]` inside the desk's columns, in
 * document order — column by column and top to bottom. A card in flight is not drawn, and a flying
 * copy carries no `data-card` (it is `inert`, on `body`), so neither counts.
 *
 * - `j`/`k` move the selection (state of `<Board>`); the selected card takes the focus (`Card`).
 * - `x` is the swipe's Complete (`motion.complete`): the flight of D1 to Done in `MS.flyDesk`, onto the
 *   stack of Deshacer with «Done · Undo» (crit. 1.4, 2.5). The selection goes to its neighbour.
 * - `0`–`4` send `POST tasks/<id>` with `{ priority }`, only if it changes. `Enter` opens the view.
 * - `e` (or a double click on the title, `card-title.tsx`) edits the title in place; `rename` sends
 *   `{ title }`, already trimmed and checked by `renameOf`.
 * - `z` undoes the last Complete (it was `useUndoKey` of block G). `s` is ignored until phase 4.
 */

import type { RefObject } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { cardIn } from './fly-targets.ts'
import { commandOf, neighbourOf, step, type Command } from './keys-model.ts'
import type { Body } from './use-board.ts'

export interface BoardKeysInput {
  readonly enabled: boolean
  readonly root: RefObject<HTMLElement>
  /** The cards the board shows (after its filter): where a selected id is looked up. */
  readonly tasks: readonly Task[]
  readonly selected: string | undefined
  readonly select: (id: string | undefined) => void
  readonly open: (id: string) => void
  readonly act: (path: string, body?: Body) => Promise<boolean>
  readonly complete: (task: Task, face: HTMLElement) => void
  readonly undo: () => void
}

/** What a `Card` needs for the selection and the edit in place: stable callbacks, so `memo` holds. */
export interface CardKeys {
  readonly selected: string | undefined
  readonly editing: string | undefined
  readonly edit: (id: string) => void
  readonly rename: (id: string, title: string) => void
  readonly cancel: () => void
}

const taskPath = (id: string): string => `tasks/${encodeURIComponent(id)}`

/** The visible cards of the desk, column by column and top to bottom (see the top of the file). */
function orderIn(root: HTMLElement | null): readonly string[] {
  if (root === null) return []
  return Array.from(root.querySelectorAll<HTMLElement>('[data-card]')).map((el) => el.dataset['card'] ?? '').filter((id) => id !== '')
}

function targetOf(event: KeyboardEvent): { tag: string; editable: boolean; inDialog: boolean } {
  const at = event.target instanceof HTMLElement ? event.target : null
  return {
    tag: at?.tagName ?? '',
    editable: at?.isContentEditable ?? false,
    inDialog: document.querySelector('.sheet, [role="dialog"]') !== null,
  }
}

export function useBoardKeys(input: BoardKeysInput): CardKeys {
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const latest = useRef(input)
  latest.current = input
  const { select, act } = input

  /** A command on the selected card, if it is still on the board. */
  const run = useCallback((command: Command, order: readonly string[]): void => {
    const { tasks, selected, open, complete } = latest.current
    const task = selected === undefined || !order.includes(selected) ? undefined : tasks.find((t) => t.id === selected)
    if (task === undefined) return
    if (command.kind === 'open') open(task.id)
    else if (command.kind === 'edit') setEditing(task.id)
    else if (command.kind === 'priority') {
      if (task.priority !== command.value) void act(taskPath(task.id), { priority: command.value })
    } else if (command.kind === 'complete') {
      const face = cardIn(task.id)
      if (face === null || task.status === 'done') return
      select(neighbourOf(order, task.id))
      complete(task, face)
    }
  }, [select, act])

  useEffect(() => {
    if (!input.enabled) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey }
      const command = commandOf(event.key, mods, targetOf(event))
      // Held down, only `j`/`k` repeat: a held `x` must not complete a run of cards.
      if (command === undefined || command.kind === 'snooze' || (event.repeat && command.kind !== 'select')) return
      event.preventDefault()
      if (command.kind === 'undo') return latest.current.undo()
      const order = orderIn(latest.current.root.current)
      if (command.kind === 'select') return select(step(order, latest.current.selected, command.step))
      run(command, order)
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
  return { selected: input.selected, editing, edit, rename, cancel }
}
