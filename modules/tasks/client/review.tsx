/**
 * The Monday review (`review`, crit. 5.1 and 5.2, design D8): it takes the place of the «Close W42»
 * sheet. A page of its own on the phone (bar and all), drawn by `<Board>` IN PLACE OF the columns, as the
 * task view and the focus are (D9) — so a Complete still in flight from `after()` keeps its board.
 * `use-review-route.ts` decides when the board comes here and when it goes back.
 *
 * On top, the summary (`activity.tsx`). Under it, the carried cards (`carriedOf`: unfinished, not
 * snoozed, In progress → Todo → Blocked), each with where it goes — on to the new cycle, Backlog or
 * Cancel. By default every card goes on. This list stands until the stack of cards (R7a).
 *
 * «Later» (and «‹ Board», which is the same) stores the deferral for this cycle and goes back. «Close
 * Wnn» sends ONE `cycles/close` with every decision (`closeMoves`); a 409 (closed on another device)
 * still reads the board again, which then has nothing to close, and the board takes it from there.
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import type { BoardView } from '../types.ts'
import { Summary } from './activity.tsx'
import { PageBar } from './bar.tsx'
import type { Api } from './contract.ts'
import { StatusGlyph } from './glyphs.tsx'
import { closeMoves, isOverdue, rangeLabel, shortDay, type Decision } from './model.ts'
import { carriedOf } from './review-model.ts'

interface Props {
  readonly api: Api
  readonly view: BoardView
  readonly today: string
  readonly act: (path: string, body?: unknown) => Promise<boolean>
  readonly error: string | undefined
  readonly onLater: () => void
  readonly pendingTotal: number
  readonly onMenu: () => void
}

export function Review({ api, view, today, act, error, onLater, pendingTotal, onMenu }: Props) {
  // The stack as the review opened: a card decided here does not leave it before the close.
  const [carried] = useState(() => carriedOf(view, today))
  const [decided, setDecided] = useState<ReadonlyMap<string, Decision>>(new Map())
  const [sending, setSending] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // The page takes the focus, as the task view does: a screen reader starts at the review.
  useEffect(() => root.current?.focus({ preventScroll: true }), [])
  const from = view.openCycle.slice(5)
  const to = view.currentCycle.slice(5)
  const where = (id: string): Decision => decided.get(id) ?? 'next'
  const allBack = carried.length > 0 && carried.every((task) => where(task.id) === 'backlog')
  const choose = (id: string, d: Decision): void => setDecided((was) => new Map(was).set(id, d))
  const all = (d: Decision): void => setDecided(new Map(carried.map((task) => [task.id, d] as const)))

  const close = async (): Promise<void> => {
    setSending(true)
    await act('cycles/close', { from: view.openCycle, moves: closeMoves(decided) })
    setSending(false)
  }

  const choices: readonly (readonly [Decision, string])[] = [['next', to], ['backlog', 'Backlog'], ['cancel', 'Cancel']]
  return (
    <>
      <PageBar title={`Close ${from}`} back={{ label: 'Board', go: onLater }} pendingTotal={pendingTotal} onMenu={onMenu} />
      <div class="t-review t-narrow t-pad" ref={root} tabIndex={-1}>
        <p class="dim-2 t-close-sub">
          {rangeLabel(view.openRange)} {view.currentCycle === view.openCycle ? 'ends this week.' : `is over; ${to} has started.`}
        </p>
        {error === undefined ? null : (
          <div class="notice err" role="alert">
            <p>{error}</p>
          </div>
        )}
        <Summary api={api} view={view} today={today} carried={carried.length} />

        {carried.length === 0 ? (
          <p class="dim-2">Nothing carried: the week closes clean.</p>
        ) : (
          <>
            <div class="t-close-lead">
              <h2 class="t-review-head">
                Carried <span class="dim-3 num">{carried.length}</span>
              </h2>
              <button type="button" class="btn quiet" onClick={() => all(allBack ? 'next' : 'backlog')}>
                {allBack ? `All to ${to}` : 'All to Backlog'}
              </button>
            </div>
            <ul class="t-close-list">
              {carried.map((task) => (
                <li key={task.id} class="t-close-row">
                  <StatusGlyph status={task.status === 'triage' ? 'todo' : task.status} />
                  <span class="t-close-text">
                    <span class="t-close-title">{task.title}</span>
                    {task.due === null ? null : <span class={isOverdue(task, today) ? 't-overdue' : 'dim-2'}>Due {shortDay(task.due)}</span>}
                  </span>
                  <span class="t-segment" role="group" aria-label={`Where ${task.title} goes`}>
                    {choices.map(([d, label]) => (
                      <button key={d} type="button" aria-pressed={where(task.id) === d} onClick={() => choose(task.id, d)}>
                        {label}
                      </button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        <div class="t-review-foot">
          <span class="t-changes">Done and canceled cards stay in the history of {from}.</span>
          <button type="button" class="btn quiet" onClick={onLater}>
            Later
          </button>
          <button type="button" class="btn primary" disabled={sending} onClick={() => void close()}>
            {sending ? 'Closing…' : `Close ${from}`}
          </button>
        </div>
      </div>
    </>
  )
}
