/**
 * The board's bar, one for both widths (design D3): the ☰, the cycle and how the week goes, the
 * «N overdue» pill at the end of the cycle's line — under the title on the phone, so the title is
 * never cut, as in the mockup; beside it on a wide screen (it replaces the overdue strip, crit. 1.3) —
 * What's next, «N snoozed» (only while one is; it opens their list, crit. 4.2), the Triage chip and —
 * on the phone — the filter.
 *
 * The Triage chip carries `data-triage-chip`: it is where a capture lands on the phone (D1). On a
 * wide screen with Triage as the board's first column, the chip is not drawn.
 */

import type { BoardView, Task } from '../types.ts'
import { TopBar } from './bar.tsx'
import { Icon } from './icon.tsx'
import { cycleTitle } from './model.ts'

export function BoardHeader({
  view,
  wide,
  week,
  late,
  onLate,
  snoozed,
  onSnoozed,
  showTriage,
  filters,
  onFilter,
  navigate,
  pendingTotal,
  onMenu,
}: {
  readonly view: BoardView
  readonly wide: boolean
  readonly week: string
  /** Overdue cards, oldest first: the pill opens the first. */
  readonly late: readonly Task[]
  readonly onLate: (task: Task) => void
  /** How many cards are snoozed: the chip shows only above 0. */
  readonly snoozed: number
  readonly onSnoozed: () => void
  readonly showTriage: boolean
  /** How many filters are on: the phone's funnel shows a dot. */
  readonly filters: number
  readonly onFilter: () => void
  readonly navigate: (rest: string) => void
  readonly pendingTotal: number
  readonly onMenu: () => void
}) {
  const title = cycleTitle(view.openCycle, view.openRange)
  const oldest = late[0]
  return (
    <TopBar pendingTotal={pendingTotal} onMenu={onMenu}>
      {/* `data-board-heading`: where the focus lands back from the review (`use-review-route.ts`). */}
      <h1 class="sr-only" data-board-heading tabIndex={-1}>
        Tasks
      </h1>
      {/* The name is the button; its ::after stretches over the block, so the week line opens Cycles too. */}
      <div class="t-cycle">
        <button type="button" class="t-cycle-name" aria-label={`${title}, ${week}. Past cycles`} onClick={() => navigate('cycles')}>
          {title}
          <Icon name="caret-down" size={14} />
        </button>
        <span class="t-cycle-line">
          <span class="t-week num" aria-hidden="true">
            {week}
          </span>
          {oldest === undefined ? null : (
            <button type="button" class="t-late" aria-label={`${late.length} overdue. Open ${oldest.title}`} onClick={() => onLate(oldest)}>
              {late.length} overdue
            </button>
          )}
        </span>
      </div>
      <span class="t-bar-gap" />
      {wide ? (
        <button type="button" class="btn sm quiet t-next-open" onClick={() => navigate('next')}>
          <Icon name="lightbulb" size={16} />
          What's next?
        </button>
      ) : (
        <button type="button" class="icon-btn" aria-label="What's next?" onClick={() => navigate('next')}>
          <Icon name="lightbulb" size={20} />
        </button>
      )}
      {snoozed > 0 ? (
        <button type="button" class="btn sm quiet t-snoozed-chip" aria-haspopup="dialog" onClick={onSnoozed}>
          <span class="num">{snoozed}</span> snoozed
        </button>
      ) : null}
      {showTriage ? (
        <button type="button" class="t-triage" data-triage-chip onClick={() => navigate('triage')}>
          <Icon name="tray" size={wide ? 16 : 20} />
          <span class="sr-only">Triage, {view.triage} waiting</span>
          {wide ? <span aria-hidden="true">Triage</span> : null}
          <span class="count-ask num" aria-hidden="true">
            {view.triage}
          </span>
        </button>
      ) : null}
      {wide ? null : (
        <button type="button" class="icon-btn" aria-label={filters > 0 ? `Filter, ${filters} on` : 'Filter'} onClick={onFilter}>
          <Icon name="funnel" size={20} />
          {/* A dot in the accent, not the shell's amber badge: a filter is on, nothing waits for you. */}
          {filters > 0 ? <span class="t-filter-dot" aria-hidden="true" /> : null}
        </button>
      )}
    </TopBar>
  )
}
