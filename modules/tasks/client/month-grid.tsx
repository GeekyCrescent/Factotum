/**
 * The grid of the month (spec 2026-11-28-calendario, design D7 and D8; crit. 1.2, 1.7): 42 days,
 * Monday to Sunday, the days outside the month dimmed and today with its number in `--accent`.
 *
 * EACH DAY IS ONE BUTTON that opens its list — the wide cell's titles are part of its face, not
 * controls of their own. Its name says the day, how many things it holds and whether it is today, so
 * the grid reads without seeing it.
 *
 * WIDE: up to `CELL_TITLES` titles and «+N»; a Triage line carries the `tray`, a done one a line
 * through, an occurrence (a card or a future day) the `repeat` glyph, and a missed day says «missed»,
 * dimmed. PHONE (390 px): the number and a dot per kind — filled for open, a square for a future
 * occurrence, a ring for done: shape, not only colour.
 */

import { Icon } from './icon.tsx'
import type { MonthDrag } from './month-drag.ts'
import { canDrag } from './month-drag-model.ts'
import { CELL_TITLES, dayTitle, dotsOf, isCardItem, itemKey, visibleIn, type Cell, type RenderedItem, type SeriesItem } from './month-model.ts'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function labelOf(cell: Cell): string {
  const count = cell.items.length
  const things = count === 0 ? 'nothing' : count === 1 ? '1 item' : `${count} items`
  return `${dayTitle(cell.date)}, ${things}${cell.isToday ? ', today' : ''}`
}

/** A series' day on a wide cell: a future one with the repeat glyph (and its hour), a missed one dimmed and said. */
function SeriesLine({ item }: { readonly item: SeriesItem }) {
  const time = 'time' in item ? item.time : undefined
  if (item.kind === 'missed') {
    return (
      <span class="t-cell-line t-cell-missed">
        <span class="t-cell-title">{item.series.title}</span>
        <span class="t-cell-tag">missed</span>
      </span>
    )
  }
  return (
    <span class="t-cell-line t-cell-occurrence">
      {time === undefined ? null : <span class="t-cell-time num">{time}</span>}
      <Icon name="repeat" size={11} />
      <span class="t-cell-title">{item.series.title}</span>
    </span>
  )
}

/** A wide cell's line. One that `canDrag` takes the pointer: it can be carried to another day (crit. 2.5). */
function Line({ item, drag }: { readonly item: RenderedItem; readonly drag: MonthDrag | undefined }) {
  if (!isCardItem(item)) return <SeriesLine item={item} />
  const done = item.kind === 'done'
  const time = 'time' in item ? item.time : undefined
  const movable = drag !== undefined && canDrag(item)
  const classes = [
    't-cell-line',
    done ? 't-cell-done' : item.card.status === 'triage' ? 't-cell-triage' : '',
    movable ? 't-cell-movable' : '',
    drag?.dragging === item.card.id && item.kind === 'card' ? 't-cell-dragged' : '',
  ]
  return (
    <span
      class={classes.filter((c) => c !== '').join(' ')}
      {...(movable ? { onPointerDown: (event: PointerEvent) => drag.start(event, item.card.id, item.date) } : {})}
    >
      {time === undefined ? null : <span class="t-cell-time num">{time}</span>}
      {item.card.status === 'triage' ? <Icon name="tray" size={11} /> : null}
      {item.card.series !== undefined ? <Icon name="repeat" size={11} /> : null}
      {item.card.alarm && !done ? <Icon name="bell" size={11} /> : null}
      <span class="t-cell-title">{item.card.title}</span>
    </span>
  )
}

export function MonthGrid({
  cells,
  wide,
  selected,
  onDay,
  drag,
}: {
  readonly cells: readonly Cell[]
  readonly wide: boolean
  readonly selected: string | undefined
  readonly onDay: (date: string) => void
  /** The drag between days: wide screens only. */
  readonly drag?: MonthDrag
}) {
  return (
    <div class="t-month">
      <div class="t-month-head" aria-hidden="true">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <ol class="t-month-days">
        {cells.map((cell) => {
          const { shown, more } = visibleIn(cell, CELL_TITLES)
          const classes = [
            't-cell',
            cell.isOutside ? 't-cell-outside' : '',
            cell.isToday ? 't-cell-today' : '',
            cell.date === selected ? 't-cell-selected' : '',
            cell.date === drag?.dropOn ? 't-cell-drop' : '',
          ]
          return (
            <li key={cell.date} class={cell.isOutside ? undefined : 't-day-in'}>
              <button
                type="button"
                data-day={cell.date}
                class={classes.filter((c) => c !== '').join(' ')}
                aria-label={labelOf(cell)}
                aria-current={cell.isToday ? 'date' : undefined}
                aria-pressed={wide ? cell.date === selected : undefined}
                aria-haspopup={wide ? undefined : 'dialog'}
                onClick={() => onDay(cell.date)}
              >
                <span class="t-cell-day num">{cell.day}</span>
                {wide ? (
                  <span class="t-cell-lines">
                    {shown.map((item) => (
                      <Line key={itemKey(item)} item={item} drag={drag} />
                    ))}
                    {more > 0 ? <span class="t-cell-more num">+{more}</span> : null}
                  </span>
                ) : (
                  <span class="t-cell-dots">
                    {dotsOf(cell).map((dot) => (
                      <span key={dot} class={`t-dot t-dot-${dot}`} />
                    ))}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
