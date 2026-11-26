/**
 * Focus mode (spec 2026-11-25, design D7; crit. 3.4, 3.5): one card filling the screen, its subtasks to
 * tick, and a countdown of 25 minutes that starts by itself. Where a card of Today goes (`focus/<id>`).
 *
 * WHERE IT IS DRAWN: `<Board>` draws it INSTEAD of its columns, as the task view, and stays mounted
 * (design D9). So «Complete» hands the flight to `after()` and goes back to `''`: the columns fly the
 * card to Done once they are there (crit. 1.4).
 *
 * THE CLOCK is the screen's, not the daemon's: a `setInterval` of 1 s that only asks the time again,
 * and stops when the focus is paused, ended or left. The countdown is `focus-model.ts`, worked out
 * from the time it is read at. NOTHING IS STORED: a reload starts again from 25 minutes.
 *
 * A CARD NO LONGER ON THE BOARD (deleted, or its cycle closed on another device) says so, with the way
 * back (crit. 3.5). A card finished elsewhere stays, without Complete.
 *
 * With reduced motion nothing here moves: the screen has no animation of its own.
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import type { BoardView, Task } from '../types.ts'
import { PageBar } from './bar.tsx'
import { clockOf, isRunning, pause, remainingMs, resume, startFocus, type FocusState } from './focus-model.ts'
import { PriorityGlyph } from './glyphs.tsx'
import { Icon } from './icon.tsx'
import { isOverdue, labelOf, shortDay } from './model.ts'
import { Subtasks } from './task-subtasks.tsx'

type Act = (path: string, body?: unknown) => Promise<boolean>

const TICK_MS = 1000

interface Props {
  readonly id: string
  readonly view: BoardView
  /** `YYYY-MM-DD` in the board's zone: what a due date is late against. */
  readonly today: string
  readonly act: Act
  readonly error: string | undefined
  /** «‹ Board», and the button of a card that is gone. */
  readonly back: () => void
  /** «Complete»: the board flies the card once its columns are back (crit. 1.4). */
  readonly onComplete: (task: Task) => void
  readonly pendingTotal: number
  readonly onMenu: () => void
}

/** A card that is still to do: Complete is offered for these. */
const isOpen = (task: Task): boolean => task.status !== 'done' && task.status !== 'canceled' && task.status !== 'triage'

export function Focus({ id, view, today, act, error, back, onComplete, pendingTotal, onMenu }: Props) {
  const task = view.tasks.find((t) => t.id === id)
  const bar = { label: 'Board', go: back }
  if (task === undefined) {
    return (
      <>
        <PageBar title="Focus" back={bar} pendingTotal={pendingTotal} onMenu={onMenu} />
        <div class="t-focus t-narrow">
          <p class="dim-2">This card is no longer on the board</p>
          <button type="button" class="btn" onClick={back}>
            <Icon name="caret-left" size={16} />
            Back to the board
          </button>
        </div>
      </>
    )
  }
  return (
    <>
      <PageBar title="Focus" heading={false} back={bar} pendingTotal={pendingTotal} onMenu={onMenu} />
      <FocusCard task={task} today={today} act={act} error={error} onComplete={onComplete} />
    </>
  )
}

function FocusCard({
  task,
  today,
  act,
  error,
  onComplete,
}: Pick<Props, 'today' | 'act' | 'error' | 'onComplete'> & { readonly task: Task }) {
  // The page takes the focus, as the task view does: a screen reader starts at the card.
  const root = useRef<HTMLElement>(null)
  useEffect(() => root.current?.focus({ preventScroll: true }), [])
  const overdue = isOverdue(task, today)
  return (
    <article class="t-focus t-narrow" ref={root} tabIndex={-1} aria-label={task.title}>
      {error === undefined ? null : (
        <div class="notice err" role="alert">
          <p>{error}</p>
        </div>
      )}
      <section class="t-focus-card">
        <h1 class="t-focus-title">{task.title}</h1>
        <p class="t-focus-meta">
          <PriorityGlyph priority={task.priority} labelled />
          <span>{labelOf(task.status)}</span>
          {task.due === null ? null : (
            <span class={overdue ? 't-overdue' : task.due === today ? 't-due-today' : undefined}>
              {overdue ? 'Overdue, due ' : 'Due '}
              {shortDay(task.due)}
            </span>
          )}
          {task.area === null ? null : <span>{task.area}</span>}
        </p>
        <Timer />
        <Subtasks task={task} readOnly={false} act={act} path={`tasks/${encodeURIComponent(task.id)}`} />
      </section>
      {isOpen(task) ? (
        <button type="button" class="btn primary t-focus-complete" onClick={() => onComplete(task)}>
          Complete
        </button>
      ) : null}
    </article>
  )
}

/** The countdown: starts at once, Pause and Resume, and stops at 00:00. */
function Timer() {
  const [state, setState] = useState<FocusState>(() => startFocus(Date.now()))
  const [now, setNow] = useState(Date.now)
  const left = remainingMs(state, now)
  const running = isRunning(state) && left > 0
  useEffect(() => {
    if (!running) return
    const tick = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(tick)
  }, [running])
  const toggle = (): void => {
    const at = Date.now()
    setState((was) => (isRunning(was) ? pause(was, at) : resume(was, at)))
    setNow(at)
  }
  return (
    <div class="t-timer">
      {/* The time is not read out each second; the button says whether it runs. */}
      <span class="t-clock num" role="timer" aria-live="off" aria-label={`${clockOf(left)} left`}>
        {clockOf(left)}
      </span>
      {left === 0 ? (
        <span class="dim-2">Time is up</span>
      ) : (
        <button type="button" class="btn" onClick={toggle}>
          {running ? 'Pause' : 'Resume'}
        </button>
      )}
    </div>
  )
}
