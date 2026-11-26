/**
 * The subtasks of a card, in the task view (criterion 12). A tick, a removal or a new one goes AT ONCE,
 * like a move: it is not an edit to review in the draft.
 */

import { useRef, useState } from 'preact/hooks'
import type { BoardView, Task } from '../types.ts'
import { Icon } from './icon.tsx'
import { addedSubtasks, droppedSubtasks, progressOf, toggledSubtasks } from './model.ts'

type Act = (path: string, body?: unknown) => Promise<boolean>

/** The board's cap on subtasks: the field to add one goes at 30. */
const MAX_SUBTASKS = 30

export function Subtasks({ task, readOnly, act, path }: { readonly task: Task; readonly readOnly: boolean; readonly act: Act; readonly path: string }) {
  const [text, setText] = useState('')
  // Two Enters before the first answer would add the subtask twice.
  const adding = useRef(false)
  // Built WHEN ITS TURN COMES in the queue, from the card as the previous change left it: two quick
  // ticks both land (review of block K).
  const change = (next: (current: Task) => unknown): Promise<boolean> =>
    act(path, (latest: BoardView | undefined) => ({ subtasks: next(latest?.tasks.find((t) => t.id === task.id) ?? task) }))
  const add = async (event: Event): Promise<void> => {
    event.preventDefault()
    const trimmed = text.trim()
    if (trimmed === '' || adding.current) return
    adding.current = true
    if (await change((current) => addedSubtasks(current, trimmed))) setText('')
    adding.current = false
  }
  const progress = progressOf(task)
  return (
    <section class="t-subtasks" aria-label="Subtasks">
      <h3>
        Subtasks {progress === undefined ? null : <span class="num dim-2">{progress}</span>}
      </h3>
      <ul>
        {task.subtasks.map((subtask) => (
          <li key={subtask.id} class="t-subtask">
            <button
              type="button"
              class="icon-btn"
              role="checkbox"
              aria-checked={subtask.done}
              aria-label={subtask.text}
              disabled={readOnly}
              onClick={() => void change((current) => toggledSubtasks(current, subtask.id))}
            >
              <Icon name={subtask.done ? 'check-square' : 'square'} size={20} />
            </button>
            <span class={subtask.done ? 't-subtask-done' : undefined}>{subtask.text}</span>
            {readOnly ? null : (
              <button type="button" class="icon-btn" aria-label={`Remove ${subtask.text}`} onClick={() => void change((current) => droppedSubtasks(current, subtask.id))}>
                <Icon name="x" size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {readOnly || task.subtasks.length >= MAX_SUBTASKS ? null : (
        <form class="t-subtask-add" onSubmit={(event) => void add(event)}>
          <Icon name="plus" size={16} />
          <input
            type="text"
            value={text}
            maxLength={200}
            placeholder="Add a subtask"
            aria-label="New subtask"
            onInput={(event) => setText((event.target as HTMLInputElement).value)}
          />
          <button type="submit" class="icon-btn" aria-label="Add subtask" disabled={text.trim() === ''}>
            <Icon name="plus" size={18} />
          </button>
        </form>
      )}
    </section>
  )
}
