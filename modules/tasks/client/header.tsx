/**
 * The board's bar, one for both widths (design D3): the ☰, the cycle and how the week goes, the
 * «N overdue» pill at the end of the cycle's line — under the title on the phone, so the title is
 * never cut, as in the mockup; beside it on a wide screen (it replaces the overdue strip, crit. 1.3) —
 * What's next, «N snoozed» (only while one is; it opens their list, crit. 4.2; a moon and the number on
 * the phone, so the month's button fits), «Alarms phone» (a chip
 * on a wide screen, an icon with a dot on the phone, where the chip did not fit; maqueta G1, crit. 29),
 * the Triage chip and — on the phone — the filter. The calendar opens the month in both widths
 * (spec 2026-11-28-calendario, decision 1), an icon with its name in `aria-label`.
 *
 * The Triage chip carries `data-triage-chip`: it is where a capture lands on the phone (D1). On a
 * wide screen with Triage as the board's first column, the chip is not drawn.
 */

import type { BoardView, Task } from '../types.ts'
import type { phoneChipOf } from './alarm-model.ts'
import { TopBar } from './bar.tsx'
import { Icon } from './icon.tsx'
import { cycleTitle } from './model.ts'

/** The state is in the name too, not only in the colour or the dot. */
function phoneLabel(phone: ReturnType<typeof phoneChipOf>): string {
  if (phone.tone === 'none') return 'Alarms phone, none paired'
  return phone.toFix > 0 ? `Alarms phone, ${phone.toFix} to fix` : 'Alarms phone, all set'
}

export function BoardHeader({
  view,
  wide,
  week,
  late,
  onLate,
  snoozed,
  onSnoozed,
  phone,
  onPhone,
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
  /** The paired phone's chip; `undefined` while `GET /phone` has not answered (or has no route). */
  readonly phone: ReturnType<typeof phoneChipOf> | undefined
  readonly onPhone: () => void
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
      <button type="button" class="icon-btn" aria-label="Month" onClick={() => navigate('month')}>
        <Icon name="calendar-blank" size={20} />
      </button>
      {snoozed > 0 ? (
        // On the phone, a moon and the number: with Month in the bar, «N snoozed» in words no longer fits.
        <button type="button" class="btn sm quiet t-snoozed-chip" aria-haspopup="dialog" aria-label={`${snoozed} snoozed`} onClick={onSnoozed}>
          {wide ? null : <Icon name="moon" size={16} />}
          <span class="num">{snoozed}</span>
          {wide ? ' snoozed' : null}
        </button>
      ) : null}
      {phone === undefined ? null : wide ? (
        <button type="button" class="btn sm quiet t-phone-chip" data-tone={phone.tone} aria-haspopup="dialog" aria-label={phoneLabel(phone)} onClick={onPhone}>
          <span class="t-phone-led" aria-hidden="true" />
          Alarms phone{phone.toFix > 0 ? ` · ${phone.toFix} to fix` : ''}
        </button>
      ) : (
        <button
          type="button"
          class="icon-btn t-phone-icon"
          aria-haspopup="dialog"
          aria-label={phoneLabel(phone)}
          onClick={onPhone}
        >
          <Icon name="device-mobile" size={20} />
          {phone.toFix > 0 ? <span class="t-phone-dot" aria-hidden="true" /> : null}
        </button>
      )}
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
