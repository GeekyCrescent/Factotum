/**
 * The board's snooze (design D6; crit. 4.1, 4.2): which card the sheet is open for, and what a pick
 * sends. Opened by the phone's swipe to the left (`swipe-row.tsx`) and by `s` on the desk
 * (`use-board-keys.ts`); the task view has its own (`task-actions.tsx`), with no flight.
 *
 * It keeps the card's ID, not a copy: the sheet and the pick read the card in `tasks` as it is NOW
 * (its status, its column). A card that left the board or is no longer open (another device, an
 * agent) closes the sheet, and a pick on it sends nothing.
 *
 * A PICK is the flight of D1 with `sink`: the card shrinks and fades where it is, and the daemon's
 * answer takes it off its column (crit. 4.2). A card that is not on screen (a filter, a tab) is sent
 * with no animation. Two taps in a row send once: `busy` (a ref, so the second tap of the same frame
 * sees it) holds until the send is answered. `begin` is stable, so the `memo` rows keep it.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { cardIn } from './fly-targets.ts'
import { MS, sink } from './motion.ts'
import { wakesOnOpen } from './snooze-model.ts'
import { isOpen } from './status-model.ts'
import type { Body } from './use-board.ts'
import type { MotionBoard } from './use-motion-board.ts'

export interface Snoozing {
  /** The card the sheet is open for, as the board has it now; none while it is closed. */
  readonly task: Task | undefined
  /** A pick is on its way: the sheet's choices are off. */
  readonly busy: boolean
  readonly begin: (task: Task) => void
  readonly pick: (until: string) => void
  readonly close: () => void
}

type Act = (path: string, body?: Body) => Promise<boolean>

export const snoozePath = (id: string): string => `tasks/${encodeURIComponent(id)}/snooze`

const sinking = (copy: HTMLElement): Promise<void> => sink(copy, MS.snooze)

/** The card `id` in `tasks`, only while it can be snoozed: the daemon answers `409` on Triage, Done and Canceled (crit. 4.5). */
const liveCard = (tasks: readonly Task[] | undefined, id: string | undefined): Task | undefined => {
  const card = id === undefined ? undefined : tasks?.find((t) => t.id === id)
  return card !== undefined && isOpen(card.status) ? card : undefined
}

export function useSnooze(fly: MotionBoard['fly'], act: Act, tasks: readonly Task[] | undefined): Snoozing {
  const [id, setId] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const task = liveCard(tasks, id)
  const begin = useCallback((card: Task): void => (isOpen(card.status) ? setId(card.id) : undefined), [])
  const close = useCallback((): void => setId(undefined), [])
  // Gone or no longer open while the sheet was up: it closes, and does not come back if the card does.
  const gone = id !== undefined && task === undefined
  useEffect(() => {
    if (gone) setId(undefined)
  }, [gone])

  const pick = (until: string): void => {
    if (sending.current) return
    setId(undefined)
    if (task === undefined) return
    sending.current = true
    setBusy(true)
    const path = snoozePath(task.id)
    const el = cardIn(task.id)
    // Neither rejects: `act` answers false, and `fly` never rejects (`use-motion-board.ts`).
    const sent: Promise<unknown> = el === null ? act(path, { until }) : fly(task.id, task.status, el, sinking, path, { until })
    void sent.finally(() => {
      sending.current = false
      setBusy(false)
    })
  }
  return { task, busy, begin, pick, close }
}

/** After a failed wake, how many more times the same opening may try (crit. 4.4: one write, once it lands). */
const WAKE_RETRIES = 1

/**
 * Opening a card that is back sends `snooze { until: null }` ONCE (crit. 4.4). The task view is keyed
 * by the card, so these refs are one opening's: the re-read that follows the send, or any re-render,
 * sends nothing more. A send that FAILS clears `sent`, so the next render that brings the card (the
 * re-read after the error, another opening) tries again — once: a second failure leaves the mark, and
 * any other change (patch, move, complete) clears it in the daemon by itself.
 */
export function useWakeOnOpen(task: Task | undefined, today: string, act: Act): void {
  const sent = useRef(false)
  const failures = useRef(0)
  useEffect(() => {
    if (task === undefined || !wakesOnOpen(task, today, sent.current)) return
    sent.current = true
    void act(snoozePath(task.id), { until: null }).then((ok) => {
      if (ok || failures.current >= WAKE_RETRIES) return
      failures.current += 1
      sent.current = false
    })
  }, [task, today, act])
}
