/**
 * One day of the month (spec 2026-11-28-calendario, design D7; crit. 1.7): the day as its title and
 * `dayList` under it — with an hour first, then open by priority, then Triage, then done. A sheet on the
 * phone, a panel beside the grid on a wide screen; `month.tsx` decides which.
 *
 * EVERY ROW SAYS WHAT IT IS IN WORDS, not only in colour: «Triage», «Reminder», «Snoozed», a check and
 * a line through a done card, the hour, and the `bell` with «Alarm» (crit. 1.4, 1.5, 1.6).
 *
 * A row opens its card (`openPathOf`). An open row (Triage included) also has «Move to day…», which
 * opens `day-move-sheet.tsx` (crit. 2.4); a done one keeps its day (crit. 2.8). Under the list, «Add to
 * <day>» makes a capture on that day: in Triage, shown there at once (crit. 2.1). A failed add keeps
 * the text in the field; the screen's notice says why.
 */

import { useState } from 'preact/hooks'
import type { CalendarCard, CalendarItem } from '../types.ts'
import { Icon } from './icon.tsx'
import { dayOf } from './model.ts'
import { dayList, isCardItem, itemKey, openPathOf, type CardItem, type OccurrenceItem, type SeriesItem } from './month-model.ts'
import { canMove } from './reschedule-model.ts'
import { unreadAfter, type AddResult } from './use-month.ts'

/** A series' day: a future one opens its sheet (crit. 4.2); a missed one is said, with no action (crit. 4.3). */
function SeriesRow({ item, timed, onOccurrence }: { readonly item: SeriesItem; readonly timed: boolean; readonly onOccurrence: (item: OccurrenceItem) => void }) {
  const time = 'time' in item ? item.time : undefined
  if (item.kind === 'missed') {
    return (
      <li class="t-day-missed">
        <span class="t-day-row">
          {timed ? <span class="t-day-time num" /> : null}
          <span class="t-day-title">{item.series.title}</span>
          <span class="t-day-tags">
            <span class="t-day-tag">missed</span>
          </span>
        </span>
      </li>
    )
  }
  return (
    <li>
      <button type="button" class="t-day-row" aria-haspopup="dialog" onClick={() => onOccurrence(item)}>
        {timed ? <span class="t-day-time num">{time ?? ''}</span> : null}
        <Icon name="repeat" size={16} class="t-day-repeat" />
        <span class="t-day-title">{item.series.title}</span>
        <span class="t-day-tags">
          <span class="t-day-tag">Repeats</span>
        </span>
      </button>
    </li>
  )
}

function Row({
  item,
  month,
  timed,
  navigate,
  onMove,
}: {
  readonly item: CardItem
  readonly month: string
  /** Some row of the day has an hour: every row keeps the column, so the titles line up. */
  readonly timed: boolean
  readonly navigate: (rest: string) => void
  readonly onMove: (card: CalendarCard) => void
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
        {!done && card.series !== undefined ? <Icon name="repeat" size={16} class="t-day-repeat" /> : null}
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
      {!done && canMove(card.status) ? (
        <button type="button" class="btn sm quiet t-day-move" aria-haspopup="dialog" aria-label={`Move ${card.title} to another day`} onClick={() => onMove(card)}>
          Move…
        </button>
      ) : null}
    </li>
  )
}

/**
 * «Add to Wed 3»: a capture on that day. Enter sends. If it fails the text stays; if it went in and only
 * the read after it failed, the text goes (so it is not added twice). Either way it is said HERE, with
 * `role="alert"`: on the phone the screen's notice is behind the sheet. `readOnly`, not `disabled`,
 * while it sends, so the focus stays in the field for the next one.
 */
function AddToDay({ date, onAdd, error }: { readonly date: string; readonly onAdd: (text: string) => Promise<AddResult>; readonly error: string | undefined }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<AddResult | undefined>(undefined)
  const submit = async (event: Event): Promise<void> => {
    event.preventDefault()
    const value = text.trim()
    if (value === '' || busy) return
    setBusy(true)
    setOutcome(undefined)
    try {
      const result = await onAdd(value)
      // In, even if not shown yet: the text goes, so it is not added twice.
      if (result !== 'failed') setText('')
      setOutcome(result)
    } finally {
      setBusy(false)
    }
  }
  const label = `Add to ${dayOf(date)}`
  return (
    <>
      <form class="t-day-add" onSubmit={(event) => void submit(event)}>
        <Icon name="plus" size={14} />
        <input type="text" class="t-day-add-input" placeholder={label} aria-label={label} value={text} readOnly={busy} maxLength={1000} onInput={(event) => setText((event.target as HTMLInputElement).value)} />
      </form>
      {outcome === 'failed' || outcome === 'unread' ? (
        <p class="t-move-error" role="alert">
          {outcome === 'unread' ? unreadAfter('Added') : (error ?? 'It was not added.')}
        </p>
      ) : null}
    </>
  )
}

export function DayList({
  date,
  items,
  month,
  navigate,
  onMove,
  onOccurrence,
  onAdd,
  error,
}: {
  readonly date: string
  readonly items: readonly CalendarItem[]
  readonly month: string
  readonly navigate: (rest: string) => void
  readonly onMove: (card: CalendarCard) => void
  /** A future occurrence tapped: its sheet (crit. 4.2). */
  readonly onOccurrence: (item: OccurrenceItem) => void
  readonly onAdd: (text: string) => Promise<AddResult>
  /** The screen's error, said under the field when an add from it fails. */
  readonly error: string | undefined
}) {
  const list = dayList(items)
  const timed = list.some((item) => 'time' in item && item.time !== undefined)
  return (
    <>
      {list.length === 0 ? (
        <p class="t-day-empty dim-2">Nothing on this day.</p>
      ) : (
        <ul class="t-day-list">
          {list.map((item) => (
            isCardItem(item) ? (
              <Row key={itemKey(item)} item={item} month={month} timed={timed} navigate={navigate} onMove={onMove} />
            ) : (
              <SeriesRow key={itemKey(item)} item={item} timed={timed} onOccurrence={onOccurrence} />
            )
          ))}
        </ul>
      )}
      <AddToDay key={date} date={date} onAdd={onAdd} error={error} />
    </>
  )
}
