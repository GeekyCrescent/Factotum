/**
 * The board's snooze (design D6; crit. 4.1, 4.2): which card the sheet is open for, and what a pick
 * sends. Opened by the phone's swipe to the left (`swipe-row.tsx`) and by `s` on the desk
 * (`use-board-keys.ts`); the task view has its own (`task-actions.tsx`), with no flight.
 *
 * A PICK is the flight of D1 with `sink`: the card shrinks and fades where it is, and the daemon's
 * answer takes it off its column (crit. 4.2). A card that is not on screen (a filter, a tab) is sent
 * with no animation. `begin` is stable, so the `memo` rows keep it.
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
  /** The card the sheet is open for; none while it is closed. */
  readonly task: Task | undefined
  readonly begin: (task: Task) => void
  readonly pick: (until: string) => void
  readonly close: () => void
}

export const snoozePath = (id: string): string => `tasks/${encodeURIComponent(id)}/snooze`

const sinking = (copy: HTMLElement): Promise<void> => sink(copy, MS.snooze)

export function useSnooze(fly: MotionBoard['fly'], act: (path: string, body?: Body) => Promise<boolean>): Snoozing {
  const [task, setTask] = useState<Task | undefined>(undefined)
  // Only an open card snoozes: the daemon answers `409` on Triage, Done and Canceled (crit. 4.5).
  const begin = useCallback((card: Task): void => (isOpen(card.status) ? setTask(card) : undefined), [])
  const close = useCallback((): void => setTask(undefined), [])
  const pick = (until: string): void => {
    if (task === undefined) return
    setTask(undefined)
    const path = snoozePath(task.id)
    const el = cardIn(task.id)
    if (el === null) void act(path, { until })
    else void fly(task.id, task.status, el, sinking, path, { until })
  }
  return { task, begin, pick, close }
}

/**
 * Opening a card that is back sends `snooze { until: null }` ONCE (crit. 4.4). The task view is keyed
 * by the card, so this ref is one opening's: the re-read that follows the send, or any re-render, sends
 * nothing more. Any other change (patch, move, complete) clears the key in the daemon by itself.
 */
export function useWakeOnOpen(task: Task | undefined, today: string, act: (path: string, body?: Body) => Promise<boolean>): void {
  const sent = useRef(false)
  useEffect(() => {
    if (task === undefined || !wakesOnOpen(task, today, sent.current)) return
    sent.current = true
    void act(snoozePath(task.id), { until: null })
  }, [task, today, act])
}
