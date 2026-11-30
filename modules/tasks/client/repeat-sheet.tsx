/**
 * «Repeat» (spec 2026-11-28-calendario, design D9; crit. 4.1): the pattern (five of them), the reminder's
 * hour, «Alarm» (only with an hour), the end, «Use this card for the next ones» and «Stop repeating».
 *
 * THE SAME SHEET CREATES AND EDITS: on a card that does not repeat, Save makes it the first occurrence
 * (`POST /tasks/:id/repeat`); on a series, it changes what is to come (`POST /series/:id`, which makes
 * and touches no card, crit. 3.9), with `templateFrom` when «Use this card…» is on. That option shows
 * only when the sheet was opened from an occurrence's view — never from the month's «Edit series».
 *
 * The form is `repeat-model.ts`: what cannot be saved names its field here, before a round trip. A
 * refusal of the daemon is said in the sheet too (`role="alert"`): the page's notice is behind it.
 */

import { useState } from 'preact/hooks'
import type { Series, Weekday } from '../types.ts'
import { formOf, PATTERNS, repeatOf, WEEKDAYS, type RepeatBody, type RepeatForm } from './repeat-model.ts'
import { Sheet } from './sheet.tsx'

export interface RepeatSave extends RepeatBody {
  /** The occurrence whose fields become the template. */
  readonly templateFrom?: string
}

export function RepeatSheet({
  series,
  occurrenceId,
  today,
  error,
  onSave,
  onStop,
  onClose,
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
}) {
  const [form, setForm] = useState<RepeatForm>(() => formOf(series, today))
  const [useCard, setUseCard] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tried, setTried] = useState(false)
  const shaped = repeatOf(form)
  const set = (over: Partial<RepeatForm>): void => setForm((was) => ({ ...was, ...over, ...(over.time === '' ? { alarm: false } : {}) }))
  const toggle = (day: Weekday): void => set({ days: form.days.includes(day) ? form.days.filter((d) => d !== day) : [...form.days, day] })

  const run = async (act: () => Promise<boolean>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    let done = false
    try {
      done = await act()
    } finally {
      setBusy(false)
    }
    if (done) onClose()
    else setFailed(true)
  }
  const save = (): void => {
    setTried(true)
    if (!shaped.ok) return
    void run(() => onSave(useCard && occurrenceId !== undefined ? { ...shaped.body, templateFrom: occurrenceId } : shaped.body))
  }
  const fieldError = tried && !shaped.ok ? shaped : undefined
  const pattern = form.pattern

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
    <Sheet id="t-repeat-title" title="Repeat" onClose={onClose} foot={foot}>
      <div class="t-repeat">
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
            <input type="number" inputMode="numeric" min={1} max={pattern === 'days' ? 365 : 52} value={form.interval} onInput={(event) => set({ interval: (event.target as HTMLInputElement).value })} />
          </label>
        ) : null}
        {pattern === 'weekly' || pattern === 'weeks' ? (
          <fieldset class="t-repeat-days">
            <legend>On</legend>
            {WEEKDAYS.map((w) => (
              <button key={w.value} type="button" class="t-repeat-day" aria-pressed={form.days.includes(w.value)} onClick={() => toggle(w.value)}>
                {w.short}
              </button>
            ))}
          </fieldset>
        ) : null}
        {pattern === 'monthly' ? (
          <label class="t-repeat-field">
            <span>Day of the month</span>
            <input type="number" inputMode="numeric" min={1} max={31} value={form.day} onInput={(event) => set({ day: (event.target as HTMLInputElement).value })} />
          </label>
        ) : null}
        <label class="t-repeat-field">
          <span>Reminder at</span>
          <input type="time" value={form.time} onInput={(event) => set({ time: (event.target as HTMLInputElement).value })} />
        </label>
        <label class="t-repeat-check">
          <input type="checkbox" checked={form.alarm} disabled={form.time === ''} onChange={(event) => set({ alarm: (event.target as HTMLInputElement).checked })} />
          <span>Alarm{form.time === '' ? <span class="dim-2"> · needs a reminder time</span> : null}</span>
        </label>
        <label class="t-repeat-field">
          <span>Ends</span>
          <span class="t-repeat-until">
            <input type="date" min={today} value={form.until} onInput={(event) => set({ until: (event.target as HTMLInputElement).value })} />
            {form.until === '' ? <span class="dim-2">Never</span> : (
              <button type="button" class="btn sm quiet" onClick={() => set({ until: '' })}>
                Never
              </button>
            )}
          </span>
        </label>
        {series !== undefined && occurrenceId !== undefined ? (
          <label class="t-repeat-check">
            <input type="checkbox" checked={useCard} onChange={(event) => setUseCard((event.target as HTMLInputElement).checked)} />
            <span>Use this card for the next ones</span>
          </label>
        ) : null}
        {fieldError !== undefined ? (
          <p class="t-move-error" role="alert">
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
