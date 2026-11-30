/**
 * «Move to day…» (spec 2026-11-28-calendario, design D7; crit. 2.4): Tomorrow, Next week and Pick a date,
 * all counted from the daemon's `today` (`reschedule-model.ts`). It sends `POST /tasks/:id/reschedule`,
 * which also moves a pending reminder; the caller re-reads afterwards and shows a failure its way (the
 * month's notice, the board's error). On a failure the sheet stays open, with the day still picked.
 *
 * `MoveToDay` is the row of the task view that opens it — only for open cards and Triage (crit. 2.8).
 */

import { useState } from 'preact/hooks'
import type { Status } from '../types.ts'
import { dayOf, shortDay } from './model.ts'
import { canMove, moveTargets, pickedDay } from './reschedule-model.ts'
import { Sheet } from './sheet.tsx'

export interface MovableCard {
  readonly id: string
  readonly title: string
  readonly status: Status
  readonly due: string | null
}

/** The path the move is posted to. */
export function reschedulePath(id: string): string {
  return `tasks/${encodeURIComponent(id)}/reschedule`
}

export function DayMoveSheet({
  card,
  today,
  onMove,
  onClose,
}: {
  readonly card: MovableCard
  readonly today: string
  /** Resolves with whether the daemon took it. */
  readonly onMove: (due: string) => Promise<boolean>
  readonly onClose: () => void
}) {
  const targets = moveTargets(today, card.due)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const picked = pickedDay(value, targets, card.due)
  const go = async (due: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    const done = await onMove(due)
    setBusy(false)
    if (done) onClose()
  }
  const choice = (label: string, due: string) => (
    <button type="button" class="btn t-move-choice" disabled={busy || due === card.due} onClick={() => void go(due)}>
      <span>{label}</span>
      <span class="num dim-2">{dayOf(due)}</span>
    </button>
  )
  return (
    <Sheet id="t-move-day-title" title="Move to day" onClose={onClose}>
      <p class="t-move-card dim-2">
        {card.title}
        {card.due === null ? null : <span class="num"> · {shortDay(card.due)}</span>}
      </p>
      <div class="t-move-choices">
        {choice('Tomorrow', targets.tomorrow)}
        {choice('Next week', targets.nextWeek)}
      </div>
      <div class="t-move-pick">
        <label class="t-move-pick-label">
          <span>Pick a date</span>
          <input type="date" min={targets.min} max={targets.max} value={value} onInput={(event) => setValue((event.target as HTMLInputElement).value)} />
        </label>
        <button type="button" class="btn primary" disabled={busy || picked === undefined} onClick={() => picked !== undefined && void go(picked)}>
          {busy ? 'Moving…' : 'Move'}
        </button>
      </div>
    </Sheet>
  )
}

/** The task view's row: «Day · Move to day…», and the sheet it opens. Nothing for Done and Canceled. */
export function MoveToDay({
  card,
  today,
  act,
}: {
  readonly card: MovableCard
  readonly today: string
  readonly act: (path: string, body?: unknown) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  if (!canMove(card.status)) return null
  return (
    <>
      <div class="t-prop">
        <span class="t-prop-k">Day</span>
        <span class="t-prop-v">
          <button type="button" class="btn sm quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            Move to day…
          </button>
        </span>
      </div>
      {open ? <DayMoveSheet card={card} today={today} onMove={(due) => act(reschedulePath(card.id), { due })} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
