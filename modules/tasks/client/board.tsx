/**
 * The board (design D11, redesign A). It draws its own bar (`ownsTopBar`; `header.tsx`, the same for both
 * widths): the cycle, days left, how much is done and the «N overdue» pill (D3). Under it, Today
 * (`today-lane.tsx`, D7), painted from the same read.
 *
 * DESKTOP (≥ 900 px): a toolbar with the capture (`N` focuses it) and the filters, then `desktop.tsx`.
 * `use-desk.ts` holds its hands: the selection, the shortcuts (j/k/x/s/0–4/e/Enter/z) and the drag by
 * the grip to another column and place (criterion 7), Done and Canceled rails included.
 * PHONE: `phone-board.tsx` — tabs with each column's count, one column at a time, the capture fixed at
 * the bottom; the filters are a sheet behind the funnel in the bar.
 *
 * THE TASK VIEW (`<id>`, D4), FOCUS (`focus/<id>`, D7) and THE REVIEW (`review`, D8) are drawn INSTEAD of the
 * columns, `<Board>` still mounted (D9).
 * MOTION (D1): `useMotionBoard` hides a card in flight; «Complete» in either goes back to the columns and
 * the card flies to Done from there (`after`). A capture lands from the field (`land-capture.ts`, 1.7);
 * a card accepted from the Triage column turns towards its column (1.8).
 * SNOOZED CARDS (D6) are taken out FIRST (`visible`): columns, their counts, overdue and the order of
 * `j`/`k` never see them, and Today leaves them out itself — once per read (`board-snooze.tsx`, which also
 * draws the snooze sheet and the «N snoozed» list). A card back falls in once (`use-back-drop.ts`).
 *
 * THE MONDAY REVIEW (crit. 5.1): with a close pending the board goes to `review` (`use-review-route.ts`);
 * «Later» holds for this cycle in `sessionStorage`, through Cycles and Triage, and leaves a notice.
 */

import { useCallback, useMemo, useRef, useState } from 'preact/hooks'
import type { Task } from '../types.ts'
import { BoardLoading, StillOpen } from './board-notices.tsx'
import { SnoozeSheets, useBoardSnooze } from './board-snooze.tsx'
import { ColumnList } from './card.tsx'
import { QuickCapture, useCaptureKey, type Target } from './capture.tsx'
import type { ViewProps } from './contract.ts'
import { DesktopBoard } from './desktop.tsx'
import { useBoardEdge } from './edge.ts'
import { NextSheet } from './next.tsx'
import { DeskTriage } from './triage-card.tsx'
import { Focus } from './focus.tsx'
import { FilterMenus, FilterSheet, readFilter, writeFilter } from './filters.tsx'
import { acceptFlight, columnHead } from './fly-targets.ts'
import { landCapture, type Landing } from './land-capture.ts'
import { BoardHeader } from './header.tsx'
import { phoneChipOf } from './alarm-model.ts'
import { PairedPhoneSheet } from './paired-phone-sheet.tsx'
import { usePhone } from './use-phone.ts'
import {
  columnsOf,
  filterCount,
  labelOf,
  matches,
  weekLine,
  weekOf,
  type Column,
  type Filter,
  type Pinned,
} from './model.ts'
import { DismissibleError } from './notice.tsx'
import { PhoneBoard } from './phone-board.tsx'
import { Review } from './review.tsx'
import { TaskView, type Back } from './task-view.tsx'
import { TodayLane } from './today-lane.tsx'
import { useTodayReturn } from './use-today-return.ts'
import { useBoard, useWide, type SendResult } from './use-board.ts'
import { useMotionBoard } from './use-motion-board.ts'
import { useNext } from './use-next.ts'
import { useReviewRoute } from './use-review-route.ts'
import { useDesk } from './use-desk.ts'
import { useBackDrop } from './use-back-drop.ts'
import { useSendAll } from './use-send-all.ts'
import { Toast } from '../../shared/toast/toast.tsx'
import { decidedLine, useDecide, useTriage } from './use-triage.ts'

export function Board({
  props,
  openTask,
  asking = false,
  focusing,
  reviewing = false,
  back,
}: {
  readonly props: ViewProps
  readonly openTask: string | undefined
  /** `/m/tasks/next`: «What's next?» open over the board. */
  readonly asking?: boolean
  /** `/m/tasks/focus/<id>`: the card in focus mode, in place of the columns. */
  readonly focusing?: string
  /** `/m/tasks/review`: the Monday review, in place of the columns (crit. 5.1). */
  readonly reviewing?: boolean
  /** The task view's way back: «‹ Month» from `month/<YYYY-MM>/<id>`; «‹ Board» without it. */
  readonly back?: Back
}) {
  const { api, navigate, openDrawer, pendingTotal, peerModule } = props
  // The microphone: the sessions module's dictation on the host serving the app (criterion 25).
  const dictation = peerModule('sessions', undefined)
  const board = useBoard(api)
  // Read with the board, and again each time it is: «last synced» follows (crit. 29).
  const phone = usePhone(api, board.view)
  const [phoneOpen, setPhoneOpen] = useState(false)
  // What's next lives here, not in its sheet: a run goes on after the sheet closes, and when it ends
  // the board is read again once (design D7). Mounting it reads nothing; the sheet's `begin` does.
  const next = useNext(api, () => void board.reload())
  const { edge, hostProjects } = useBoardEdge(props)
  const wide = useWide()
  // On a wide screen Triage is the first column of the board, so its cards are read here too — and
  // read again whenever the board's count of them moves (an agent, a capture, another device).
  const triageCount = board.view?.triage ?? 0
  const triageOn = wide && triageCount > 0
  const triage = useTriage(api, triageOn, triageCount)
  const { sendAll, actAll } = useSendAll(board.send, triage.reload, triageOn)
  const [tab, setTab] = useState<Column>('todo')
  const motion = useMotionBoard(board, {
    ...(wide ? {} : { phone: { tab, setTab } }),
    // Triage has a list of its own: a flight from it is confirmed once that list was read again.
    confirm: (source) => (source === 'triage' && triageOn ? triage.reload() : Promise.resolve(true)),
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
  const [filtering, setFiltering] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<Pinned>>(new Set())
  const [target, setTarget] = useState<Target>('todo')
  // A column's «+» points the capture at that column: until the field is left, Enter adds there by hand.
  const [pointed, setPointed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const fromToday = useTodayReturn(focusing, navigate)
  // Not while a card's view or its focus is open: the capture is not on screen, and N belongs to the page.
  const onRoute = openTask === undefined && focusing === undefined && !reviewing
  const onBoard = wide && board.view !== undefined && onRoute
  useCaptureKey(captureInput, onBoard)

  const setFilter = (next: Filter): void => {
    writeFilter(next)
    setFilterState(next)
  }

  const view = board.view
  const review = useReviewRoute(view, { onBoard: onRoute && !asking, reviewing, hasPending: motion.hasPending }, navigate)
  const snoozing = useBoardSnooze(view, motion.fly, board.act)
  const shown = useMemo(() => snoozing.awake.filter((task) => matches(task, filter)), [snoozing.awake, filter])
  const columns = useMemo(() => columnsOf(shown), [shown])
  const today = view?.today ?? ''
  useBackDrop(view?.tasks, today, [columns, tab, openTask, focusing])

  const open = useCallback((id: string) => navigate(encodeURIComponent(id)), [navigate])
  const idOf = (sent: SendResult<Task>): string | undefined => (sent.ok ? sent.value.id : undefined)
  const add = async (title: string, status: Target): Promise<string | undefined> => idOf(await board.send<Task>('tasks', { title, status }))
  // To Triage, read by claude (criterion 21), with the projects of every host that answered (S12).
  const capture = async (text: string): Promise<string | undefined> =>
    idOf(await sendAll<Task>('capture', hostProjects === undefined || hostProjects.length === 0 ? { text } : { text, projects: hostProjects }))
  const land = (landing: Landing): void => landCapture(landing, wide, tab)
  const toggle = (status: Pinned): void =>
    setOpened((was) => (was.has(status) ? new Set([...was].filter((pinned) => pinned !== status)) : new Set([...was, status])))
  const addTo = (status: Target): void => {
    setTarget(status)
    setPointed(true)
    captureInput.current?.focus()
  }

  const enabled = onBoard && !asking && !snoozing.isOpen
  const { dragging, start, keys } = useDesk({ enabled, root, shown, columns, open, act: board.act, motion, snooze: snoozing.snooze.begin })

  if (view === undefined) {
    const retry = (): void => {
      board.clearError()
      void board.reload()
    }
    return <BoardLoading error={board.error} retry={retry} pendingTotal={pendingTotal} onMenu={openDrawer} />
  }

  const week = weekLine(weekOf(view.tasks, view.openCycle, view.openRange, today))
  // On the phone the card's tab comes first, as the overdue strip did: going back shows it.
  const openLate = (task: Task): void => {
    if (!wide && task.status !== 'triage') setTab(task.status)
    open(task.id)
  }
  // «Complete» in the view or the focus: back to the columns, and the card flies to Done from there (crit. 1.4).
  const complete = (task: Task): void => {
    if (task.status === 'triage' || task.status === 'done') return
    if (focusing !== undefined) fromToday.completed()
    motion.after({ kind: 'complete', id: task.id, status: task.status })
    navigate('')
  }

  if (focusing !== undefined) {
    const page = { view, today, act: actAll, error: board.error, back: () => navigate(''), onComplete: complete, pendingTotal, onMenu: openDrawer }
    return <div class="t-screen"><Focus key={focusing} id={focusing} {...page} /></div>
  }
  if (reviewing && view.needsClose) {
    const page = { api, view, today, send: board.send, clearError: board.clearError, error: board.error, onLater: review.later, pendingTotal, onMenu: openDrawer }
    return <div class="t-screen"><Review {...page} /></div>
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
          back={back ?? { label: 'Board', go: () => navigate('') }}
          onComplete={complete}
          onFocus={(task) => navigate(`focus/${encodeURIComponent(task.id)}`)}
          onSeries={() => navigate('month', { replace: true })}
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
        late={snoozing.late}
        onLate={openLate}
        snoozed={snoozing.snoozed.length}
        onSnoozed={snoozing.openList}
        phone={phone.phone === undefined ? undefined : phoneChipOf(phone.phone)}
        onPhone={() => setPhoneOpen(true)}
        // On a wide screen Triage is the board's first column: the chip is the phone's way in.
        showTriage={view.triage > 0 && !triageColumn}
        filters={filterCount(filter)}
        onFilter={() => setFiltering(true)}
        navigate={navigate}
        pendingTotal={pendingTotal}
        onMenu={openDrawer}
      />
      {phoneOpen && phone.phone !== undefined ? (
        <PairedPhoneSheet
          phone={phone.phone}
          boardHost={props.host}
          onUnpair={async () => {
            const ok = await phone.unpair()
            // Every alarm's state changed with it (on the phone → it goes as a push): read the board again.
            if (ok) void board.reload()
            return ok
          }}
          onClose={() => setPhoneOpen(false)}
          focusBack={() => root.current?.closest('.t-screen')?.querySelector<HTMLElement>('.t-phone-chip, .t-phone-icon') ?? null}
        />
      ) : null}
      <TodayLane view={view} focus={fromToday.open} ask={() => navigate('next')} active={!asking} />

      {view.needsClose && review.deferred ? <StillOpen open={view.openCycle} current={view.currentCycle} onClose={() => navigate('review')} /> : null}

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
          snooze={snoozing.snooze.begin}
        />
      )}
      <Toast seq={motion.undoing.toast?.seq} message={`Done: ${motion.undoing.toast?.title ?? ''}`} action="Undo" onAction={keys.undoFromToast} onHide={motion.undoing.hide} />

      {filtering && !wide ? (
        <FilterSheet view={view} filter={filter} setFilter={setFilter} shown={shown.length} onClose={() => setFiltering(false)} />
      ) : null}
      <SnoozeSheets state={snoozing} today={today} act={board.act} open={open} root={root} />
      {asking ? <NextSheet next={next} view={view} today={today} open={open} onClose={() => navigate('')} /> : null}
    </div>
  )
}
