/**
 * «Back» falls in (design D6, crit. 4.3): the first time a card that is back from a snooze is drawn in
 * this visit, `dropIn`. Which cards is `backToDrop` (`snooze-model.ts`); the `Set` of the ones already
 * dropped lives in a ref of `<Board>`, so a re-read, a tab or a filter never drops one twice, and a card
 * on another tab drops when that tab is first shown.
 *
 * It runs after every render of `<Board>`, before the paint: the card starts above and transparent, so
 * it is never seen in its place first. A card not on screen (a tab, a filter, the task view) is left
 * for a later render. Nothing is reordered here: the daemon already put the card at the top.
 */

import { useLayoutEffect, useRef } from 'preact/hooks'
import type { Task } from '../types.ts'
import { cardIn } from './fly-targets.ts'
import { dropIn, MS } from './motion.ts'
import { backToDrop } from './snooze-model.ts'

export function useBackDrop(tasks: readonly Task[] | undefined, today: string): void {
  const seen = useRef<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    if (tasks === undefined) return
    for (const id of backToDrop(tasks, today, seen.current)) {
      const card = cardIn(id)
      if (card === null) continue
      seen.current = new Set([...seen.current, id])
      // An animation that cannot run (an old engine) is only decoration: the card is already in its place.
      try {
        void dropIn(card, MS.drop).catch(() => undefined)
      } catch {
        // see above
      }
    }
  })
}
