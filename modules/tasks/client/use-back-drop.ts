/**
 * «Back» falls in (design D6, crit. 4.3): the first time a card that is back from a snooze is drawn in
 * this visit, `dropIn`. Which cards is `backToDrop` (`snooze-model.ts`); the `Set` of the ones already
 * dropped lives in a ref of `<Board>`, so a re-read, a tab or a filter never drops one twice, and a card
 * on another tab drops when that tab is first shown. A card that stops being back (woken, moved) leaves
 * the set (`keepBack`): if it comes back again in the same visit, it falls in again.
 *
 * It runs when the cards or what is on screen change (`screen`: the columns, the tab, the view — the
 * same few values, in the same order, each stable between those changes), before the paint: the card
 * starts above and transparent, so it is never seen in its place first. It looks in the DOM only when
 * a card is waiting to drop; one not on screen is left for a later change. Nothing is reordered here.
 */

import { useLayoutEffect, useRef } from 'preact/hooks'
import type { Task } from '../types.ts'
import { cardIn } from './fly-targets.ts'
import { dropIn, MS } from './motion.ts'
import { backToDrop, keepBack } from './snooze-model.ts'

export function useBackDrop(tasks: readonly Task[] | undefined, today: string, screen: readonly unknown[]): void {
  const seen = useRef<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    if (tasks === undefined) return
    seen.current = keepBack(tasks, today, seen.current)
    const waiting = backToDrop(tasks, today, seen.current)
    for (const id of waiting) {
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
  }, [tasks, today, ...screen])
}
