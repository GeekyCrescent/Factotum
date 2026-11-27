/**
 * The Monday review (`review`, crit. 5.1 and 5.2, design D8): it takes the place of the «Close W42»
 * sheet. A page of its own on the phone (bar and all), drawn by `<Board>` IN PLACE OF the columns, as the
 * task view and the focus are (D9) — so a Complete still in flight from `after()` keeps its board.
 * `use-review-route.ts` decides when the board comes here and when it goes back.
 *
 * On top, the summary (`activity.tsx`). Under it, the stack of the carried cards (`stack.tsx`:
 * `carriedOf`, unfinished, not snoozed, In progress → Todo → Blocked), each decided on to the new
 * cycle, to Backlog or to Cancel, and the ONE close that sends every decision (crit. 5.4 to 5.6).
 *
 * «Later» (and «‹ Board», which is the same) stores the deferral for this cycle and goes back.
 *
 * The stack is FROZEN as the review opened (a card decided here does not leave it before the close), but
 * a card no longer carried in a read again — done on another device — leaves it (`stillCarried`). The
 * page takes the focus, named by its title (`aria-labelledby`), as the task view does.
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import type { BoardView } from '../types.ts'
import { Summary } from './activity.tsx'
import { PageBar } from './bar.tsx'
import type { Api } from './contract.ts'
import { rangeLabel } from './model.ts'
import { carriedOf, stillCarried } from './review-model.ts'
import { Stack } from './stack.tsx'
import type { BoardState } from './use-board.ts'

/** One review on screen at a time: its title's id. */
const TITLE_ID = 't-review-title'

interface Props {
  readonly api: Api
  readonly view: BoardView
  readonly today: string
  readonly send: BoardState['send']
  readonly clearError: BoardState['clearError']
  readonly error: string | undefined
  readonly onLater: () => void
  readonly pendingTotal: number
  readonly onMenu: () => void
}

export function Review({ api, view, today, send, clearError, error, onLater, pendingTotal, onMenu }: Props) {
  const [frozen] = useState(() => carriedOf(view, today))
  const carried = stillCarried(frozen, carriedOf(view, today))
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => root.current?.focus({ preventScroll: true }), [])
  const from = view.openCycle.slice(5)
  const to = view.currentCycle.slice(5)

  return (
    <>
      <PageBar title={`Close ${from}`} headingId={TITLE_ID} back={{ label: 'Board', go: onLater }} pendingTotal={pendingTotal} onMenu={onMenu} />
      <div class="t-review t-narrow t-pad" ref={root} tabIndex={-1} role="region" aria-labelledby={TITLE_ID}>
        <p class="dim-2 t-close-sub">
          {rangeLabel(view.openRange)} {view.currentCycle === view.openCycle ? 'ends this week.' : `is over; ${to} has started.`}
        </p>
        {error === undefined ? null : (
          <div class="notice err" role="alert">
            <p>{error}</p>
          </div>
        )}
        <Summary api={api} view={view} today={today} carried={carried.length} />
        <Stack carried={carried} today={today} from={view.openCycle} to={to} send={send} clearError={clearError} onLater={onLater} />
      </div>
    </>
  )
}
