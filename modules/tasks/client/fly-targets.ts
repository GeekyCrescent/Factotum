/**
 * Where a flight starts and lands, found in the DOM by data attributes, never by class (design D1, D2).
 *
 * A CARD is looked for only inside `[data-columns]` (the desktop board, the phone's column): Today
 * paints cards too, and its own carry `data-today-card`, not `data-card`.
 *
 * DONE is the phone's `[data-tab="done"]`, or the «›» (`[data-tab-more]`) while that tab is scrolled
 * out of the strip; on the desk, the Done pin at the right edge, which is always in view.
 */

import { fade, flyArc, MS, pulse, TAB_PULSE_SCALE } from './motion.ts'

/** Sub-pixel slack for «the tab is inside its strip»: widths never meet exactly. */
const EDGE_SLACK_PX = 1

export function cardIn(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-columns] [data-card="${CSS.escape(id)}"]`)
}

/** Whether a tab shows inside the strip that scrolls it sideways. */
function inStrip(el: Element): boolean {
  const strip = el.parentElement
  if (strip === null) return true
  const r = el.getBoundingClientRect()
  const s = strip.getBoundingClientRect()
  return r.left >= s.left - EDGE_SLACK_PX && r.right <= s.right + EDGE_SLACK_PX
}

export function doneTarget(wide: boolean): Element | null {
  if (wide) {
    // The open Done column (in the strip) and the pin both carry it; the pin comes last, and never scrolls away.
    const all = document.querySelectorAll('[data-columns] [data-column="done"]')
    return all[all.length - 1] ?? null
  }
  const tab = document.querySelector('[data-tab="done"]')
  if (tab !== null && inStrip(tab)) return tab
  return document.querySelector('[data-tab-more]') ?? tab
}

/**
 * The animation of a Complete: the copy flies in an arc to Done, and Done swells as it lands (crit. 1.4).
 * With no Done in the DOM the copy only fades: it still lands, so the flight is let go.
 */
export function toDone(wide: boolean): (copy: HTMLElement) => Promise<void> {
  return async (copy) => {
    const target = doneTarget(wide)
    if (target === null) return fade(copy, 1, 0)
    await flyArc(copy, target, wide ? MS.flyDesk : MS.flyPhone)
    // The swell is decoration after the landing: the flight does not wait for it, and an aborted one
    // (the tab re-rendered away) has nothing to report.
    pulse(target, TAB_PULSE_SCALE, MS.tabPulse).catch(() => undefined)
  }
}
