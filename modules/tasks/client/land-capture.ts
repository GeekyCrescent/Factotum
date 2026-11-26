/**
 * Where a capture lands (crit. 1.7), once the daemon gave its id. DOM glue only: the animations are
 * `landFrom`, `flyArc` and `pulse` of `motion.ts`, which have their tests.
 *
 * - WITH «+», the card is born from the field and falls into its place in the column (`landFrom`). On
 *   the phone with another tab showing, its column is not mounted: a ghost of it flies from the field
 *   to the column's `[data-tab]` (or the «›»), and the tab pulses.
 * - WITH ENTER (AI), on the desk it falls into the Triage column; on the phone a ghost flies to the
 *   Triage chip (`[data-triage-chip]`), and the chip pulses. The chip is there by then: `send` resolves
 *   after its own read of the board, and that read already counts the new card in `view.triage`.
 *
 * NO FLASH: the lookup runs in `requestAnimationFrame`, which comes before the paint of the frame in
 * which the card is first in the DOM, so it never shows in its place before it falls. It waits up to
 * `LAND_FRAMES`, because the Triage column reads its own list after the board's. A card a filter hides
 * is never found, and nothing moves.
 */

import { cardIn, tabTarget, triageCardIn } from './fly-targets.ts'
import type { Column } from './model.ts'
import { flyArc, landFrom, MS, pulse, TAB_PULSE_SCALE } from './motion.ts'

export interface Landing {
  readonly id: string
  /** The capture field, measured before the send. */
  readonly from: DOMRect
  readonly title: string
  /** The column «+» adds to (capture.tsx's `Target`), or Triage for Enter. */
  readonly to: 'backlog' | 'todo' | 'triage'
}

/** ~1 s at 60 Hz: enough for the Triage column's own read, which comes after the board's. */
const LAND_FRAMES = 60

/** Runs `then` on the first frame `find` finds something, before that frame paints; gives up after `LAND_FRAMES`. */
function whenFound<E extends Element>(find: () => E | null, then: (el: E) => Promise<void>, frames = 0): void {
  requestAnimationFrame(() => {
    const el = find()
    if (el !== null) {
      // An animation cut short (the list re-rendered) has nothing to report: the card is in its place.
      then(el).catch(() => undefined)
      return
    }
    if (frames + 1 < LAND_FRAMES) whenFound(find, then, frames + 1)
  })
}

/** A plain card with the captured text, fixed over the field: what flies when the real one is not mounted. */
function ghostOf(from: DOMRect, title: string): HTMLElement {
  const ghost = document.createElement('li')
  ghost.className = 't-card t-flyer'
  const text = document.createElement('span')
  text.className = 't-card-title'
  text.textContent = title
  ghost.append(text)
  Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` })
  document.body.append(ghost)
  return ghost
}

async function flyGhost(landing: Landing, target: Element): Promise<void> {
  const ghost = ghostOf(landing.from, landing.title)
  try {
    await flyArc(ghost, target, MS.flyPhone)
  } finally {
    ghost.remove()
  }
  await pulse(target, TAB_PULSE_SCALE, MS.tabPulse)
}

/**
 * `wide`: the desk, where every column and the Triage column are mounted. `tab`: the phone's tab, whose
 * column is the only one mounted there.
 */
export function landCapture(landing: Landing, wide: boolean, tab: Column): void {
  const { id, to } = landing
  if (to === 'triage') {
    if (wide) whenFound(() => triageCardIn(document, id), (card) => landFrom(card, landing.from, MS.capture))
    else whenFound(() => document.querySelector('[data-triage-chip]'), (chip) => flyGhost(landing, chip))
    return
  }
  if (wide || tab === to) whenFound(() => cardIn(id), (card) => landFrom(card, landing.from, MS.capture))
  else whenFound(() => tabTarget(to), (target) => flyGhost(landing, target))
}
