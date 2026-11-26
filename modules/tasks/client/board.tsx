/**
 * The board (design D11, redesign A). The module draws its own bar (`ownsTopBar`): the cycle and how
 * the week is going — days left, how much is done, and what is overdue — are the first line of the
 * screen, not a heading under the shell's «Tasks».
 *
 * DESKTOP (≥ 900 px): a toolbar with the capture (`N` focuses it) and the filters, then the board of
 * `desktop.tsx`, with the shortcuts of `use-board-keys.ts` (j/k/x/0–4/e/Enter/z) on a selected card. A card is dragged by its grip to another column and place (criterion 7), Done and
 * Canceled rails included.
 *
 * PHONE: `phone-board.tsx` — tabs with the count of each column, one column at a time, and the capture
 * fixed at the bottom. The filters are a sheet behind the funnel in the bar.
 *
 * The bar is `header.tsx`, the same for both widths; «N overdue» is a pill in it (design D3).
 *
 * THE TASK VIEW (`<id>`, design D4) is drawn INSTEAD of the columns, with `<Board>` still mounted (D9).
 * MOTION (design D1): `useMotionBoard` hides a card in flight; «Complete» in the view goes back to the
 * columns and the card flies to Done once they are there (`after`). A capture lands from the field
 * (`land-capture.ts`, crit. 1.7); a card accepted from the Triage column turns towards its column (1.8).
 *
 * «CLOSE W42» opens by itself while a close is pending (criterion 15). «Later» hides it for this visit
 * only, and leaves a notice: it comes back next time the board opens (criterion 17).
 */

import { useCallback, useRef, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { BoardLoading, StillOpen } from './board-notices.tsx'
import { ColumnList } from './card.tsx'
import { QuickCapture, useCaptureKey, type Target } from './capture.tsx'
import { CloseCycle } from './close-cycle.tsx'
import type { ViewProps } from './contract.ts'
import { DesktopBoard } from './desktop.tsx'
import { useBoardEdge } from './edge.ts'
import { NextSheet } from './next.tsx'
import { DeskTriage } from './triage-card.tsx'
import { useBoardDrag } from './drag.ts'
import { moveOf } from './drag-model.ts'
import { FilterMenus, FilterSheet, readFilter, writeFilter } from './filters.tsx'
import { acceptFlight, columnHead } from './fly-targets.ts'
import { landCapture, type Landing } from './land-capture.ts'
import { BoardHeader } from './header.tsx'
import {
  columnsOf,
  filterCount,
  labelOf,
  matches,
  overdueOf,
  todayIn,
  weekLine,
  weekOf,
  type Column,
  type Filter,
  type Pinned,
} from './model.ts'
import { DismissibleError } from './notice.tsx'
import { PhoneBoard } from './phone-board.tsx'
import { TaskView } from './task-view.tsx'
import { useBoard, useWide, type SendResult } from './use-board.ts'
import { useMotionBoard } from './use-motion-board.ts'
import { useNext } from './use-next.ts'
import { useBoardKeys } from './use-board-keys.ts'
import { Toast } from '../../shared/toast/toast.tsx'
import { decidedLine, useDecide, useTriage } from './use-triage.ts'

export function Board({
  props,
  openTask,
  asking = false,
}: {
  readonly props: ViewProps
  readonly openTask: string | undefined
  /** `/m/tasks/next`: «What's next?» open over the board. */
  readonly asking?: boolean
}) {
  const { api, navigate, openDrawer, pendingTotal, peerModule } = props
  // The microphone: the sessions module's dictation on the host serving the app (criterion 25).
  const dictation = peerModule('sessions', undefined)
  const board = useBoard(api)
  // What's next lives here, not in its sheet: a run goes on after the sheet closes, and when it ends
  // the board is read again once (design D7). Mounting it reads nothing; the sheet's `begin` does.
  const next = useNext(api, () => void board.reload())
  const { edge, hostProjects } = useBoardEdge(props)
  const wideNow = useWide()
  // On a wide screen Triage is the first column of the board, so its cards are read here too — and
  // read again whenever the board's count of them moves (an agent, a capture, another device).
  const triageCount = board.view?.triage ?? 0
  const triageOn = wideNow && triageCount > 0
  const triage = useTriage(api, triageOn, triageCount)
  const { send: boardSend } = board
  const { reload: triageReload } = triage
  /** A change, then Triage read again while the column shows: a card accepted from it leaves it. */
  const sendAll = useCallback(
    async <T,>(path: string, body?: unknown) => {
      const sent = await boardSend<T>(path, body)
      if (triageOn) await triageReload()
      return sent
    },
    [boardSend, triageReload, triageOn],
  )
  const actAll = useCallback(async (path: string, body?: unknown): Promise<boolean> => (await sendAll(path, body)).ok, [sendAll])
  const wide = wideNow
  const [tab, setTab] = useState<Column>('todo')
  const motion = useMotionBoard(board, {
    ...(wide ? {} : { phone: { tab, setTab } }),
    // Triage has a list of its own: a flight from it is confirmed once that list was read again.
    confirm: (source) => (source === 'triage' && triageOn ? triageReload() : Promise.resolve(true)),
  })
  const triageTasks = triageOn ? triage.list?.tasks : undefined
  // The column paints its cards without the one in flight; the column itself stays until the list is read.
  const triageShown = triageTasks?.filter((task) => !motion.isHidden(task.id, 'triage'))
  // The desk's column: while it holds cards, and — empty — until its last flight lets go, so the
  // columns never shift under a card that is turning towards one of them (crit. 1.8).
  const triageColumn = wide && ((triageTasks?.length ?? 0) > 0 || motion.inFlight('triage'))
  const captureInput = useRef<HTMLInputElement>(null)
  // When the last card of the column is decided, the focus goes to the capture, not to the page.
  const decider = useDecide(actAll, triageShown, captureInput, acceptFlight(motion.fly, columnHead))
  const [filter, setFilterState] = useState<Filter>(readFilter)
  const [closeLater, setCloseLater] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<Pinned>>(new Set())
  const [target, setTarget] = useState<Target>('todo')
  // A column's «+» points the capture at that column: until the field is left, Enter adds there by hand.
  const [pointed, setPointed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // Not while a card's view is open: the capture is not on screen, and N belongs to the page.
  const onBoard = wide && board.view !== undefined && openTask === undefined
  useCaptureKey(captureInput, onBoard)
  const [selected, setSelected] = useState<string | undefined>(undefined)

  const setFilter = (next: Filter): void => {
    writeFilter(next)
    setFilterState(next)
  }

  const view = board.view
  const shown = view === undefined ? [] : view.tasks.filter((task) => matches(task, filter))
  const columns = columnsOf(shown)
  const today = view === undefined ? '' : todayIn(view.timeZone)

  const open = useCallback((id: string) => navigate(encodeURIComponent(id)), [navigate])
  const idOf = (sent: SendResult<Task>): string | undefined => (sent.ok ? sent.value.id : undefined)
  const add = async (title: string, status: Target): Promise<string | undefined> => idOf(await board.send<Task>('tasks', { title, status }))
  // To Triage, read by claude (criterion 21), with the projects of every host that answered (S12).
  const capture = async (text: string): Promise<string | undefined> =>
    idOf(await sendAll<Task>('capture', hostProjects === undefined || hostProjects.length === 0 ? { text } : { text, projects: hostProjects }))
  const land = (landing: Landing): void => landCapture(landing, wide, tab)
  const toggle = (status: Pinned): void =>
    setOpened((was) => {
      const next = new Set(was)
      if (next.has(status)) next.delete(status)
      else next.add(status)
      return next
    })
  const addTo = (status: Target): void => {
    setTarget(status)
    setPointed(true)
    captureInput.current?.focus()
  }

  // With a copy, the drop is a flight of D1 that lands on the line (crit. 1.6b); without, the act of before.
  const { dragging, start } = useBoardDrag(root, (id, drop, flight) => {
    const move = moveOf(shown, columns, id, drop)
    if (move === undefined) return undefined
    if (flight === undefined) return board.act(move.path, move.body)
    return motion.flyFrom(id, move.from, flight.copy, flight.animate, move.path, move.body)
  })
  const keys = useBoardKeys({ enabled: onBoard && !asking, paused: dragging !== undefined, root, tasks: shown, selected, select: setSelected, open, act: board.act, complete: motion.complete, undo: motion.undoing.undo })

  if (view === undefined) {
    const retry = (): void => {
      board.clearError()
      void board.reload()
    }
    return <BoardLoading error={board.error} retry={retry} pendingTotal={pendingTotal} onMenu={openDrawer} />
  }

  const closing = view.needsClose && !closeLater && !asking
  const late = overdueOf(view.tasks, today)
  const week = weekLine(weekOf(view.tasks, view.openCycle, view.openRange, today))
  // On the phone the card's tab comes first, as the overdue strip did: going back shows it.
  const openLate = (task: Task): void => {
    if (!wide && task.status !== 'triage') setTab(task.status)
    open(task.id)
  }
  // «Complete» in the view: back to the columns, and the card flies to Done from there (crit. 1.4).
  const complete = (task: Task): void => {
    if (task.status === 'triage' || task.status === 'done') return
    motion.after({ kind: 'complete', id: task.id, status: task.status })
    navigate('')
  }

  if (openTask !== undefined) {
    return (
      <div class="t-screen">
        <TaskView
          key={openTask}
          api={api}
          id={openTask}
          // With the cards of Triage in it, so one opened from the column is live and can be edited.
          view={triageTasks === undefined ? view : { ...view, tasks: [...view.tasks, ...triageTasks] }}
          today={today}
          act={actAll}
          error={board.error}
          back={{ label: 'Board', go: () => navigate('') }}
          onComplete={complete}
          pendingTotal={pendingTotal}
          onMenu={openDrawer}
          edge={edge}
          {...(hostProjects === undefined ? {} : { hostProjects })}
        />
      </div>
    )
  }

  return (
    <div class="t-screen">
      <BoardHeader
        view={view}
        wide={wide}
        week={week}
        late={late}
        onLate={openLate}
        // On a wide screen Triage is the board's first column: the chip is the phone's way in.
        showTriage={view.triage > 0 && !triageColumn}
        filters={filterCount(filter)}
        onFilter={() => setFiltering(true)}
        navigate={navigate}
        pendingTotal={pendingTotal}
        onMenu={openDrawer}
      />

      {view.needsClose && closeLater ? <StillOpen open={view.openCycle} current={view.currentCycle} onClose={() => setCloseLater(false)} /> : null}

      {/* The column's own read can fail too: one notice for both, and Dismiss clears both. */}
      <DismissibleError
        message={board.error ?? (triageOn ? triage.error : undefined)}
        dismiss={() => {
          board.clearError()
          triage.clearError()
        }}
      />

      {wide ? (
        <>
          <div class="t-toolbar">
            <QuickCapture
              target={target}
              label={labelOf(target)}
              add={add}
              {...(pointed ? {} : { capture })}
              input={captureInput}
              onLeave={() => setPointed(false)}
              land={land}
              {...(dictation === undefined ? {} : { dictation })}
            />
            <FilterMenus view={view} filter={filter} setFilter={setFilter} />
          </div>
          <DesktopBoard
            columns={columns}
            opened={opened}
            toggle={toggle}
            list={(status) => (
              <ColumnList status={status} cards={columns[status]} today={today} open={open} dragging={dragging} grip={start} isHidden={motion.isHidden} keys={keys} />
            )}
            addTo={addTo}
            dropOn={dragging?.drop?.status}
            rootRef={root}
            {...(triageColumn ? { triage: <DeskTriage tasks={triageShown ?? []} today={today} decider={decider} open={open} /> } : {})}
          />
          <p class="sr-only" role="status">
            {decidedLine(decider.said, triageTasks?.length ?? 0)}
          </p>
        </>
      ) : (
        <PhoneBoard
          tab={tab}
          setTab={setTab}
          columns={columns}
          today={today}
          open={open}
          add={add}
          capture={capture}
          dictation={dictation}
          isHidden={motion.isHidden}
          land={land}
          complete={motion.complete}
        />
      )}
      <Toast seq={motion.undoing.toast?.seq} message={`Done: ${motion.undoing.toast?.title ?? ''}`} action="Undo" onAction={keys.undoFromToast} onHide={motion.undoing.hide} />

      {filtering && !wide ? (
        <FilterSheet view={view} filter={filter} setFilter={setFilter} shown={shown.length} onClose={() => setFiltering(false)} />
      ) : null}
      {asking ? <NextSheet next={next} view={view} today={today} open={open} onClose={() => navigate('')} /> : null}
      {closing ? <CloseCycle view={view} today={today} act={board.act} error={board.error} onLater={() => setCloseLater(true)} /> : null}
    </div>
  )
}
