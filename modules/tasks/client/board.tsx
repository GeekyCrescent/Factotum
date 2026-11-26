/**
 * The board (design D11, redesign A). The module draws its own bar (`ownsTopBar`): the cycle and how
 * the week is going — days left, how much is done, and what is overdue — are the first line of the
 * screen, not a heading under the shell's «Tasks».
 *
 * DESKTOP (≥ 900 px): a toolbar with the capture (`N` focuses it) and the filters, then the board of
 * `desktop.tsx`. A card is dragged by its grip to another column and place (criterion 7), Done and
 * Canceled rails included.
 *
 * PHONE: `phone-board.tsx` — tabs with the count of each column, one column at a time, and the capture
 * fixed at the bottom. The filters are a sheet behind the funnel in the bar.
 *
 * The bar is `header.tsx`, the same for both widths; «N overdue» is a pill in it (design D3).
 *
 * MOTION (design D1): `useMotionBoard` hides a card in flight from its column; «Move to… Done» in the
 * sheet closes it and the card flies to Done once the columns are back (`after`).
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
import { TriageCards, TriageColumn } from './triage-card.tsx'
import { useBoardDrag } from './drag.ts'
import { FilterMenus, FilterSheet, readFilter, writeFilter } from './filters.tsx'
import { completeOf } from './flight-model.ts'
import { BoardHeader } from './header.tsx'
import {
  columnsOf,
  filterCount,
  isSamePlace,
  labelOf,
  matches,
  neighbours,
  overdueOf,
  todayIn,
  weekLine,
  weekOf,
  type Column,
  type Filter,
  type Pinned,
} from './model.ts'
import { ErrorNotice } from './notice.tsx'
import { PhoneBoard } from './phone-board.tsx'
import { TaskSheet } from './task-sheet.tsx'
import { useBoard, useWide } from './use-board.ts'
import { useMotionBoard } from './use-motion-board.ts'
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
  const { edge, hostProjects } = useBoardEdge(props)
  const wideNow = useWide()
  // On a wide screen Triage is the first column of the board, so its cards are read here too — and
  // read again whenever the board's count of them moves (an agent, a capture, another device).
  const triageCount = board.view?.triage ?? 0
  const triageOn = wideNow && triageCount > 0
  const triage = useTriage(api, triageOn, triageCount)
  const { act: boardAct } = board
  const { reload: triageReload } = triage
  /** A change, then Triage read again while the column shows: a card accepted from it leaves it. */
  const actAll = useCallback(
    async (path: string, body?: unknown): Promise<boolean> => {
      const sent = await boardAct(path, body)
      if (triageOn) await triageReload()
      return sent
    },
    [boardAct, triageReload, triageOn],
  )
  const triageTasks = triageOn ? triage.list?.tasks : undefined
  const captureInput = useRef<HTMLInputElement>(null)
  // When the last card of the column is decided, the focus goes to the capture, not to the page.
  const decider = useDecide(actAll, triageTasks, captureInput)
  const wide = wideNow
  const [filter, setFilterState] = useState<Filter>(readFilter)
  const [tab, setTab] = useState<Column>('todo')
  const [closeLater, setCloseLater] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<Pinned>>(new Set())
  const [target, setTarget] = useState<Target>('todo')
  // A column's «+» points the capture at that column: until the field is left, Enter adds there by hand.
  const [pointed, setPointed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useCaptureKey(captureInput, wide && board.view !== undefined)
  const motion = useMotionBoard(board, {
    ...(wide ? {} : { phone: { tab, setTab } }),
    // Triage has a list of its own: a flight from it is confirmed once that list was read again.
    confirm: (source) => (source === 'triage' && triageOn ? triageReload() : Promise.resolve()),
  })

  const setFilter = (next: Filter): void => {
    writeFilter(next)
    setFilterState(next)
  }

  const view = board.view
  const shown = view === undefined ? [] : view.tasks.filter((task) => matches(task, filter))
  const columns = columnsOf(shown)
  const today = view === undefined ? '' : todayIn(view.timeZone)

  const open = useCallback((id: string) => navigate(encodeURIComponent(id)), [navigate])
  const add = (title: string, status: Target): Promise<boolean> => board.act('tasks', { title, status })
  // To Triage, read by claude (criterion 21), with the projects of every host that answered (S12).
  const capture = (text: string): Promise<boolean> =>
    actAll('capture', hostProjects === undefined || hostProjects.length === 0 ? { text } : { text, projects: hostProjects })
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

  const { dragging, start } = useBoardDrag(root, (id, drop) => {
    const card = shown.find((task) => task.id === id)
    if (card === undefined || card.status === 'triage') return
    if (isSamePlace(columns[card.status].map((task) => task.id), id, card.status, drop)) return
    const ids = columns[drop.status].filter((task) => task.id !== id).map((task) => task.id)
    void board.act(`tasks/${encodeURIComponent(id)}/move`, { status: drop.status, ...neighbours(ids, drop.index) })
  })

  if (view === undefined) {
    const retry = (): void => {
      board.clearError()
      void board.reload()
    }
    return <BoardLoading error={board.error} retry={retry} pendingTotal={pendingTotal} onMenu={openDrawer} />
  }

  const closing = view.needsClose && !closeLater && openTask === undefined && !asking
  const late = overdueOf(view.tasks, today)
  const week = weekLine(weekOf(view.tasks, view.openCycle, view.openRange, today))
  // On the phone the card's tab comes first, as the overdue strip did: closing the sheet shows it.
  const openLate = (task: Task): void => {
    if (!wide && task.status !== 'triage') setTab(task.status)
    open(task.id)
  }
  // «Move to… Done» in the sheet is a Complete: the sheet closes and the card flies (C7; D5 moves it).
  const sheetAct = (path: string, body?: unknown): Promise<boolean> => {
    const id = completeOf(path, body)
    const card = id === undefined ? undefined : view.tasks.find((task) => task.id === id)
    if (card === undefined || card.status === 'triage' || card.status === 'done') return actAll(path, body)
    motion.after({ kind: 'complete', id: card.id, status: card.status })
    navigate('')
    return Promise.resolve(true)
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
        showTriage={view.triage > 0 && !(wide && triageTasks !== undefined && triageTasks.length > 0)}
        filters={filterCount(filter)}
        onFilter={() => setFiltering(true)}
        navigate={navigate}
        pendingTotal={pendingTotal}
        onMenu={openDrawer}
      />

      {view.needsClose && closeLater ? <StillOpen open={view.openCycle} current={view.currentCycle} onClose={() => setCloseLater(false)} /> : null}

      {/* The column's own read can fail too: one notice for both, and Dismiss clears both. */}
      {(board.error ?? (triageOn ? triage.error : undefined)) === undefined ? null : (
        <div class="t-pad-x">
          <ErrorNotice
            message={board.error ?? triage.error ?? ''}
            action={{
              label: 'Dismiss',
              run: () => {
                board.clearError()
                triage.clearError()
              },
            }}
          />
        </div>
      )}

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
              {...(dictation === undefined ? {} : { dictation })}
            />
            <FilterMenus view={view} filter={filter} setFilter={setFilter} />
          </div>
          <DesktopBoard
            columns={columns}
            opened={opened}
            toggle={toggle}
            list={(status) => (
              <ColumnList status={status} cards={columns[status]} today={today} open={open} dragging={dragging} grip={start} isHidden={motion.isHidden} />
            )}
            addTo={addTo}
            dropOn={dragging?.drop?.status}
            rootRef={root}
            {...(triageTasks === undefined || triageTasks.length === 0
              ? {}
              : {
                  triage: (
                    <TriageColumn count={triageTasks.length}>
                      <TriageCards
                        tasks={triageTasks}
                        today={today}
                        busy={decider.busy}
                        listRef={decider.listRef}
                        open={open}
                        decide={(id, index, what) => void decider.decide(id, index, what)}
                      />
                    </TriageColumn>
                  ),
                })}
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
        />
      )}

      {filtering && !wide ? (
        <FilterSheet view={view} filter={filter} setFilter={setFilter} shown={shown.length} onClose={() => setFiltering(false)} />
      ) : null}
      {openTask === undefined ? null : (
        <TaskSheet
          key={openTask}
          api={api}
          id={openTask}
          // With the cards of Triage in it, so one opened from the column is live and can be edited.
          view={triageTasks === undefined ? view : { ...view, tasks: [...view.tasks, ...triageTasks] }}
          today={today}
          act={sheetAct}
          error={board.error}
          onClose={() => navigate('')}
          edge={edge}
          {...(hostProjects === undefined ? {} : { hostProjects })}
        />
      )}
      {asking ? <NextSheet api={api} view={view} today={today} open={open} onClose={() => navigate('')} /> : null}
      {closing ? <CloseCycle view={view} today={today} act={board.act} error={board.error} onLater={() => setCloseLater(true)} /> : null}
    </div>
  )
}
