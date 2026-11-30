/**
 * The grid of the month (spec 2026-11-28-calendario, design D7 and D8; crit. 1.2, 1.7): 42 days,
 * Monday to Sunday, the days outside the month dimmed and today with its number in `--accent`.
 *
 * EACH DAY IS ONE BUTTON that opens its list — the wide cell's titles are part of its face, not
 * controls of their own. Its name says the day, how many things it holds and whether it is today, so
 * the grid reads without seeing it.
 *
 * WIDE: up to `CELL_TITLES` titles and «+N»; a Triage line carries the `tray`, a done one a line
 * through. PHONE (390 px): the number and a dot per kind — a filled dot for open, a ring for done:
 * shape, not only colour.
 */

import { Icon } from './icon.tsx'
import { CELL_TITLES, dayTitle, dotsOf, visibleIn, type Cell, type RenderedItem } from './month-model.ts'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function labelOf(cell: Cell): string {
  const count = cell.items.length
  const things = count === 0 ? 'nothing' : count === 1 ? '1 item' : `${count} items`
  return `${dayTitle(cell.date)}, ${things}${cell.isToday ? ', today' : ''}`
}

function Line({ item }: { readonly item: RenderedItem }) {
  const done = item.kind === 'done'
  const time = 'time' in item ? item.time : undefined
  return (
    <span class={done ? 't-cell-line t-cell-done' : item.card.status === 'triage' ? 't-cell-line t-cell-triage' : 't-cell-line'}>
      {time === undefined ? null : <span class="t-cell-time num">{time}</span>}
      {item.card.status === 'triage' ? <Icon name="tray" size={11} /> : null}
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
}: {
  readonly cells: readonly Cell[]
  readonly wide: boolean
  readonly selected: string | undefined
  readonly onDay: (date: string) => void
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
          const classes = ['t-cell', cell.isOutside ? 't-cell-outside' : '', cell.isToday ? 't-cell-today' : '', cell.date === selected ? 't-cell-selected' : '']
          return (
            <li key={cell.date} class={cell.isOutside ? undefined : 't-day-in'}>
              <button
                type="button"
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
                      <Line key={`${item.kind}:${item.card.id}`} item={item} />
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
