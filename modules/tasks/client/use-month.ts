/**
 * The month as the daemon has it (spec 2026-11-28-calendario, design D7): ONE `GET /calendar` per month
 * shown (crit. 1.8), read on mount, when the month changes and when the tab comes back.
 *
 * WITHOUT A MONTH (`/m/tasks/month`) it asks with no `month` and takes `view.month`: the client does
 * not know the board's day before it reads (crit. 1.1).
 *
 * THE NEWEST READ WINS, as in `use-board.ts`: an answer older than the last one applied is dropped, so
 * a slow read of October cannot paint over November after a quick ‹ ›.
 *
 * A FAILED READ KEEPS THE GRID (design D7, «Errores»): the notice says so, with «Try again», and the
 * month already on screen stays.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { CalendarView } from '../types.ts'
import type { Api } from './contract.ts'
import { messageOf } from './model.ts'

export interface MonthState {
  readonly view: CalendarView | undefined
  readonly error: string | undefined
  readonly clearError: () => void
  /** Reads the month again. Never rejects. */
  readonly reload: () => Promise<void>
}

export function pathOf(month: string | undefined): string {
  return month === undefined ? 'calendar' : `calendar?month=${encodeURIComponent(month)}`
}

export function useMonth(api: Api, month: string | undefined): MonthState {
  const [view, setView] = useState<CalendarView | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const reads = useRef({ started: 0, applied: 0 })

  const reload = useCallback(async (): Promise<void> => {
    const mine = ++reads.current.started
    try {
      const next = await api.get<CalendarView>(pathOf(month))
      if (mine < reads.current.applied) return
      reads.current.applied = mine
      setView(next)
      setError(undefined)
    } catch (cause) {
      if (mine >= reads.current.applied) setError(messageOf(cause))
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

  const clearError = useCallback(() => setError(undefined), [])
  return { view, error, clearError, reload }
}
