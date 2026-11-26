/**
 * FLIP for one list (design D1, `use-flip`): when the cards of a column change, each row that moved
 * starts where it was and springs to where it is — the gap of a card that left closes, the gap of one
 * that came back (a failed send) opens.
 *
 * The tops are measured after each change of `key` and kept for the next one, so only the column that
 * changed is measured: 200 cards in another column cost nothing. `offsetTop` is layout, not paint, so a
 * row still mid-spring is measured where it belongs, not where its transform has it.
 *
 * With reduced-motion it animates nothing: the gap closes at once (requirements §0.2).
 */

import type { RefObject } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import { easing, MS } from './motion.ts'
import { useWide } from './use-board.ts'

/** Each moving row starts this much after the one before it, as the mockup's `closeGap`. */
export const FLIP_STAGGER_MS = 18

function rowsOf(list: HTMLElement): readonly HTMLElement[] {
  return Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-card]'))
}

function topsOf(list: HTMLElement): ReadonlyMap<string, number> {
  const rows = rowsOf(list)
  // Both are offset from the same parent unless the list is that parent itself.
  return new Map(rows.map((row) => [row.dataset['card'] ?? '', row.offsetTop - (row.offsetParent === list ? 0 : list.offsetTop)]))
}

export function useFlip(listRef: RefObject<HTMLElement>, key: string): void {
  const wide = useWide()
  const before = useRef<ReadonlyMap<string, number>>(new Map())

  useLayoutEffect(() => {
    const list = listRef.current
    if (list === null) return
    const was = before.current
    const now = topsOf(list)
    before.current = now
    if (was.size === 0 || isReducedMotion()) return
    let moved = 0
    for (const row of rowsOf(list)) {
      const id = row.dataset['card'] ?? ''
      const from = was.get(id)
      const to = now.get(id)
      if (from === undefined || to === undefined || from === to) continue
      row.animate([{ transform: `translateY(${from - to}px)` }, { transform: 'none' }], {
        duration: wide ? MS.gapDesk : MS.gapPhone,
        easing: easing('--ease-spring'),
        delay: moved * FLIP_STAGGER_MS,
        // Held at the start while it waits its turn, or it would jump there first.
        fill: 'backwards',
      })
      moved += 1
    }
    // Only when the cards changed: a re-render of the same list measures nothing.
  }, [key])
}
