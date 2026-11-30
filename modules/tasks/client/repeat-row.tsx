/**
 * The «Repeat» row of a card's view (spec 2026-11-28-calendario, design D9; crit. 4.1, 4.6), drawn after
 * the list of properties — outside `FIELDS`, which is the draft's and has no place for it.
 *
 * - A card that does not repeat, open and on the board: «Never», and the sheet makes it repeat.
 * - An occurrence (in any column, Done too, crit. 3.9): its series is read (`GET /series/:id`) and said
 *   in words, «Repeats every day at 8:00» (crit. 4.6); the sheet edits the series, and can take this
 *   card as the template for the next ones.
 * - Triage, Done or Canceled and not an occurrence, or a card read-only from the history: no row, or
 *   only the words.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { Series, Task } from '../types.ts'
import type { Api } from './contract.ts'
import { repeatsLine } from './repeat-model.ts'
import { RepeatSheet, type RepeatSave } from './repeat-sheet.tsx'
import { canMove } from './reschedule-model.ts'

type Act = (path: string, body?: unknown) => Promise<boolean>

export function RepeatRow({
  api,
  task,
  today,
  readOnly,
  act,
  error,
}: {
  readonly api: Api
  readonly task: Task
  readonly today: string
  readonly readOnly: boolean
  readonly act: Act
  readonly error: string | undefined
}) {
  const seriesId = task.occurrence?.series
  const [series, setSeries] = useState<Series | null | undefined>(undefined)
  const [open, setOpen] = useState(false)

  /** Reads its series. `keep`: on a failure keep what was shown (a re-read after a save that worked). */
  const read = useCallback(
    async (alive: () => boolean, keep: boolean): Promise<void> => {
      if (seriesId === undefined) return
      try {
        const next = await api.get<Series>(`series/${encodeURIComponent(seriesId)}`)
        if (alive()) setSeries(next)
      } catch {
        // Its series is gone or cannot be read now: the row says so, and the card is still the card.
        if (alive() && !keep) setSeries(null)
      }
    },
    [api, seriesId],
  )
  useEffect(() => {
    let alive = true
    // Another card's series must not show while this one's is read.
    setSeries(undefined)
    void read(() => alive, false)
    return () => {
      alive = false
    }
  }, [read])
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )

  // Not an occurrence, and not a card that can start repeating: nothing to say.
  if (seriesId === undefined && (readOnly || !canMove(task.status) || task.status === 'triage')) return null
  const words = seriesId === undefined ? 'Never' : series === undefined ? 'Loading…' : series === null ? 'Its series could not be read' : repeatsLine(series)
  const editable = !readOnly && (seriesId === undefined || (series !== undefined && series !== null))

  const save = async (body: RepeatSave): Promise<boolean> => {
    // A card that does not repeat starts a series; an occurrence edits its own, never a second one.
    if (seriesId !== undefined && (series === undefined || series === null)) return false
    const done = series ? await act(`series/${encodeURIComponent(series.id)}`, body) : await act(`tasks/${encodeURIComponent(task.id)}/repeat`, body)
    if (done) await read(() => mounted.current, true)
    return done
  }
  const stop = async (): Promise<boolean> => {
    if (series === undefined || series === null) return false
    const done = await act(`series/${encodeURIComponent(series.id)}/stop`, {})
    if (done) await read(() => mounted.current, true)
    return done
  }

  return (
    <>
      {/* A row, not a <label>: the button's name is its own words, not «Repeat» glued to them. */}
      <div class="t-prop">
        <span class="t-prop-k">Repeat</span>
        <span class="t-prop-v">
        {editable ? (
          <button type="button" class="btn sm quiet t-repeat-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            {words}
          </button>
        ) : (
          <span class="dim-2">{words}</span>
        )}
        </span>
      </div>
      {open ? (
        <RepeatSheet
          series={series ?? undefined}
          {...(seriesId === undefined ? {} : { occurrenceId: task.id })}
          today={today}
          error={error}
          onSave={save}
          {...(series ? { onStop: stop } : {})}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}
