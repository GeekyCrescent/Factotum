/**
 * FLIP for one list (design D1, `use-flip`): when the cards of a column change, each row that moved
 * starts where it was and springs to where it is — the gap of a card that left closes, the gap of one
 * that came back (a failed send) opens.
 *
 * The tops are measured after EVERY render (layout, no paint), so a row that changed height without
 * a change of ids leaves no stale top behind; only a change of `key` animates. `offsetTop` is layout,
 * not paint, so a row still mid-spring is measured where it belongs, not where its transform has it —
 * plus the gap a drag opened (`--t-shift`), which is where the row rests while the gap is open, so the
 * frame the gap goes and the dropped card takes it, nothing jumps (design D5).
 * A row with no id is skipped. The first measure animates nothing, but a list that was measured empty
 * can still open a gap for a card that comes back.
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

function idOf(row: HTMLElement): string | undefined {
  const id = row.dataset['card']
  return id === undefined || id === '' ? undefined : id
}

/** The gap a drag opens (`--t-shift`, design D5): where the row rests, not where its transition has it. */
function gapOf(row: HTMLElement): number {
  return Number.parseFloat(row.style.getPropertyValue('--t-shift')) || 0
}

function topsOf(list: HTMLElement): ReadonlyMap<string, number> {
  // Both are offset from the same parent unless the list is that parent itself.
  const shift = (row: HTMLElement): number => (row.offsetParent === list ? 0 : list.offsetTop)
  const tops = new Map<string, number>()
  for (const row of rowsOf(list)) {
    const id = idOf(row)
    if (id !== undefined) tops.set(id, row.offsetTop - shift(row) + gapOf(row))
  }
  return tops
}

/** Each row that moved springs from where it was: `was` is the measure before the change. */
function animateMoves(list: HTMLElement, was: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>, wide: boolean): void {
  let moved = 0
  for (const row of rowsOf(list)) {
    const id = idOf(row)
    const from = id === undefined ? undefined : was.get(id)
    const to = id === undefined ? undefined : now.get(id)
    if (from === undefined || to === undefined || from === to) continue
    row.animate([{ transform: `translateY(${from - to}px)` }, { transform: 'none' }], {
      duration: wide ? MS.gapDesk : MS.gapPhone,
      easing: easing('--ease-spring'),
      delay: moved * FLIP_STAGGER_MS,
      // Held at the start while it waits its turn, or it would jump there first.
      fill: 'backwards',
      // On top of a drag's gap (`--t-shift`), not instead of it: a row in the gap stays in the gap.
      composite: 'add',
    })
    moved += 1
  }
}

export function useFlip(listRef: RefObject<HTMLElement>, key: string): void {
  const wide = useWide()
  const before = useRef<ReadonlyMap<string, number>>(new Map())
  const measured = useRef(false)
  const lastKey = useRef(key)

  // After every render: the tops stay current; only a change of the cards animates.
  useLayoutEffect(() => {
    const list = listRef.current
    if (list === null) return
    const was = before.current
    const now = topsOf(list)
    before.current = now
    const changed = lastKey.current !== key
    lastKey.current = key
    const first = !measured.current
    measured.current = true
    if (first || !changed || isReducedMotion()) return
    animateMoves(list, was, now, wide)
  })
}
