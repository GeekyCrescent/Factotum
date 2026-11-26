/**
 * «N snoozed» (design D6, «El cliente»; crit. 4.2): the snoozed cards, the soonest back first
 * (`snoozedOf`), each with its day of return and «Unsnooze». Opened by the chip in the bar (`header.tsx`).
 *
 * UNSNOOZE is a plain send of `{ until: null }`, no flight: the card is not on the board to fly. The
 * board's own re-read puts it back in its column and takes it off this list; when the list is empty,
 * the sheet closes. A card's title opens it, as anywhere: opening a snoozed card does not wake it, and
 * editing it from here does not either (the daemon wakes it on a patch only once its day has come).
 */

import { useEffect, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { labelOf, shortDay } from './model.ts'
import { Sheet } from './sheet.tsx'
import { snoozePath } from './use-snooze.ts'

export function SnoozedSheet({
  tasks,
  act,
  open,
  onClose,
}: {
  /** `snoozedOf(view.tasks, view.today)`: already the list, in its order. */
  readonly tasks: readonly Task[]
  readonly act: (path: string, body?: unknown) => Promise<boolean>
  readonly open: (id: string) => void
  readonly onClose: () => void
}) {
  // The cards whose Unsnooze is on its way: a second tap sends nothing.
  const [waking, setWaking] = useState<ReadonlySet<string>>(new Set())
  const empty = tasks.length === 0
  useEffect(() => {
    if (empty) onClose()
  }, [empty, onClose])

  const unsnooze = async (id: string): Promise<void> => {
    setWaking((was) => new Set([...was, id]))
    await act(snoozePath(id), { until: null })
    setWaking((was) => new Set([...was].filter((other) => other !== id)))
  }
  return (
    <Sheet id="t-snoozed-title" title={tasks.length === 1 ? '1 snoozed' : `${tasks.length} snoozed`} onClose={onClose}>
      <ul class="t-snoozed">
        {tasks.map((task) => (
          <li key={task.id} class="t-snoozed-row">
            <button
              type="button"
              class="t-snoozed-open"
              onClick={() => {
                onClose()
                open(task.id)
              }}
            >
              <span class="t-snoozed-title">{task.title}</span>
              <span class="dim-2">
                {labelOf(task.status)} · back {task.snoozedUntil === undefined ? '' : shortDay(task.snoozedUntil)}
              </span>
            </button>
            <button type="button" class="btn sm" aria-label={`Unsnooze ${task.title}`} disabled={waking.has(task.id)} onClick={() => void unsnooze(task.id)}>
              Unsnooze
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
