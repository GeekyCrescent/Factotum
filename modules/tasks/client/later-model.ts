/**
 * «Later» on the Monday review (crit. 5.1, design D8), PURE but for the store it is given.
 *
 * It outlives `<Board>`: going to Cycles or Triage unmounts the board, so the deferral is kept in
 * `sessionStorage` with the open cycle as its value, and `isDeferred` (`review-model.ts`) compares it.
 * A new browser session, or another open cycle, takes the board to the review again.
 *
 * A STORAGE THAT FAILS (private mode, a quota) falls back to the module's own state for as long as the
 * page lives — as `deal-model.ts` and `writeFilter` do. A fallback on purpose, not a swallowed error.
 * Only a write that did not reach the storage is remembered: one that did leaves the storage the truth.
 */

import type { DealStore } from './deal-model.ts'

export const CLOSE_LATER = 'factotum.tasks.closeLater'

export interface Later {
  /** The cycle «Later» was pressed for, or `null`. */
  readonly read: () => string | null
  readonly write: (cycle: string) => void
}

export function createLater(store: () => DealStore | undefined): Later {
  let memory: string | null = null
  const stored = (): string | null => {
    try {
      return store()?.getItem(CLOSE_LATER) ?? null
    } catch {
      return null
    }
  }
  return {
    read: () => memory ?? stored(),
    write(cycle) {
      try {
        const target = store()
        target?.setItem(CLOSE_LATER, cycle)
        memory = target === undefined ? cycle : null
      } catch {
        // Not stored: the page remembers it instead.
        memory = cycle
      }
    },
  }
}

/** The page's own: `sessionStorage` itself can throw on access, so it is reached inside `read`/`write`. */
export const closeLater: Later = createLater(() => globalThis.sessionStorage)
