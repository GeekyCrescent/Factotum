/**
 * The small parts of the review's stack (`stack.tsx`), out of it so it stays thin: the card's face, where
 * a key was pressed as the stack reads it, the stack's own keys, and the page's status line.
 *
 * THE STATUS LINE is ONE visually hidden `role="status"` on `body`, made once and never removed: it has to
 * outlive the stack, because «Closed W48» is said as the review goes away (crit. 5.4, 5.6).
 */

import { useEffect, useRef } from 'preact/hooks'
import type { Task } from '../types.ts'
import { StatusGlyph } from './glyphs.tsx'
import { isOverdue, labelOf, shortDay, type Decision } from './model.ts'
import { stackCommandOf, type StackKeyTarget } from './review-model.ts'
import { targetOf } from './use-board-keys.ts'

/** Widgets whose arrows are their own: the stack leaves them alone. */
const WIDGETS = '[role="menu"], [role="menuitem"], [role="slider"], [role="tablist"], [role="tab"], [role="radiogroup"], [role="radio"]'
/** Open over the review: the shell's drawer, or a menu. */
const OVERLAYS = '.drawer[data-open="true"], [role="menu"]'
const STATUS_ID = 't-review-status'

/** Where a key was pressed, as `stackCommandOf` reads it. */
export function stackTargetOf(event: KeyboardEvent): StackKeyTarget {
  const { tag, editable, inDialog } = targetOf(event)
  const at = event.target instanceof Element ? event.target : null
  return { tag, editable, inDialog: inDialog || document.querySelector(OVERLAYS) !== null, inWidget: at?.closest(WIDGETS) != null }
}

export interface StackKeys {
  readonly commit: (d: Decision) => boolean
  readonly takeBack: () => boolean
}

/** `→ ↑ ←` decide and `z` takes back (crit. 5.4), while the stack is on screen. The key is taken only when it did something. */
export function useStackKeys(keys: StackKeys): void {
  const latest = useRef(keys)
  latest.current = keys
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || event.defaultPrevented) return
      const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey }
      const command = stackCommandOf(event.key, mods, stackTargetOf(event))
      if (command === undefined) return
      const ran = command.kind === 'undo' ? latest.current.takeBack() : latest.current.commit(command.decision)
      if (ran) event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** The page's status line, made the first time it is asked for. */
export function statusLine(): HTMLElement {
  const found = document.getElementById(STATUS_ID)
  if (found !== null) return found
  const line = document.createElement('p')
  line.id = STATUS_ID
  line.className = 'sr-only'
  line.setAttribute('role', 'status')
  document.body.append(line)
  return line
}

export function say(text: string): void {
  statusLine().textContent = text
}

/** A carried card as the pile shows it: its column, its title, and its due date if it has one. */
export function StackFace({ task, today }: { readonly task: Task; readonly today: string }) {
  return (
    <div class="t-stack-face">
      <span class="t-stack-col dim-2">
        <StatusGlyph status={task.status === 'triage' ? 'todo' : task.status} />
        {labelOf(task.status)}
      </span>
      <span class="t-stack-title">{task.title}</span>
      {task.due === null ? null : <span class={isOverdue(task, today) ? 't-overdue' : 'dim-2'}>Due {shortDay(task.due)}</span>}
    </div>
  )
}
