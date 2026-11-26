/**
 * Triage, `/m/tasks/triage` (design D11; criteria 19–23c): what the AI created, waiting for the owner.
 * Nothing here is on the board until it is accepted — to Todo or to Backlog — and a card can be edited
 * first, in the same view as any card, or discarded without a question (S10).
 *
 * REDESIGN, DIRECTION A (maquetas/triage.html): the board's own cards, each with ONE row of decision.
 * On a wide screen the same cards are the first column of the board (`board.tsx`); this screen is the
 * phone's, and the one the Triage chip opens.
 *
 * EDITING IS A ROUTE, `triage/<id>`: the task view (D4), drawn instead of the list, with «‹ Triage».
 * The phone's Back goes back to the list instead of leaving Triage. Its actions are the card's
 * decisions (crit. 1.11b), sent with no animation, and then back to the list.
 *
 * ACCEPTING FROM THE LIST TURNS THE CARD (crit. 1.8) towards «‹ Board» of the bar. This screen has its
 * own `useBoard`, so it mounts its own `useMotionBoard`, with no `phone` and no `after()` (it never
 * paints the columns): a flight is confirmed once `GET /triage` was read again, so the accepted card
 * never shows in the list again.
 */

import { useCallback } from 'preact/hooks'
import { PageBar } from './bar.tsx'
import { ErrorNotice } from './notice.tsx'
import type { Task } from '../types.ts'
import type { ViewProps } from './contract.ts'
import { useBoardEdge } from './edge.ts'
import { todayIn } from './model.ts'
import { TaskView } from './task-view.tsx'
import { acceptFlight, pageBack } from './fly-targets.ts'
import { TriageCards } from './triage-card.tsx'
import { useBoard } from './use-board.ts'
import { useMotionBoard } from './use-motion-board.ts'
import { decidedLine, useDecide, useTriage } from './use-triage.ts'

export function Triage({ props, editing }: { readonly props: ViewProps; readonly editing: string | undefined }) {
  const { api, navigate, openDrawer, pendingTotal } = props
  const board = useBoard(api)
  const triage = useTriage(api)
  const { edge, hostProjects } = useBoardEdge(props)
  const { act: boardAct } = board
  const { reload: triageReload } = triage

  /** A change, then the list read again: what was accepted leaves it. */
  const act = useCallback(
    async (path: string, body?: unknown): Promise<boolean> => {
      const sent = await boardAct(path, body)
      await triageReload()
      return sent
    },
    [boardAct, triageReload],
  )
  const motion = useMotionBoard(board, { confirm: (source) => (source === 'triage' ? triageReload() : Promise.resolve(true)) })
  const list = triage.list
  const shown = list?.tasks.filter((task) => !motion.isHidden(task.id, 'triage'))
  const { decide, busy, said, listRef, leadRef } = useDecide(act, shown, undefined, acceptFlight(motion.fly, pageBack))

  const back = { label: 'Board', go: () => navigate('') }
  const bar = <PageBar title="Triage" back={back} pendingTotal={pendingTotal} onMenu={openDrawer} />
  const view = board.view
  const today = view === undefined ? '' : todayIn(view.timeZone)
  const error = board.error ?? triage.error
  const dismiss = (): void => {
    board.clearError()
    triage.clearError()
  }

  if (editing !== undefined && view !== undefined && list !== undefined) {
    const toList = { label: 'Triage', go: () => navigate('triage') }
    // A card no longer in Triage (accepted on another device) can still be completed from here.
    const complete = (task: Task): void => void act(`tasks/${encodeURIComponent(task.id)}/move`, { status: 'done' }).then((sent) => sent && toList.go())
    return (
      <div class="t-screen">
        <TaskView
          key={editing}
          api={api}
          id={editing}
          // The board's view with the cards of triage in it, so the view finds the card live and lets it be edited.
          view={{ ...view, tasks: [...view.tasks, ...list.tasks] }}
          today={today}
          act={act}
          error={error}
          back={toList}
          onComplete={complete}
          pendingTotal={pendingTotal}
          onMenu={openDrawer}
          edge={edge}
          {...(hostProjects === undefined ? {} : { hostProjects })}
        />
      </div>
    )
  }

  if (list === undefined) {
    return (
      <div class="t-screen">
        {bar}
        <div class="t-pad">
          {triage.error === undefined ? (
            <div class="t-loading dim-3" role="status">
              Loading Triage…
            </div>
          ) : (
            <ErrorNotice message={triage.error} action={{ label: 'Try again', run: () => void triage.reload() }} />
          )}
        </div>
      </div>
    )
  }

  return (
    <div class="t-screen">
      {bar}
      <p class="t-tlead dim-2" ref={leadRef} tabIndex={-1}>
        {list.tasks.length === 0
          ? 'Nothing to sort. What the AI captures lands here first.'
          : `${list.tasks.length} to sort. Tap a card to edit it; nothing reaches the board until you accept it.`}
      </p>
      {/* One persistent region, so a screen reader hears what each decision did. */}
      <p class="sr-only" role="status">
        {decidedLine(said, list.tasks.length)}
      </p>
      {error === undefined ? null : (
        <div class="t-pad-x">
          <ErrorNotice message={error} action={{ label: 'Dismiss', run: dismiss }} />
        </div>
      )}
      <div class="t-tpage">
        <TriageCards
          tasks={shown ?? []}
          today={today}
          busy={busy}
          listRef={listRef}
          // The view needs the board (its areas, its zone): opening waits for it.
          open={(id) => (view === undefined ? undefined : navigate(`triage/${encodeURIComponent(id)}`))}
          decide={(id, index, what) => void decide(id, index, what)}
        />
      </div>
    </div>
  )
}
