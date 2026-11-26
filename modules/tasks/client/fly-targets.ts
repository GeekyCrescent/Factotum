/**
 * Where a flight starts and lands, found in the DOM by data attributes, never by class (design D1, D2).
 *
 * A CARD is looked for only inside `[data-columns]` (the desktop board, the phone's column): Today
 * paints cards too, and its own carry `data-today-card`, not `data-card`.
 *
 * DONE is the phone's `[data-tab="done"]`, or the «›» (`[data-tab-more]`) while that tab is scrolled
 * out of the strip; on the desk, the Done pin at the right edge, which is always in view.
 *
 * AN ACCEPTED TRIAGE CARD (crit. 1.8) turns towards the head of its column on the desk (the rail, if
 * the column is folded), and towards «‹ Board» (`[data-page-back]`) on the phone's Triage screen.
 */

import type { Body } from './use-board.ts'
import { labelOf, type Column } from './model.ts'
import { fade, flipTo, flyArc, MS, pulse, TAB_PULSE_SCALE } from './motion.ts'
import type { Animate, MotionBoard } from './use-motion-board.ts'

/** Sub-pixel slack for «the tab is inside its strip»: widths never meet exactly. */
const EDGE_SLACK_PX = 1

/** The card that flies: in a phone's `SwipeRow`, its face (`data-card-face`), not the row under it. */
export function cardIn(id: string): HTMLElement | null {
  const row = document.querySelector<HTMLElement>(`[data-columns] [data-card="${CSS.escape(id)}"]`)
  return row?.querySelector<HTMLElement>(':scope > [data-card-face]') ?? row
}

/** Whether a tab shows inside the strip that scrolls it sideways. */
function inStrip(el: Element): boolean {
  const strip = el.parentElement
  if (strip === null) return true
  const r = el.getBoundingClientRect()
  const s = strip.getBoundingClientRect()
  return r.left >= s.left - EDGE_SLACK_PX && r.right <= s.right + EDGE_SLACK_PX
}

/** A card of the Triage list or column, by its id. */
export function triageCardIn(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-triage-card="${CSS.escape(id)}"]`)
}

/** The phone's tab of a column, or the «›» while that tab is scrolled out of the strip. */
export function tabTarget(column: Column): Element | null {
  const tab = document.querySelector(`[data-tab="${column}"]`)
  if (tab !== null && inStrip(tab)) return tab
  return document.querySelector('[data-tab-more]') ?? tab
}

export function doneTarget(wide: boolean): Element | null {
  if (!wide) return tabTarget('done')
  // The open Done column (in the strip) and the pin both carry it; the pin comes last, and never scrolls away.
  const all = document.querySelectorAll('[data-columns] [data-column="done"]')
  return all[all.length - 1] ?? null
}

/** Where an accepted card goes on the desk: its column's head, or its rail while it is folded. */
export function columnHead(column: 'todo' | 'backlog'): Element | null {
  const col = document.querySelector(`[data-columns] [data-column="${column}"]`)
  return col?.querySelector('[data-column-head]') ?? col
}

/** Where an accepted card goes on the phone's Triage screen: «‹ Board» of its bar. */
export function pageBack(): Element | null {
  return document.querySelector('[data-page-back]')
}

/** An accept that flies (`useDecide`'s `animate`): resolves with whether the post went through. */
export type AcceptMotion = (id: string, to: 'todo' | 'backlog', card: HTMLElement, path: string, body: Body) => Promise<boolean>

/**
 * Accepting with the turn of crit. 1.8: the card's copy turns towards `target(to)` while the accept is
 * sent (`fly`, source `triage`). With no target in the DOM the copy only fades: the accept still goes.
 */
export function acceptFlight(fly: MotionBoard['fly'], target: (to: 'todo' | 'backlog') => Element | null): AcceptMotion {
  return async (id, to, card, path, body) => {
    const turn: Animate = (copy) => {
      const at = target(to)
      return at === null ? fade(copy, 1, 0, 'forwards') : flipTo(copy, at, labelOf(to), MS.accept)
    }
    const result = await fly(id, 'triage', card, turn, path, body)
    return result.ok
  }
}

/**
 * The animation of a Complete: the copy flies in an arc to Done, and Done swells as it lands (crit. 1.4).
 * With no Done in the DOM the copy only fades: it still lands, so the flight is let go.
 */
export function toDone(wide: boolean): (copy: HTMLElement) => Promise<void> {
  return async (copy) => {
    const target = doneTarget(wide)
    if (target === null) return fade(copy, 1, 0, 'forwards')
    await flyArc(copy, target, wide ? MS.flyDesk : MS.flyPhone)
    // The swell is decoration after the landing: the flight does not wait for it, and an aborted one
    // (the tab re-rendered away) has nothing to report.
    pulse(target, TAB_PULSE_SCALE, MS.tabPulse).catch(() => undefined)
  }
}
