/**
 * The month (spec 2026-11-28-calendario, design D7; crit. 1.1–1.8): `/m/tasks/month[/<YYYY-MM>]`, a
 * screen of its own like Cycles, so `<Board>` is unmounted and read again on the way back (crit. 2.7).
 *
 * THE BAR: «‹ Board», the month in words, ‹ › and «Today». Without a month in the URL it shows the one
 * the daemon answered (`view.month`); ‹ › go to `month/<YYYY-MM>`, «Today» back to `month`.
 *
 * A DAY: on the phone a tap opens its list in a sheet; on a wide screen the list is a panel beside the
 * grid, on today until another day is picked (on the 1st in another month). Both draw `DayList`.
 *
 * ONE READ PER MONTH (crit. 1.8): `use-month.ts`. A failed read leaves the grid with the notice.
 *
 * MOVING (phase 2): «Move to day…» on a row opens `DayMoveSheet`; on a wide screen a card's line is also
 * dragged to another day (`month-drag.ts`), held there while the move is on its way. «Add to <day>»
 * makes a capture on the day. Every change reads the month again.
 *
 * REPEATING CARDS (phase 4): a future occurrence opens its sheet (`month-series.tsx`); a missed day is
 * only said. Both come from the daemon, as every day here does.
 */

import { useRef, useState } from 'preact/hooks'
import { PageBar } from './bar.tsx'
import type { ViewProps } from './contract.ts'
import { DayMoveSheet, type MovableCard } from './day-move-sheet.tsx'
import { Icon } from './icon.tsx'
import { DayList } from './month-day.tsx'
import { useMonthDrag } from './month-drag.ts'
import { withHeld } from './month-drag-model.ts'
import { moveTargets } from './reschedule-model.ts'
import { MonthGrid } from './month-grid.tsx'
import { cellsOf, dayTitle, monthTitle, shiftMonth, shortMonthTitle, type OccurrenceItem } from './month-model.ts'
import { OccurrenceFlow } from './month-series.tsx'
import { ErrorNotice } from './notice.tsx'
import { Sheet } from './sheet.tsx'
import { useWide } from './use-board.ts'
import { useMonth } from './use-month.ts'

export function Month({ props, month }: { readonly props: ViewProps; readonly month: string | undefined }) {
  const { api, navigate, openDrawer, pendingTotal } = props
  const { view, error, clearError, reload, move, add, post, materialize, held } = useMonth(api, month)
  const wide = useWide()
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const [moving, setMoving] = useState<MovableCard | undefined>(undefined)
  const [occurrence, setOccurrence] = useState<OccurrenceItem | undefined>(undefined)
  const body = useRef<HTMLDivElement>(null)
  // The URL's month wins: a second quick › counts from it, not from the month still on screen.
  const shown = month ?? view?.month
  // The previous month stays on screen, dimmed and busy, until the one asked for arrives (or fails).
  const stale = view !== undefined && shown !== view.month
  // A card dropped on another day shows there while its move is on its way (crit. 2.5, 2.9).
  const shownItems = view === undefined ? [] : withHeld(view.items, held)
  const cells = view === undefined ? [] : cellsOf({ ...view, items: shownItems })
  // Not over a month on its way, and not while a dropped card is still held: one move in the air at a time.
  const bounds = view === undefined ? undefined : moveTargets(view.today, null)
  const drag = useMonthDrag(body, wide && !stale && held === undefined, (id, to) => void move(id, to, true), bounds)
  // The panel's day on a wide screen: the one picked in this grid, else today, else the 1st.
  const inGrid = picked !== undefined && view !== undefined && picked >= view.start && picked <= view.end
  const panelDay = inGrid ? picked : view === undefined ? undefined : view.today.slice(0, 7) === view.month ? view.today : `${view.month}-01`
  const day = wide ? panelDay : inGrid ? picked : undefined
  const items = shownItems.filter((item) => item.date === day)
  // `replace`: ‹ › step through months; the browser's Back leaves the month, it does not replay them.
  // The picked day belongs to the month it was picked in.
  const go = (to: string | undefined): void => {
    setPicked(undefined)
    navigate(to === undefined ? 'month' : `month/${to}`, { replace: true })
  }

  return (
    <>
      <PageBar title={shown === undefined ? 'Month' : wide ? monthTitle(shown) : shortMonthTitle(shown)} back={{ label: 'Board', go: () => navigate('') }} pendingTotal={pendingTotal} onMenu={openDrawer}>
        {shown === undefined ? null : (
          <span class="t-month-nav">
            <button type="button" class="icon-btn" aria-label="Previous month" onClick={() => go(shiftMonth(shown, -1))}>
              <Icon name="caret-left" size={18} />
            </button>
            <button type="button" class="icon-btn" aria-label="Next month" onClick={() => go(shiftMonth(shown, 1))}>
              <Icon name="caret-right" size={18} />
            </button>
            <button type="button" class="btn sm quiet" onClick={() => go(undefined)} disabled={view !== undefined && view.today.slice(0, 7) === shown}>
              Today
            </button>
          </span>
        )}
      </PageBar>
      <div class="t-screen t-month-screen">
        {error === undefined ? null : (
          <div class="t-pad-x">
            <ErrorNotice
              message={error}
              action={{
                label: 'Try again',
                run: () => {
                  clearError()
                  void reload()
                },
              }}
            />
          </div>
        )}
        {view === undefined ? null : (
          // Not the month asked for: no day of it can be opened, and it is busy only while still being read.
          <div ref={body} class={stale ? 't-month-body t-month-stale' : 't-month-body'} aria-busy={stale && error === undefined} inert={stale}>
            <MonthGrid cells={cells} wide={wide} selected={wide ? day : undefined} onDay={setPicked} {...(wide ? { drag } : {})} />
            {wide && day !== undefined ? (
              <aside class="t-day-panel" aria-labelledby="t-day-panel-title">
                <h2 id="t-day-panel-title" class="t-day-head" tabIndex={-1}>
                  {dayTitle(day)}
                </h2>
                <DayList date={day} items={items} month={view.month} navigate={navigate} onMove={setMoving} onOccurrence={setOccurrence} onAdd={(text) => add(text, day)} error={error} />
              </aside>
            ) : null}
          </div>
        )}
      </div>
      {/* Beside the bar, not inside the screen: the sheet makes inert what is beside it, ‹ › included. */}
      {!wide && day !== undefined && view !== undefined ? (
        <Sheet id="t-day-sheet-title" title={dayTitle(day)} onClose={() => setPicked(undefined)}>
          <DayList date={day} items={items} month={view.month} navigate={navigate} onMove={setMoving} onOccurrence={setOccurrence} onAdd={(text) => add(text, day)} error={error} />
        </Sheet>
      ) : null}
      {occurrence === undefined || view === undefined ? null : (
        <OccurrenceFlow
          item={occurrence}
          month={view.month}
          today={view.today}
          api={api}
          error={error}
          post={post}
          materialize={materialize}
          navigate={navigate}
          onMoveCard={setMoving}
          onClose={() => setOccurrence(undefined)}
        />
      )}
      {moving === undefined || view === undefined ? null : (
        <DayMoveSheet
          card={moving}
          today={view.today}
          error={error}
          onMove={(due) => move(moving.id, due)}
          onClose={() => setMoving(undefined)}
          // The row that opened it has gone to another day: the focus goes to the day's title.
          focusBack={() => document.getElementById('t-day-sheet-title') ?? document.getElementById('t-day-panel-title')}
        />
      )}
    </>
  )
}
