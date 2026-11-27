/**
 * The board's side of snoozing (design D6), out of `board.tsx` so that file stays one screen: what the
 * board shows once the snoozed cards are out (`visible`, and the overdue of those), the «N snoozed» list
 * (`snoozedOf`) — each worked out once per read (`useMemo` on the cards and the day) — and the two
 * sheets: the snooze sheet (`use-snooze.ts`) and the list (`snoozed-sheet.tsx`).
 *
 * While either is open the board's shortcuts are off (`isOpen`). When a sheet closes and the focus has
 * nowhere to go back to (the card sank, the chip left with the last one), it goes to the selected card,
 * or to the board itself (`tabIndex=-1`, `desktop.tsx`).
 */

import type { RefObject } from 'preact'
import { useCallback, useMemo, useState } from 'preact/hooks'
import type { BoardView, Task } from '../types.ts'
import { overdueOf } from './model.ts'
import { snoozedOf, visible } from './snooze-model.ts'
import { SnoozeSheet } from './snooze-sheet.tsx'
import { SnoozedSheet } from './snoozed-sheet.tsx'
import type { Body } from './use-board.ts'
import type { MotionBoard } from './use-motion-board.ts'
import { useSnooze, type Snoozing } from './use-snooze.ts'

const NONE: readonly Task[] = []

export interface BoardSnooze {
  readonly snooze: Snoozing
  /** Every card but the snoozed ones: what the columns, their counts and `j`/`k` see. */
  readonly awake: readonly Task[]
  readonly late: readonly Task[]
  readonly snoozed: readonly Task[]
  readonly listing: boolean
  readonly openList: () => void
  readonly closeList: () => void
  /** A sheet of snoozing is open: the board's shortcuts are off. */
  readonly isOpen: boolean
}

export function useBoardSnooze(view: BoardView | undefined, fly: MotionBoard['fly'], act: (path: string, body?: Body) => Promise<boolean>): BoardSnooze {
  const tasks = view?.tasks
  const today = view?.today ?? ''
  const snooze = useSnooze(fly, act, tasks)
  const [listing, setListing] = useState(false)
  const openList = useCallback(() => setListing(true), [])
  const closeList = useCallback(() => setListing(false), [])
  const awake = useMemo(() => (tasks === undefined ? NONE : visible(tasks, today)), [tasks, today])
  const late = useMemo(() => overdueOf(awake, today), [awake, today])
  const snoozed = useMemo(() => (tasks === undefined ? NONE : snoozedOf(tasks, today)), [tasks, today])
  return { snooze, awake, late, snoozed, listing, openList, closeList, isOpen: listing || snooze.task !== undefined }
}

/** The selected card, or the board; nothing on the phone, which has no board root. */
function boardFocus(root: RefObject<HTMLElement>): HTMLElement | null {
  const board = root.current
  if (board === null || !board.isConnected) return null
  return board.querySelector<HTMLElement>('[data-card][aria-current="true"]') ?? board
}

export function SnoozeSheets({
  state,
  today,
  act,
  open,
  root,
}: {
  readonly state: BoardSnooze
  readonly today: string
  readonly act: (path: string, body?: unknown) => Promise<boolean>
  readonly open: (id: string) => void
  readonly root: RefObject<HTMLElement>
}) {
  const { snooze } = state
  const focusBack = (): HTMLElement | null => boardFocus(root)
  return (
    <>
      {snooze.task === undefined ? null : (
        <SnoozeSheet title={snooze.task.title} today={today} busy={snooze.busy} onPick={snooze.pick} onClose={snooze.close} focusBack={focusBack} />
      )}
      {state.listing ? <SnoozedSheet tasks={state.snoozed} act={act} open={open} onClose={state.closeList} focusBack={focusBack} /> : null}
    </>
  )
}
