/**
 * A card in its column (design D11, redesign A): the title in two lines at most, and ONE line of
 * signals under it — priority, due date (red when overdue, criterion 11), «3/5» of subtasks
 * (criterion 12), the project as a dot in its hue and the area. A tap opens it; on the desktop the
 * grip drags it.
 *
 * The project is a dot, never a coloured stripe down the side (direccion-visual, «Bordes»).
 */

import type { ComponentChild, RefObject } from 'preact'
import { memo } from 'preact/compat'
import { useRef } from 'preact/hooks'
import type { Task } from '../types.ts'
import type { Dragging } from './drag.ts'
import type { Source } from './flight-model.ts'
import { PriorityGlyph } from './glyphs.tsx'
import { Icon } from './icon.tsx'
import { isOverdue, labelOf, progressOf, shortDay, type Column } from './model.ts'
import { useFlip } from './use-flip.ts'

/** A project keeps one of the six project hues, chosen by its name so it is the same on every screen. */
export function hueOf(siteId: string): number {
  let sum = 0
  for (const char of siteId) sum = (sum * 31 + char.charCodeAt(0)) % 9973
  return (sum % 6) + 1
}

/** The project as a dot in its hue and its name; `label` when the host is part of what is shown. */
export function ProjectTag({ siteId, label = siteId }: { readonly siteId: string; readonly label?: string }) {
  return <span class={`t-proj t-hue-${hueOf(siteId)}`}>{label}</span>
}

/** «3/5» with a ring that fills as the subtasks are ticked. */
function Progress({ task }: { readonly task: Task }) {
  const label = progressOf(task)
  if (label === undefined) return null
  const done = task.subtasks.filter((s) => s.done).length
  const length = 2 * Math.PI * 5
  return (
    <span class="num">
      <span class="sr-only">Subtasks done: </span>
      <svg class="t-ring" viewBox="0 0 14 14" width={13} height={13} aria-hidden="true" focusable="false">
        <circle cx="7" cy="7" r="5" />
        <circle class="t-ring-done" cx="7" cy="7" r="5" stroke-dasharray={`${(length * done) / task.subtasks.length} ${length}`} />
      </svg>
      {label}
    </span>
  )
}

/**
 * `memo`: a step of a flight re-renders the column, not every card in it. Its props are stable — the
 * task object is the read's, `open` and `grip` are callbacks of `<Board>` that do not change.
 */
export const Card = memo(function Card({
  task,
  today,
  open,
  grip,
  dragged,
  faceRef,
}: {
  readonly task: Task
  readonly today: string
  readonly open: (id: string) => void
  /** Only on the desktop: where a drag starts. */
  readonly grip?: (id: string, event: PointerEvent) => void
  readonly dragged: boolean
  /**
   * Only inside a `SwipeRow`: the card is its moving face, a `div` with `data-card-face`, and the row is
   * the `<li data-card>` that `use-flip` and `cardIn` find.
   */
  readonly faceRef?: RefObject<HTMLDivElement>
}) {
  const overdue = isOverdue(task, today)
  // Due today reads in --ask, overdue in --err: they stand out without a border or a fill (design D3).
  const dueClass = overdue ? 't-overdue' : task.due === today ? 't-due-today' : undefined
  const finished = task.status === 'done' || task.status === 'canceled'
  const classes = ['t-card', dragged ? 't-dragged' : '', finished ? 't-finished' : '', grip === undefined ? '' : 't-has-grip']
  const body = (
    <>
      <button type="button" class="t-card-open" onClick={() => open(task.id)}>
        <span class="t-card-title">{task.title}</span>
        <span class="t-card-meta">
          <PriorityGlyph priority={task.priority} labelled />
          {task.due === null ? null : (
            <span class={dueClass}>
              <Icon name={overdue ? 'warning' : 'calendar-blank'} size={13} />
              {overdue ? <span class="sr-only">Overdue, due </span> : null}
              {shortDay(task.due)}
            </span>
          )}
          <Progress task={task} />
          {task.project === null ? null : <ProjectTag siteId={task.project.siteId} />}
          {task.area === null ? null : <span>{task.area}</span>}
        </span>
      </button>
      {grip === undefined ? null : (
        // Out of the tab order: a keyboard moves a card with «Move to…» in its sheet (WCAG 2.5.7).
        <button
          type="button"
          class="t-grip"
          aria-label={`Drag ${task.title}`}
          tabIndex={-1}
          aria-hidden="true"
          onPointerDown={(event) => grip(task.id, event)}
        >
          <Icon name="dots-six-vertical" size={16} />
        </button>
      )}
    </>
  )
  const className = classes.filter((c) => c !== '').join(' ')
  if (faceRef !== undefined) {
    return (
      <div ref={faceRef} class={className} data-card-face>
        {body}
      </div>
    )
  }
  return (
    <li class={className} data-card={task.id} data-status={task.status}>
      {body}
    </li>
  )
})

/**
 * One column's cards, in order, with the drop line where a dragged card would land. The dragged card
 * keeps its place (dimmed) until it is dropped: the line is placed among the OTHER cards. A card in
 * flight is not drawn (design D1), and the others spring into its gap (`use-flip`). `isHidden` keeps
 * its identity while the same cards fly (`use-motion-board.ts`), and each `Card` is a `memo`.
 */
export function ColumnList({
  status,
  cards: all,
  today,
  open,
  dragging,
  grip,
  isHidden,
  row,
}: {
  readonly status: Column
  readonly cards: readonly Task[]
  readonly today: string
  readonly open: (id: string) => void
  readonly dragging: Dragging | undefined
  /** Only on the desktop: where a drag starts. */
  readonly grip?: (id: string, event: PointerEvent) => void
  /** A card in flight from this column (`use-motion-board.ts`). */
  readonly isHidden: (id: string, source: Source) => boolean
  /** Only on the phone: each card in its `SwipeRow` (keyed by the task's id). */
  readonly row?: (task: Task) => ComponentChild
}) {
  const cards = all.filter((task) => !isHidden(task.id, status))
  const list = useRef<HTMLUListElement>(null)
  useFlip(list, cards.map((task) => task.id).join(' '))
  const drop = dragging?.drop?.status === status ? dragging.drop.index : undefined
  const others = cards.filter((task) => task.id !== dragging?.id)
  const items = cards.map((task) =>
    row !== undefined ? (
      row(task)
    ) : (
      <Card key={task.id} task={task} today={today} open={open} dragged={task.id === dragging?.id} {...(grip === undefined ? {} : { grip })} />
    ),
  )
  const anchor = drop === undefined ? undefined : others[drop]
  const at = anchor === undefined ? items.length : cards.indexOf(anchor)
  const shown = drop === undefined ? items : [...items.slice(0, at), <li key="drop" class="t-drop-line" aria-hidden="true" />, ...items.slice(at)]
  return (
    <ul class="t-list" ref={list} aria-label={labelOf(status)}>
      {shown}
      {cards.length === 0 && drop === undefined ? <li class="t-empty dim-2">No cards in {labelOf(status)}.</li> : null}
    </ul>
  )
}
