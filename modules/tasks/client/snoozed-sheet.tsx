/**
 * «N snoozed» (design D6, «El cliente»; crit. 4.2): the snoozed cards, the soonest back first
 * (`snoozedOf`), each with its day of return and «Unsnooze». Opened by the chip in the bar (`header.tsx`).
 *
 * UNSNOOZE is a plain send of `{ until: null }`, no flight: the card is not on the board to fly. The
 * board's own re-read puts it back in its column and takes it off this list; the focus, which was on its
 * button, goes to the next row's (`focusAfterWake`), and when the list is empty the sheet closes and
 * `focusBack` names where the focus goes (the chip went away with the last one). A send that fails says
 * so on its row: the board's notice is behind the scrim. While a send is on its way the button is
 * `aria-disabled`, not `disabled`, so the focus stays on it.
 *
 * A card's title opens it, as anywhere — and the focus is left to the view. Opening a snoozed card does
 * not wake it, and editing it from here does not either (the daemon wakes it on a patch only once its day has come).
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { labelOf, shortDay } from './model.ts'
import { Sheet } from './sheet.tsx'
import { focusAfterWake } from './snooze-model.ts'
import { snoozePath } from './use-snooze.ts'

const without = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => new Set([...set].filter((other) => other !== id))

const TITLE_ID = 't-snoozed-title'

export function SnoozedSheet({
  tasks,
  act,
  open,
  onClose,
  focusBack,
}: {
  /** `snoozedOf(view.tasks, view.today)`: already the list, in its order. */
  readonly tasks: readonly Task[]
  readonly act: (path: string, body?: unknown) => Promise<boolean>
  readonly open: (id: string) => void
  readonly onClose: () => void
  /** Where the focus goes when the sheet closes and the chip is gone. */
  readonly focusBack: () => HTMLElement | null
}) {
  // The cards whose Unsnooze is on its way (a second tap sends nothing), and the ones whose send failed.
  const [waking, setWaking] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const list = useRef<HTMLUListElement>(null)
  // The row just woken, and the list as it was: where the focus goes once the re-read takes it off.
  const woken = useRef<{ readonly id: string; readonly ids: readonly string[] } | undefined>(undefined)
  // Closed to open a card: the view takes the focus, nothing is given back.
  const leaving = useRef(false)
  const empty = tasks.length === 0
  useEffect(() => {
    if (empty) onClose()
  }, [empty, onClose])

  useEffect(() => {
    const was = woken.current
    if (was === undefined || empty) return
    const ids = tasks.map((task) => task.id)
    if (ids.includes(was.id)) return
    woken.current = undefined
    // Only when the focus went down with the row: a focus the owner moved meanwhile is theirs.
    if (document.activeElement !== null && document.activeElement !== document.body) return
    const next = focusAfterWake(was.ids, was.id, ids)
    const button = next === undefined ? null : list.current?.querySelector<HTMLElement>(`[data-unsnooze="${CSS.escape(next)}"]`)
    ;(button ?? document.getElementById(TITLE_ID))?.focus()
  }, [tasks, empty])

  const unsnooze = async (id: string): Promise<void> => {
    if (waking.has(id)) return
    setWaking((was) => new Set([...was, id]))
    setFailed((was) => without(was, id))
    const ids = tasks.map((task) => task.id)
    const ok = await act(snoozePath(id), { until: null })
    setWaking((was) => without(was, id))
    if (ok) woken.current = { id, ids }
    else setFailed((was) => new Set([...was, id]))
  }
  const title = tasks.length === 1 ? '1 snoozed' : `${tasks.length} snoozed`
  return (
    <Sheet id={TITLE_ID} title={title} onClose={onClose} focusBack={() => (leaving.current ? false : focusBack())}>
      <ul class="t-snoozed" ref={list}>
        {tasks.map((task) => (
          <li key={task.id} class="t-snoozed-row">
            <button
              type="button"
              class="t-snoozed-open"
              onClick={() => {
                leaving.current = true
                onClose()
                open(task.id)
              }}
            >
              <span class="t-snoozed-title">{task.title}</span>
              <span class="dim-2">
                {labelOf(task.status)} · back {task.snoozedUntil === undefined ? '' : shortDay(task.snoozedUntil)}
              </span>
            </button>
            <button
              type="button"
              class="btn sm"
              data-unsnooze={task.id}
              aria-label={`Unsnooze ${task.title}`}
              aria-disabled={waking.has(task.id)}
              onClick={() => void unsnooze(task.id)}
            >
              Unsnooze
            </button>
            {failed.has(task.id) ? (
              <p class="t-snoozed-error" role="alert">
                Couldn't unsnooze {task.title}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
