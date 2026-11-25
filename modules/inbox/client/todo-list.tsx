/** Every to-do of the check as a list, with what became of each one: beside the pile on a laptop. */

import { useState } from 'preact/hooks'
import type { DigestEntry } from '../types.ts'
import { Ask } from './card.tsx'
import { Icon } from './icon.tsx'
import { dueText, splitFrom, todoOrder } from './model.ts'
import { isUrgent, markKey, matches, settledAs, untilText, type Filter, type MarkIndex } from './pile-model.ts'

export interface TodoListProps {
  readonly entries: readonly DigestEntry[]
  readonly index: MarkIndex
  readonly filter: Filter
  readonly today: string
  readonly now: Date
  readonly pending: number
}

export function TodoList({ entries, index, filter, today, now, pending }: TodoListProps) {
  const [open, setOpen] = useState(true)
  const rows = todoOrder(entries).filter((entry) => matches(entry, filter))

  const stateOf = (entry: DigestEntry) => {
    const mark = settledAs(entry, index, now)
    if (mark?.state === 'done') return <span class="i-st i-st-done">Done</span>
    if (mark?.state === 'later') return <span class="i-st i-st-later">Later · {mark.until === undefined ? '' : untilText(mark.until)}</span>
    if (mark?.state === 'tasks') return <span class="i-st i-st-tasks">Sent to Tasks</span>
    if (entry.due === undefined) return null
    const due = dueText(entry.due, today)
    return <span class={due.urgent ? 'i-late' : undefined}>{due.text}</span>
  }

  return (
    <section class="i-sec i-sec-todo i-todo-list">
      <button type="button" class="i-sec-head" aria-expanded={open} aria-controls="i-section-todo" onClick={() => setOpen((was) => !was)}>
        <span class="i-swatch" aria-hidden="true" />
        <span class="i-name">To do</span>
        <span class="i-count num">{pending}</span>
        <Icon name="caret-down" size={18} class={open ? 'i-caret is-open' : 'i-caret'} />
      </button>
      {open ? (
        <ul class="i-todo-rows" id="i-section-todo">
          {rows.map((entry) => {
            const state = stateOf(entry)
            const { name, address } = splitFrom(entry.from)
            return (
              <li key={markKey(entry)} class={settledAs(entry, index, now) === undefined ? 'i-todo-row' : 'i-todo-row is-settled'}>
                <p class="i-todo-title">
                  {isUrgent(entry, today) ? <span class="i-dot" role="img" aria-label="Urgent" /> : null}
                  <Ask text={entry.ask ?? entry.subject} />
                </p>
                <p class="i-todo-meta">
                  {state}
                  {state === null ? null : ' · '}
                  {name || address} · {entry.account}
                </p>
              </li>
            )
          })}
          {rows.length === 0 ? <li class="i-todo-row dim-2">Nothing for this filter.</li> : null}
        </ul>
      ) : null}
    </section>
  )
}
