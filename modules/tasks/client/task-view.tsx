/**
 * One card, as a page (design D4; crit. 1.11, 1.11b) — what was the sheet over the board. A `PageBar`
 * with the way back (`back`: «‹ Board», or «‹ Triage» from `triage/<id>`), the title large, the
 * properties as a list, then subtasks, notes and sessions, and the actions at the foot.
 *
 * WHERE IT IS DRAWN: `<Board>` draws it INSTEAD of its columns, never over them, and stays mounted
 * (design D9), so «Complete» can hand the flight to `after()` and the columns fly it once they are back.
 *
 * THE FIELDS (`task-fields.tsx`, from `FIELDS`) are edited in a draft and saved together; only what
 * changed is sent (`patchOf`), and a `400` names the field. While there is something to save, the foot
 * is «2 changes · Discard · Save»; otherwise it holds the actions (`task-actions.tsx`). SUBTASKS AND
 * «MOVE TO…» go at once: ticking a box is not an edit to review. «Move to… Done» is a Complete. «MOVE TO
 * DAY…» (`day-move-sheet.tsx`) goes at once too, and moves a pending reminder with the day.
 *
 * A CARD OF A CLOSED CYCLE is read from `GET /tasks/:id` and shown read-only: its history is a copy.
 *
 * HEADINGS: the bar's line is the crumb («Todo · W48»), not a heading; the card's title is the h1, and
 * Subtasks and Sessions are h2. The page is an `<article>`: the shell already draws the `<main>`.
 *
 * ESCAPE goes back, but not from inside a field, and not with changes still to save. With changes,
 * «Move to… Done» is off too: a Complete leaves the view, and would drop them without a word.
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import type { BoardView, Task } from '../types.ts'
import type { CaptureProject } from './agent-model.ts'
import { PageBar } from './bar.tsx'
import type { Api } from './contract.ts'
import type { Edge } from './edge.ts'
import { StatusGlyph } from './glyphs.tsx'
import { Icon } from './icon.tsx'
import { COLUMNS, draftOf, labelOf, messageOf, patchOf, statusOf, type Column, type Draft } from './model.ts'
import { Prop } from './prop.tsx'
import { SessionsPanel } from './sessions-panel.tsx'
import { MoveToDay } from './day-move-sheet.tsx'
import { RepeatRow } from './repeat-row.tsx'
import { Delete, ViewActions } from './task-actions.tsx'
import { Fields } from './task-fields.tsx'
import { Subtasks } from './task-subtasks.tsx'
import { useWakeOnOpen } from './use-snooze.ts'
import { originSessionOf, sourceOf } from './triage-model.ts'

type Act = (path: string, body?: unknown) => Promise<boolean>

export interface Back {
  readonly label: string
  readonly go: () => void
}

interface Props {
  readonly api: Api
  readonly id: string
  readonly view: BoardView
  /** `YYYY-MM-DD` in the board's zone: what a due date is late against. */
  readonly today: string
  readonly act: Act
  readonly error: string | undefined
  readonly back: Back
  /** «Complete», and «Move to… Done»: the board flies the card once its columns are back (crit. 1.4). */
  readonly onComplete: (task: Task) => void
  /** «Focus», on an open card: focus mode (`focus/<id>`, design D7). Without it, Focus does not show. */
  readonly onFocus?: (task: Task) => void
  readonly pendingTotal: number
  readonly onMenu: () => void
  /** The edge to the sessions module: «Run agent» and the linked sessions. Without it, neither shows. */
  readonly edge?: Edge
  /** The projects of every reachable host, for the project field; the hosts as the board stores them. */
  readonly hostProjects?: readonly CaptureProject[]
  /** The id is a series, not a card (a phone's virtual alarm, crit. 3.18b): where to go instead. */
  readonly onSeries?: () => void
}

export function TaskView(props: Props) {
  const { api, id, view, back, pendingTotal, onMenu } = props
  const live = view.tasks.find((task) => task.id === id)
  const [fetched, setFetched] = useState<Task | null | undefined>(undefined)
  const [fetchError, setFetchError] = useState<string | undefined>(undefined)
  // The card as it was last seen on the board. When it leaves — deleted from here, or its cycle
  // closed on another device — the view keeps showing it, read-only, instead of flashing «not found».
  const lastSeen = useRef<Task | undefined>(undefined)
  if (live !== undefined) lastSeen.current = live
  const neverOnBoard = lastSeen.current === undefined
  // Set by the editor on each render: Escape does not go back over changes still to save.
  const dirty = useRef(false)
  useBackOnEscape(back, dirty)
  // A card back from a snooze loses its «Back» when it is opened: one write per opening (crit. 4.4).
  useWakeOnOpen(live, props.today, props.act)

  // Never on the board: a card of a closed cycle (or of triage), read by id.
  useEffect(() => {
    if (!neverOnBoard) return
    let current = true
    api
      .get<Task>(`tasks/${encodeURIComponent(id)}`)
      .then((task) => current && setFetched(task))
      .catch((cause: unknown) => {
        if (!current) return
        if (statusOf(cause) !== 404) setFetchError(messageOf(cause))
        else if (props.onSeries === undefined) setFetched(null)
        else {
          // A virtual alarm opens with its series' id: the month of today, where the occurrence is.
          const toMonth = props.onSeries
          api
            .get(`series/${encodeURIComponent(id)}`)
            .then(
              () => current && toMonth(),
              // Only a 404 means «nothing by that id»; anything else is said as the error it is.
              (failure: unknown) => current && (statusOf(failure) === 404 ? setFetched(null) : setFetchError(messageOf(failure))),
            )
        }
      })
    return () => {
      current = false
    }
  }, [api, id, neverOnBoard])

  const task = live ?? lastSeen.current ?? fetched ?? undefined
  const readOnly = live === undefined
  const title = task === undefined ? (fetched === null ? 'Card not found' : 'Card') : crumbOf(task, readOnly)
  return (
    <>
      <PageBar title={title} heading={task === undefined} back={back} pendingTotal={pendingTotal} onMenu={onMenu} />
      {task === undefined ? (
        <div class="t-view t-narrow">
          <p class="dim-2">{fetched === null ? 'This card is not on the board any more.' : (fetchError ?? 'Loading…')}</p>
        </div>
      ) : (
        <Editor {...props} task={task} readOnly={readOnly} dirty={dirty} />
      )}
    </>
  )
}

/** Where Escape belongs to the control: a field, a select, an editable text. */
function inField(target: EventTarget | null): boolean {
  const at = target as HTMLElement | null
  return at !== null && (at.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(at.tagName))
}

/**
 * Escape goes back, as it closed the sheet — unless a sheet («Run agent») is open over the view, the
 * focus is in a field, or there are changes still to save (`dirty`).
 */
function useBackOnEscape(back: Back, dirty: { readonly current: boolean }): void {
  const go = useRef(back.go)
  go.current = back.go
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || document.querySelector('.sheet') !== null) return
      if (inField(event.target) || inField(document.activeElement) || dirty.current) return
      go.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** Where the card is: «Todo · W42», «Triage», «Done · W40 · read-only». */
function crumbOf(task: Task, readOnly: boolean): string {
  const where = [labelOf(task.status), task.cycle === null ? undefined : task.cycle.slice(5), readOnly ? 'read-only' : undefined]
  return where.filter((part) => part !== undefined).join(' · ')
}

type EditorProps = Props & { readonly task: Task; readonly readOnly: boolean; readonly dirty: { current: boolean } }

function Editor({ api, task, readOnly, view, today, act, error, back, onComplete, onFocus, edge, hostProjects, dirty }: EditorProps) {
  const [edits, setEdits] = useState<Partial<Draft>>({})
  const [saving, setSaving] = useState(false)
  const draft: Draft = { ...draftOf(task), ...edits }
  const patch = patchOf(task, draft)
  const changes = Object.keys(patch).length
  dirty.current = changes > 0
  useEffect(
    () => () => {
      dirty.current = false
    },
    [dirty],
  )
  const path = `tasks/${encodeURIComponent(task.id)}`
  const edit = (key: keyof Draft, value: string): void => setEdits((was) => ({ ...was, [key]: value }))
  // The page takes the focus as the sheet's title did: a screen reader starts at the card.
  const root = useRef<HTMLElement>(null)
  useEffect(() => root.current?.focus({ preventScroll: true }), [])

  const save = async (): Promise<void> => {
    if (changes === 0 || saving) return
    setSaving(true)
    if (await act(path, patch)) setEdits({})
    setSaving(false)
  }
  const ctx = {
    task,
    draft,
    readOnly,
    view,
    today,
    edit,
    hostProjects: hostProjects ?? (edge === undefined ? [] : ('loading' as const)),
    onEnter: () => void save(),
  }

  return (
    <article class="t-view t-narrow" ref={root} tabIndex={-1} aria-label={task.title}>
      {error === undefined ? null : (
        <div class="notice err" role="alert">
          <p>{error}</p>
        </div>
      )}
      <h1>
        <Fields place="head" ctx={ctx} />
      </h1>
      <div class="t-props">
        {task.status === 'triage' ? null : (
          <MoveTo task={task} status={task.status} readOnly={readOnly} dirty={changes > 0} act={act} path={path} onComplete={onComplete} />
        )}
        <Fields place="props" ctx={ctx} />
        {/* Another day, its pending reminder with it (spec 2026-11-28-calendario, crit. 2.4); not with changes to save. */}
        {readOnly || changes > 0 ? null : <MoveToDay card={task} today={today} act={act} error={error} />}
        {/* Repeat: its series, or «Never» (calendario crit. 4.1, 4.6); outside FIELDS, which is the draft's. */}
        {changes > 0 ? null : <RepeatRow api={api} task={task} today={today} readOnly={readOnly} act={act} error={error} />}
      </div>
      <Subtasks task={task} readOnly={readOnly} act={act} path={path} />
      <Fields place="body" ctx={ctx} />
      {edge === undefined ? null : <SessionsPanel task={task} edge={edge} readOnly={readOnly} act={act} />}
      {task.remindedAt !== null ? <p class="dim-2">Reminder sent.</p> : task.reminderMissed ? <p class="t-overdue">Reminder missed.</p> : null}
      <p class="dim-2 t-provenance">
        {task.source.kind === 'owner' ? 'Added by you' : sourceOf(task).label} · {new Date(task.createdAt).toLocaleDateString()}
        {task.completedAt === null ? '' : ` · done ${new Date(task.completedAt).toLocaleDateString()}`}
        {task.sessions.length === 0 ? '' : ` · ${task.sessions.length} linked session${task.sessions.length === 1 ? '' : 's'}`}
      </p>
      {edge === undefined ? null : <OriginSession task={task} edge={edge} />}
      {readOnly ? null : <Delete act={act} path={path} onDone={back.go} />}
      {readOnly ? null : (
        <div class="t-view-foot">
          {changes === 0 ? (
            <ViewActions task={task} today={today} act={act} edge={edge} onComplete={onComplete} {...(onFocus === undefined ? {} : { onFocus })} onDecided={back.go} onSnoozed={back.go} />
          ) : (
            <>
              <span class="t-changes num">{changes === 1 ? '1 change' : `${changes} changes`}</span>
              <button type="button" class="btn quiet" onClick={() => setEdits({})}>
                Discard
              </button>
              <button type="button" class="btn primary" disabled={saving} onClick={() => void save()}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
        </div>
      )}
    </article>
  )
}

/** «Move to…»: goes at once, like a drag — a move is not an edit to review (criterion 7). To Done, it is a Complete. */
function MoveTo({
  task,
  status: current,
  readOnly,
  dirty,
  act,
  path,
  onComplete,
}: {
  readonly task: Task
  /** The card's column: never Triage, whose cards are accepted, not moved. */
  readonly status: Column
  readonly readOnly: boolean
  /** Changes still to save: Done is off, as the foot's Complete is (a Complete leaves the view). */
  readonly dirty: boolean
  readonly act: Act
  readonly path: string
  readonly onComplete: (task: Task) => void
}) {
  const move = (status: Column): void => {
    if (status === 'done') onComplete(task)
    else void act(`${path}/move`, { status })
  }
  return (
    <Prop label="Move to…">
      <StatusGlyph status={current} />
      <select value={current} disabled={readOnly} onChange={(event) => move((event.target as HTMLSelectElement).value as Column)}>
        {COLUMNS.map((c) => (
          <option key={c.status} value={c.status} disabled={dirty && c.status === 'done' && current !== 'done'}>
            {c.label}
          </option>
        ))}
      </select>
    </Prop>
  )
}

/** An agent's card: the session that created it, one tap away (crit. 20). Waits for the hosts. */
function OriginSession({ task, edge }: { readonly task: Task; readonly edge: Edge }) {
  const origin = originSessionOf(task, edge.where)
  if (origin === undefined) return null
  return (
    <button
      type="button"
      class="btn quiet t-origin"
      onClick={() => edge.openModule('sessions', encodeURIComponent(origin.sessionId), { host: origin.host ?? null })}
    >
      <Icon name="terminal-window" size={16} />
      Open the session that created it
    </button>
  )
}
