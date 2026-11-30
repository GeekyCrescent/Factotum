/**
 * One day of the month (spec 2026-11-28-calendario, design D7; crit. 1.7): the day as its title and
 * `dayList` under it — with an hour first, then open by priority, then Triage, then done. A sheet on the
 * phone, a panel beside the grid on a wide screen; `month.tsx` decides which.
 *
 * EVERY ROW SAYS WHAT IT IS IN WORDS, not only in colour: «Triage», «Reminder», «Snoozed», a check and
 * a line through a done card, the hour, and the `bell` with «Alarm» (crit. 1.4, 1.5, 1.6).
 *
 * READ-ONLY IN PHASE 1: a row opens its card (`openPathOf`). «Add to <day>» and «Move to day…» come
 * with phase 2.
 */

import type { CalendarItem } from '../types.ts'
import { Icon } from './icon.tsx'
import { dayList, openPathOf, type RenderedItem } from './month-model.ts'

function Row({
  item,
  month,
  timed,
  navigate,
}: {
  readonly item: RenderedItem
  readonly month: string
  /** Some row of the day has an hour: every row keeps the column, so the titles line up. */
  readonly timed: boolean
  readonly navigate: (rest: string) => void
}) {
  const path = openPathOf(item, month)
  const { card } = item
  const done = item.kind === 'done'
  const time = 'time' in item ? item.time : undefined
  return (
    <li>
      <button type="button" class={done ? 't-day-row t-day-done' : 't-day-row'} onClick={() => path !== undefined && navigate(path)}>
        {timed ? <span class="t-day-time num">{time ?? ''}</span> : null}
        {done ? <Icon name="check-square" size={16} class="t-day-check" /> : null}
        <span class="t-day-title">
          {done ? <span class="sr-only">Done: </span> : null}
          {card.title}
        </span>
        <span class="t-day-tags">
          {item.kind === 'reminder' ? <span class="t-day-tag">Reminder</span> : null}
          {card.status === 'triage' ? <span class="t-day-tag t-day-triage">Triage</span> : null}
          {card.snoozed ? <span class="t-day-tag">Snoozed</span> : null}
          {card.alarm && !done ? (
            <span class="t-day-tag">
              <Icon name="bell" size={13} />
              Alarm{card.status === 'triage' ? <span class="sr-only">, rings once accepted</span> : null}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  )
}

export function DayList({
  items,
  month,
  navigate,
}: {
  readonly items: readonly CalendarItem[]
  readonly month: string
  readonly navigate: (rest: string) => void
}) {
  const list = dayList(items)
  if (list.length === 0) return <p class="t-day-empty dim-2">Nothing on this day.</p>
  const timed = list.some((item) => 'time' in item && item.time !== undefined)
  return (
    <ul class="t-day-list">
      {list.map((item) => (
        <Row key={`${item.kind}:${item.card.id}`} item={item} month={month} timed={timed} navigate={navigate} />
      ))}
    </ul>
  )
}
