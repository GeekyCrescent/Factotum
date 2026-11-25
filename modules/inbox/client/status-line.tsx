/**
 * How much there is at a glance: the to-dos left, how many are urgent, what changed since the
 * previous check, and the two trays the cards go into — Later, and Tasks (which opens the board).
 */

import type { RefObject } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import { numberer, peekTab } from './motion.ts'
import type { Changes, Tally } from './pile-model.ts'

const MAX_TABS = 6

/** The numbering-stamp tick, whenever the value changes. */
function useNumberer(value: number): RefObject<HTMLElement> {
  const ref = useRef<HTMLElement>(null)
  const previous = useRef(value)
  useEffect(() => {
    if (ref.current !== null && previous.current !== value) numberer(ref.current, value < previous.current ? 'down' : 'up')
    previous.current = value
  }, [value])
  return ref
}

export interface StatusLineProps {
  readonly pending: number
  readonly urgent: number
  readonly changes: Changes
  readonly hasPrevious: boolean
  readonly tally: Tally
  readonly laterTray: RefObject<HTMLElement>
  readonly tasksTab: RefObject<HTMLElement>
  readonly canOpenTasks: boolean
  readonly onOpenTasks: () => void
}

export function StatusLine(props: StatusLineProps) {
  const { pending, urgent, changes, hasPrevious, tally } = props
  const count = useNumberer(pending)
  const later = useNumberer(tally.later)
  const sent = useNumberer(tally.tasks)
  const tabs = useRef<HTMLSpanElement>(null)
  const lastLater = useRef(tally.later)
  useEffect(() => {
    if (tally.later > lastLater.current) peekTab(tabs.current?.lastElementChild as HTMLElement | null)
    lastLater.current = tally.later
  }, [tally.later])

  return (
    <section class="i-status" aria-label="Summary">
      <div class="i-status-main">
        <span class="i-count-big num" ref={count}>
          {pending}
        </span>
        <span class="i-count-label">to do</span>
      </div>
      <div class="i-status-lines">
        <p class="i-status-sub">
          <span class={urgent > 0 ? 'i-urgent' : undefined}>{urgent} urgent</span> · {changes.fresh} new since last check
        </p>
        {hasPrevious ? (
          <p class="i-since mono">
            Since last check: {changes.gone} gone · {changes.nowUrgent} now urgent
          </p>
        ) : null}
      </div>
      <div class="i-trays">
        <span class="i-tray i-tray-later" ref={props.laterTray}>
          <span class="i-tray-tabs" ref={tabs} aria-hidden="true">
            {Array.from({ length: Math.min(tally.later, MAX_TABS) }, (_, i) => (
              <span key={i} class="i-tray-tab" />
            ))}
          </span>
          Later{' '}
          <b class="num" ref={later}>
            {tally.later}
          </b>
        </span>
        <button type="button" class="i-tray i-tray-tasks" ref={props.tasksTab as RefObject<HTMLButtonElement>} disabled={!props.canOpenTasks} onClick={props.onOpenTasks}>
          Tasks{' '}
          <b class="num" ref={sent}>
            {tally.tasks}
          </b>
        </button>
      </div>
    </section>
  )
}
