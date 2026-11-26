/**
 * The task view's actions, at its foot (design D4; crit. 1.11, 1.11b). They are chosen by the card's
 * STATUS, not by where the view was opened:
 *   - a card of Triage: Accept to Todo, Accept to Backlog and Discard — the three of `useDecide`, sent
 *     with no animation (the card is in no list in view) and then back where the view came from. Never
 *     a `move`: the daemon answers `409` to one on Triage;
 *   - any other: Complete and Focus (while the card is open, as in the mockup; Focus opens
 *     `focus/<id>`), Snooze (while it is open, crit. 4.1) and Run agent (when it has a project).
 *
 * SNOOZE FROM THE VIEW opens the same sheet (`snooze-sheet.tsx`) and sends the day WITH NO FLIGHT: the
 * card is not mounted under the view (design D9), so there is nothing to sink. Once the daemon took it,
 * the view closes and the board shows without the card (crit. 4.2).
 *
 * Delete, at the very end, asks first (S10): there is no undo, and no backup (requirements §2).
 */

import type { RefObject } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import type { Edge } from './edge.ts'
import { Icon } from './icon.tsx'
import { RunAgentSheet } from './run-agent.tsx'
import { SnoozeSheet } from './snooze-sheet.tsx'
import { isOpen } from './status-model.ts'
import { decisionOf, type Decision } from './triage-model.ts'
import { snoozePath } from './use-snooze.ts'

type Act = (path: string, body?: unknown) => Promise<boolean>

const DECISIONS: readonly { readonly what: Decision; readonly label: string; readonly primary: boolean }[] = [
  { what: 'todo', label: 'Accept to Todo', primary: true },
  { what: 'backlog', label: 'Accept to Backlog', primary: false },
  { what: 'discard', label: 'Discard', primary: false },
]


export function ViewActions({
  task,
  today,
  act,
  edge,
  onComplete,
  onFocus,
  onDecided,
  onSnoozed,
}: {
  readonly task: Task
  /** The daemon's day (`view.today`, crit. 4.0): what «Tomorrow» counts from. */
  readonly today: string
  readonly act: Act
  readonly edge: Edge | undefined
  readonly onComplete: (task: Task) => void
  /** Focus mode on the card (`focus/<id>`). Without it, Focus does not show. */
  readonly onFocus?: (task: Task) => void
  /** After a decision on a card of Triage went through: back where the view was opened. */
  readonly onDecided: () => void
  /** After a snooze went through: back to the board, where the card no longer shows. */
  readonly onSnoozed: () => void
}) {
  const [busy, setBusy] = useState(false)
  if (task.status === 'triage') {
    const decide = async (what: Decision): Promise<void> => {
      setBusy(true)
      const { path, body } = decisionOf(task.id, what)
      const sent = await act(path, body)
      setBusy(false)
      if (sent) onDecided()
    }
    return (
      <div class="t-view-acts">
        {DECISIONS.map((d) => (
          <button key={d.what} type="button" class={d.primary ? 'btn primary' : 'btn'} disabled={busy} onClick={() => void decide(d.what)}>
            {d.label}
          </button>
        ))}
      </div>
    )
  }
  const canRun = edge !== undefined && task.project !== null
  if (!isOpen(task.status) && !canRun) return null
  return (
    <div class="t-view-acts">
      {canRun ? <RunAgent task={task} edge={edge} act={act} /> : null}
      {isOpen(task.status) ? <Snooze task={task} today={today} act={act} onSnoozed={onSnoozed} /> : null}
      {isOpen(task.status) && onFocus !== undefined ? (
        <button type="button" class="btn" onClick={() => onFocus(task)}>
          Focus
        </button>
      ) : null}
      {isOpen(task.status) ? (
        <button type="button" class="btn primary" onClick={() => onComplete(task)}>
          Complete
        </button>
      ) : null}
    </div>
  )
}

/** While a sheet of the view is open (`isOn`), the view under it, the one `button` is in, is `inert`. */
function useInertView(button: RefObject<HTMLElement>, isOn: boolean): void {
  useEffect(() => {
    const below = button.current?.closest('.t-view')
    if (!isOn || below == null) return
    below.setAttribute('inert', '')
    return () => below.removeAttribute('inert')
  }, [isOn])
}

/** «Snooze»: the snooze sheet over the page; a day picked is sent, and the view closes once it went. */
function Snooze({ task, today, act, onSnoozed }: { readonly task: Task; readonly today: string; readonly act: Act; readonly onSnoozed: () => void }) {
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  useInertView(button, picking)
  const pick = async (until: string): Promise<void> => {
    setBusy(true)
    const sent = await act(snoozePath(task.id), { until })
    setBusy(false)
    setPicking(false)
    // A failed send stays in the view, with its message (`act` put it in the board's error).
    if (sent) onSnoozed()
  }
  const sheet = <SnoozeSheet title={task.title} today={today} busy={busy} onPick={(until) => void pick(until)} onClose={() => (busy ? undefined : setPicking(false))} />
  return (
    <>
      <button ref={button} type="button" class="btn" onClick={() => setPicking(true)}>
        Snooze
      </button>
      {picking ? createPortal(sheet, document.body) : null}
    </>
  )
}

/** «Run agent»: a sheet over the page; while it is open the view under it is `inert`. */
function RunAgent({ task, edge, act }: { readonly task: Task; readonly edge: Edge; readonly act: Act }) {
  const [running, setRunning] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  useInertView(button, running)
  const where = edge.where
  return (
    <>
      <button
        ref={button}
        type="button"
        class="btn"
        disabled={where === undefined}
        title={where === undefined ? 'Waiting for the list of hosts' : undefined}
        onClick={() => setRunning(true)}
      >
        <Icon name="terminal-window" size={16} />
        Run agent
      </button>
      {running ? createPortal(<RunAgentSheet task={task} edge={edge} act={act} onClose={() => setRunning(false)} />, document.body) : null}
    </>
  )
}

export function Delete({ act, path, onDone }: { readonly act: Act; readonly path: string; readonly onDone: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const remove = async (): Promise<void> => {
    if (await act(`${path}/remove`)) onDone()
  }
  if (!confirming) {
    return (
      <button type="button" class="btn quiet t-delete" onClick={() => setConfirming(true)}>
        <Icon name="trash" size={16} /> Delete card
      </button>
    )
  }
  return (
    <div class="notice err">
      <div class="head">Delete this card?</div>
      <p>It cannot be undone.</p>
      <div class="acts">
        <button type="button" class="btn sm" onClick={() => void remove()}>
          Delete
        </button>
        <button type="button" class="btn sm quiet" onClick={() => setConfirming(false)}>
          Keep
        </button>
      </div>
    </div>
  )
}
