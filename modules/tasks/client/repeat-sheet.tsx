/**
 * «Repeat» (spec 2026-11-28-calendario, design D9; crit. 4.1): the pattern (five of them), the reminder's
 * hour, «Alarm» (only with an hour), the end, «Use this card for the next ones» and «Stop repeating».
 *
 * THE SAME SHEET CREATES AND EDITS: on a card that does not repeat, Save makes it the first occurrence
 * (`POST /tasks/:id/repeat`); on a series, it changes what is to come (`POST /series/:id`, which makes
 * and touches no card, crit. 3.9), with `templateFrom` when «Use this card…» is on. That option shows
 * only when the sheet was opened from an occurrence's view — never from the month's «Edit series».
 *
 * The form is `repeat-model.ts`: what cannot be saved names its field here, before a round trip — the
 * field is marked (`aria-invalid`, described by the message) and takes the focus. A refusal of the
 * daemon is said in the sheet too (`role="alert"`): the page's notice is behind it.
 *
 * WHILE A SAVE OR A STOP IS ON ITS WAY THE SHEET DOES NOT CLOSE (review of phase 4): an answer that
 * came after it was closed would otherwise close or act on whatever was opened since.
 *
 * The alarm is the owner's choice, kept while the hour is edited; it only counts with an hour
 * (`effective`), so clearing a segment of the time does not lose it.
 */

import { useRef, useState } from 'preact/hooks'
import type { Series, Weekday } from '../types.ts'
import { formOf, PATTERNS, repeatOf, WEEKDAYS, type RepeatBody, type RepeatForm } from './repeat-model.ts'
import { Sheet } from './sheet.tsx'

export interface RepeatSave extends RepeatBody {
  /** The occurrence whose fields become the template. */
  readonly templateFrom?: string
}

const ERROR_ID = 't-repeat-error'

/** The form as it counts: an alarm only with an hour. */
function effective(form: RepeatForm): RepeatForm {
  return { ...form, alarm: form.alarm && form.time !== '' }
}

export function RepeatSheet({
  series,
  occurrenceId,
  today,
  error,
  onSave,
  onStop,
  onClose,
  focusBack,
}: {
  /** The series being edited; none for a card about to repeat. */
  readonly series: Series | undefined
  /** Opened from this occurrence's view: «Use this card for the next ones» can take it. */
  readonly occurrenceId?: string
  readonly today: string
  /** The screen's error, said here after a save or a stop from here failed. */
  readonly error: string | undefined
  readonly onSave: (save: RepeatSave) => Promise<boolean>
  readonly onStop?: () => Promise<boolean>
  readonly onClose: () => void
  readonly focusBack?: () => HTMLElement | null | false
}) {
  const [form, setForm] = useState<RepeatForm>(() => formOf(series, today))
  const [useCard, setUseCard] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tried, setTried] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const shaped = repeatOf(effective(form))
  const set = (over: Partial<RepeatForm>): void => setForm((was) => ({ ...was, ...over }))
  const toggle = (day: Weekday): void => set({ days: form.days.includes(day) ? form.days.filter((d) => d !== day) : [...form.days, day] })
  const close = (): void => {
    if (!busy) onClose()
  }

  const run = async (act: () => Promise<boolean>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    let done = false
    try {
      done = await act()
    } catch {
      // `act` is not meant to reject; if it does, it is a failure the sheet says, not a silent one.
      done = false
    } finally {
      setBusy(false)
    }
    if (done) onClose()
    else setFailed(true)
  }
  const save = (): void => {
    setTried(true)
    if (!shaped.ok) {
      root.current?.querySelector<HTMLElement>(`[data-field="${shaped.field}"]`)?.focus()
      return
    }
    void run(() => onSave(useCard && occurrenceId !== undefined ? { ...shaped.body, templateFrom: occurrenceId } : shaped.body))
  }
  const fieldError = tried && !shaped.ok ? shaped : undefined
  /** The marks of a field the form refused: invalid, and described by the message. */
  const marks = (field: keyof RepeatForm) =>
    fieldError?.field === field ? { 'aria-invalid': true, 'aria-describedby': ERROR_ID, 'data-field': field } : { 'data-field': field }
  const pattern = form.pattern
  const hasTime = form.time !== ''

  const foot = (
    <>
      {series !== undefined && onStop !== undefined ? (
        <button type="button" class="btn quiet" aria-disabled={busy} onClick={() => void run(onStop)}>
          Stop repeating
        </button>
      ) : null}
      <span class="t-grow" />
      <button type="button" class="btn primary" aria-disabled={busy} onClick={save}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </>
  )
  return (
    <Sheet id="t-repeat-title" title="Repeat" onClose={close} foot={foot} {...(focusBack === undefined ? {} : { focusBack })}>
      <div class="t-repeat" ref={root}>
        <label class="t-repeat-field">
          <span>Pattern</span>
          <select value={pattern} onChange={(event) => set({ pattern: (event.target as HTMLSelectElement).value as RepeatForm['pattern'] })}>
            {PATTERNS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {pattern === 'days' || pattern === 'weeks' ? (
          <label class="t-repeat-field">
            <span>{pattern === 'days' ? 'Every how many days' : 'Every how many weeks'}</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={pattern === 'days' ? 365 : 52}
              value={form.interval}
              onInput={(event) => set({ interval: (event.target as HTMLInputElement).value })}
              {...marks('interval')}
            />
          </label>
        ) : null}
        {pattern === 'weekly' || pattern === 'weeks' ? (
          <fieldset class="t-repeat-days" {...(fieldError?.field === 'days' ? { 'aria-describedby': ERROR_ID } : {})}>
            <legend>Repeat on</legend>
            {WEEKDAYS.map((w, i) => (
              <button
                key={w.value}
                type="button"
                class="t-repeat-day"
                aria-pressed={form.days.includes(w.value)}
                onClick={() => toggle(w.value)}
                {...(i === 0 ? { 'data-field': 'days' } : {})}
              >
                {w.short}
              </button>
            ))}
          </fieldset>
        ) : null}
        {pattern === 'monthly' ? (
          <label class="t-repeat-field">
            <span>Day of the month</span>
            <input type="number" inputMode="numeric" min={1} max={31} value={form.day} onInput={(event) => set({ day: (event.target as HTMLInputElement).value })} {...marks('day')} />
          </label>
        ) : null}
        <label class="t-repeat-field">
          <span>Reminder at</span>
          <input type="time" value={form.time} onInput={(event) => set({ time: (event.target as HTMLInputElement).value })} {...marks('time')} />
        </label>
        <label class="t-repeat-check">
          <input
            type="checkbox"
            checked={form.alarm && hasTime}
            disabled={!hasTime}
            aria-describedby={hasTime ? undefined : 't-repeat-alarm-hint'}
            onChange={(event) => set({ alarm: (event.target as HTMLInputElement).checked })}
            {...marks('alarm')}
          />
          <span>Alarm</span>
        </label>
        {hasTime ? null : (
          <p id="t-repeat-alarm-hint" class="t-repeat-hint dim-2">
            An alarm needs a reminder time.
          </p>
        )}
        <div class="t-repeat-field">
          <label for="t-repeat-until">
            <span>Ends {form.until === '' ? <span class="dim-2">· never</span> : null}</span>
          </label>
          <span class="t-repeat-until">
            <input id="t-repeat-until" type="date" min={today} value={form.until} onInput={(event) => set({ until: (event.target as HTMLInputElement).value })} {...marks('until')} />
            <button type="button" class="btn sm quiet" aria-label="No end (clear the end date)" aria-disabled={form.until === ''} onClick={() => set({ until: '' })}>
              No end
            </button>
          </span>
        </div>
        {series !== undefined && occurrenceId !== undefined ? (
          <label class="t-repeat-check">
            <input type="checkbox" checked={useCard} onChange={(event) => setUseCard((event.target as HTMLInputElement).checked)} />
            <span>Use this card for the next ones</span>
          </label>
        ) : null}
        {fieldError !== undefined ? (
          <p id={ERROR_ID} class="t-move-error" role="alert">
            {fieldError.reason}
          </p>
        ) : failed ? (
          <p class="t-move-error" role="alert">
            {error ?? 'It was not saved.'}
          </p>
        ) : null}
      </div>
    </Sheet>
  )
}
