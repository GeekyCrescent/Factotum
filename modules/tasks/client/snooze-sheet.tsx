/**
 * The snooze sheet (design D6, «El cliente»; crit. 4.1): «Tomorrow», «Monday» (the next one; a week
 * away when today is a Monday) and «Pick a date», a date field bounded by `min` and `max` — tomorrow
 * to today + 366 days, the daemon's own limits. «Today» is `today`, the daemon's day (crit. 4.0).
 *
 * It only says WHICH day (`onPick`): the caller sends it. From the board that is the flight of D1
 * with `sink` (the card is on screen); from the task view, a plain send (the card is not mounted).
 * While it is open the board's shortcuts are off: it is a `.sheet` (`keys-model.ts`, `inDialog`).
 */

import { useState } from 'preact/hooks'
import { dayOf, shortDay } from './model.ts'
import { Sheet } from './sheet.tsx'
import { pickable, snoozeOptions } from './snooze-model.ts'

export function SnoozeSheet({
  title,
  today,
  busy = false,
  onPick,
  onClose,
  focusBack,
}: {
  /** The card's title, as the sheet's crumb. */
  readonly title: string
  readonly today: string
  /** A send in progress: nothing can be picked twice. */
  readonly busy?: boolean
  readonly onPick: (until: string) => void
  readonly onClose: () => void
  /** Where the focus goes on close when the card it came from is gone (`sheet.tsx`). */
  readonly focusBack?: () => HTMLElement | null | false
}) {
  const options = snoozeOptions(today)
  const [date, setDate] = useState('')
  // Said before a wrong date is typed, not after: the field's own range, in words.
  const range = `Tomorrow to ${shortDay(options.max)} ${options.max.slice(0, 4)}`
  const wrong = date !== '' && !pickable(date, options)
  const choices = [
    { label: 'Tomorrow', until: options.tomorrow },
    { label: 'Monday', until: options.monday },
  ]
  return (
    <Sheet id="t-snooze-title" title={`Snooze «${title}»`} crumb onClose={onClose} {...(focusBack === undefined ? {} : { focusBack })}>
      <div class="t-snooze">
        {choices.map((choice) => (
          <button key={choice.label} type="button" class="btn t-snooze-choice" disabled={busy} onClick={() => onPick(choice.until)}>
            <span>{choice.label}</span>
            <span class="dim-2">{dayOf(choice.until)}</span>
          </button>
        ))}
        <form
          class="t-snooze-pick"
          onSubmit={(event) => {
            event.preventDefault()
            if (pickable(date, options)) onPick(date)
          }}
        >
          <label for="t-snooze-date">Pick a date</label>
          <input
            id="t-snooze-date"
            type="date"
            min={options.min}
            max={options.max}
            value={date}
            aria-describedby="t-snooze-range"
            aria-invalid={wrong}
            onInput={(event) => setDate((event.currentTarget as HTMLInputElement).value)}
          />
          <button type="submit" class="btn primary" disabled={busy || !pickable(date, options)}>
            Snooze
          </button>
          <p id="t-snooze-range" class="t-snooze-range">
            {wrong ? `Not a day it takes. ${range}.` : range}
          </p>
        </form>
      </div>
    </Sheet>
  )
}
