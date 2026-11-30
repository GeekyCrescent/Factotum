/**
 * The month as the daemon has it (spec 2026-11-28-calendario, design D7): ONE `GET /calendar` per month
 * shown (crit. 1.8), read on mount, when the month changes, when the tab comes back and after each change
 * sent from it (`move`, `add`) — without optimism, as `use-board.ts`, except the drag's one card (`held`).
 *
 * WITHOUT A MONTH (`/m/tasks/month`) it asks with no `month` and takes `view.month`: the client does
 * not know the board's day before it reads (crit. 1.1).
 *
 * ONLY THE LAST READ STARTED IS APPLIED, its answer or its error: a slow read of October cannot paint
 * over November after a quick ‹ ›, nor clear the error of a newer read that failed.
 *
 * A FAILED READ KEEPS THE GRID (design D7, «Errores»): the notice says so, with «Try again», and the
 * view already on screen stays — also the previous month's, which `month.tsx` shows dimmed and busy
 * until the month asked for arrives. The hook is NOT remounted per month: focus stays on ‹ ›.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { CalendarView } from '../types.ts'
import type { Api } from './contract.ts'
import type { Held } from './month-drag-model.ts'
import { messageOf } from './model.ts'


export interface MonthState {
  readonly view: CalendarView | undefined
  readonly error: string | undefined
  readonly clearError: () => void
  /** Reads the month again. Never rejects. */
  readonly reload: () => Promise<void>
  /**
   * `POST /tasks/:id/reschedule`, then the month again. With `hold`, the card is shown on `due` while the
   * post is on its way, and back on its day with the notice if it fails (crit. 2.9). Never rejects.
   */
  readonly move: (id: string, due: string, hold?: boolean) => Promise<boolean>
  /** `POST /capture { text, due }`: a card in Triage on that day (crit. 2.1), then the month again. */
  readonly add: (text: string, due: string) => Promise<boolean>
  readonly held: Held | undefined
}

export function pathOf(month: string | undefined): string {
  return month === undefined ? 'calendar' : `calendar?month=${encodeURIComponent(month)}`
}

export function useMonth(api: Api, month: string | undefined): MonthState {
  const [view, setView] = useState<CalendarView | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const started = useRef(0)

  const reload = useCallback(async (): Promise<void> => {
    const mine = ++started.current
    try {
      const next = await api.get<CalendarView>(pathOf(month))
      if (mine !== started.current) return
      setView(next)
      setError(undefined)
    } catch (cause) {
      if (mine === started.current) setError(messageOf(cause))
    }
  }, [api, month])

  useEffect(() => {
    void reload()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  const [held, setHeld] = useState<Held | undefined>(undefined)

  /** Posts, says a failure in the notice, reads the month again. The answer: whether the post went through. */
  const send = useCallback(
    async (path: string, body: unknown): Promise<boolean> => {
      try {
        await api.post(path, body)
        setError(undefined)
        await reload()
        return true
      } catch (cause) {
        setError(messageOf(cause))
        return false
      }
    },
    [api, reload],
  )

  const move = useCallback(
    async (id: string, due: string, hold = false): Promise<boolean> => {
      if (hold) setHeld({ id, date: due })
      const done = await send(`tasks/${encodeURIComponent(id)}/reschedule`, { due })
      // After the read on success, so the card does not flicker back for a frame; at once on a failure.
      setHeld(undefined)
      return done
    },
    [send],
  )

  const add = useCallback((text: string, due: string) => send('capture', { text, due }), [send])

  const clearError = useCallback(() => setError(undefined), [])
  return { view, error, clearError, reload, move, add, held }
}
