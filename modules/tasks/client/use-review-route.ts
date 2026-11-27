/**
 * When the board goes to the Monday review, and back (crit. 5.1, design D8). Thin: the rules are
 * `routeOf` and `isDeferred` (`review-model.ts`) and the store of «Later» (`later-model.ts`).
 *
 * TO THE REVIEW: with a close pending, on the board itself (`''`), not deferred for this cycle and with
 * no Complete still to go out from `after()` (D1) — the flight leaves first, at most 3 frames later.
 * With `replace`, so «Back» from the review never lands on a page that redirects again.
 * BACK FROM IT: once nothing is to close (closed here, or on another device and read again), also
 * with `replace`. «Later» stores the open cycle and goes back the same way. Back on the board, the
 * focus goes to its heading (`data-board-heading`, `header.tsx`): the review that held it is gone.
 */

import { useEffect } from 'preact/hooks'
import type { BoardView } from '../types.ts'
import type { ViewProps } from './contract.ts'
import { closeLater } from './later-model.ts'
import { isDeferred, routeOf } from './review-model.ts'

const REPLACE = { replace: true } as const

/** Once the board is drawn again: the next frame. */
function focusBoard(): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-board-heading]')?.focus({ preventScroll: true }))
}

export interface ReviewRoute {
  /** «Later» was pressed for the open cycle in this browser session. */
  readonly deferred: boolean
  readonly later: () => void
}

export function useReviewRoute(
  view: BoardView | undefined,
  where: { readonly onBoard: boolean; readonly reviewing: boolean; readonly hasPending: boolean },
  navigate: ViewProps['navigate'],
): ReviewRoute {
  const deferred = view !== undefined && isDeferred(closeLater.read(), view.openCycle)
  const needsClose = view?.needsClose
  const { onBoard, reviewing, hasPending } = where
  useEffect(() => {
    const route = routeOf({ needsClose, onBoard, reviewing, deferred, hasPending })
    if (route === 'review') navigate('review', REPLACE)
    else if (route === 'board') {
      navigate('', REPLACE)
      focusBoard()
    }
  }, [needsClose, onBoard, reviewing, deferred, hasPending, navigate])
  const later = (): void => {
    if (view !== undefined) closeLater.write(view.openCycle)
    navigate('', REPLACE)
    focusBoard()
  }
  return { deferred, later }
}
