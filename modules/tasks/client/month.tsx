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
 */

import { useState } from 'preact/hooks'
import { PageBar } from './bar.tsx'
import type { ViewProps } from './contract.ts'
import { Icon } from './icon.tsx'
import { DayList } from './month-day.tsx'
import { MonthGrid } from './month-grid.tsx'
import { cellsOf, dayTitle, monthTitle, shiftMonth, shortMonthTitle } from './month-model.ts'
import { ErrorNotice } from './notice.tsx'
import { Sheet } from './sheet.tsx'
import { useWide } from './use-board.ts'
import { useMonth } from './use-month.ts'

export function Month({ props, month }: { readonly props: ViewProps; readonly month: string | undefined }) {
  const { api, navigate, openDrawer, pendingTotal } = props
  const { view, error, reload } = useMonth(api, month)
  const wide = useWide()
  const [picked, setPicked] = useState<string | undefined>(undefined)
  // The URL's month wins: a second quick › counts from it, not from the month still on screen.
  const shown = month ?? view?.month
  // The previous month stays on screen, dimmed and busy, until the one asked for arrives (or fails).
  const stale = view !== undefined && shown !== view.month
  const cells = view === undefined ? [] : cellsOf(view)
  // The panel's day on a wide screen: the one picked in this grid, else today, else the 1st.
  const inGrid = picked !== undefined && view !== undefined && picked >= view.start && picked <= view.end
  const panelDay = inGrid ? picked : view === undefined ? undefined : view.today.slice(0, 7) === view.month ? view.today : `${view.month}-01`
  const day = wide ? panelDay : inGrid ? picked : undefined
  const items = view?.items.filter((item) => item.date === day) ?? []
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
            <ErrorNotice message={error} action={{ label: 'Try again', run: () => void reload() }} />
          </div>
        )}
        {view === undefined ? null : (
          // Not the month asked for: no day of it can be opened, and it is busy only while still being read.
          <div class={stale ? 't-month-body t-month-stale' : 't-month-body'} aria-busy={stale && error === undefined} inert={stale}>
            <MonthGrid cells={cells} wide={wide} selected={wide ? day : undefined} onDay={setPicked} />
            {wide && day !== undefined ? (
              <aside class="t-day-panel" aria-labelledby="t-day-panel-title">
                <h2 id="t-day-panel-title" class="t-day-head">
                  {dayTitle(day)}
                </h2>
                <DayList items={items} month={view.month} navigate={navigate} />
              </aside>
            ) : null}
          </div>
        )}
      </div>
      {/* Beside the bar, not inside the screen: the sheet makes inert what is beside it, ‹ › included. */}
      {!wide && day !== undefined && view !== undefined ? (
        <Sheet id="t-day-sheet-title" title={dayTitle(day)} onClose={() => setPicked(undefined)}>
          <DayList items={items} month={view.month} navigate={navigate} />
        </Sheet>
      ) : null}
    </>
  )
}
