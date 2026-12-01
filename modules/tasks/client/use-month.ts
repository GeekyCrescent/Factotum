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
import type { CalendarView, Task } from '../types.ts'
import type { Api } from './contract.ts'
import type { Held } from './month-drag-model.ts'
import { messageOf } from './model.ts'

export interface MonthState {
  readonly view: CalendarView | undefined
  /** What went wrong last: a change sent from here, or else a read. A good read never hides a failed change. */
  readonly error: string | undefined
  readonly clearError: () => void
  /** Reads the month again. Resolves with whether the read went through (or a newer one started). Never rejects. */
  readonly reload: () => Promise<boolean>
  /**
   * `POST /tasks/:id/reschedule`, then the month again. With `hold`, the card is shown on `due` while the
   * post is on its way, and back on its day with the notice if it fails (crit. 2.9). Never rejects.
   */
  readonly move: (id: string, due: string, hold?: boolean) => Promise<boolean>
  /** `POST /capture { text, due }`: a card in Triage on that day (crit. 2.1), then the month again. */
  readonly add: (text: string, due: string) => Promise<AddResult>
  /** `POST` a change, then the month again. Never rejects. */
  readonly post: (path: string, body: unknown) => Promise<boolean>
  /** `POST /series/:id/materialize`: the card of that day, made or already there. Never rejects. */
  readonly materialize: (seriesId: string, date: string) => Promise<Task | undefined>
  /** The one card held on another day, or nothing. While there is one, no other drag starts (`month.tsx`). */
  readonly held: Held | undefined
}

export function pathOf(month: string | undefined): string {
  return month === undefined ? 'calendar' : `calendar?month=${encodeURIComponent(month)}`
}

/** What the notice says when the change went through and only the read after it did not. */
/** How an «Add to <day>» went: in and shown, in but the month not read again, or not in at all. */
export type AddResult = 'added' | 'unread' | 'failed'

export function unreadAfter(done: string): string {
  return `${done}, but the month could not be read again. Try again to see it.`
}

export function useMonth(api: Api, month: string | undefined): MonthState {
  const [view, setView] = useState<CalendarView | undefined>(undefined)
  // Two kinds of failure, kept apart: a read that succeeds clears only a read's error (review of D7).
  const [readError, setReadError] = useState<string | undefined>(undefined)
  const [sendError, setSendError] = useState<string | undefined>(undefined)
  const [held, setHeld] = useState<Held | undefined>(undefined)
  const started = useRef(0)
  /** Moves still on their way: a read that lands meanwhile does not release their hold. */
  const moving = useRef(0)

  const reload = useCallback(async (): Promise<boolean> => {
    const mine = ++started.current
    try {
      const next = await api.get<CalendarView>(pathOf(month))
      if (mine !== started.current) return true
      setView(next)
      setReadError(undefined)
      // A read with no move on its way shows every card where the daemon has it: no hold is needed.
      if (moving.current === 0) setHeld(undefined)
      return true
    } catch (cause) {
      if (mine !== started.current) return true
      setReadError(messageOf(cause))
      return false
    }
  }, [api, month])
  // A change resolves after the screen may have moved to another month: it reads the month shown THEN,
  // never the one it was sent from (review of D7: an old read would paint over the new month).
  const latest = useRef(reload)
  latest.current = reload

  useEffect(() => {
    void reload()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  /**
   * Posts, says a failure in the notice, reads the month again. `posted`: whether the post went through;
   * `read`: whether the month was read after it.
   */
  const send = useCallback(
    async <T = unknown>(path: string, body: unknown, done: string): Promise<{ readonly posted: true; readonly read: boolean; readonly value: T } | { readonly posted: false; readonly read: false }> => {
      let value: T
      try {
        value = await api.post<T>(path, body)
      } catch (cause) {
        setSendError(messageOf(cause))
        return { posted: false, read: false }
      }
      setSendError(undefined)
      const read = await latest.current()
      // A read's failure, said with what did go through: the next good read clears it.
      if (!read) setReadError(unreadAfter(done))
      return { posted: true, read, value }
    },
    [api],
  )

  const move = useCallback(
    async (id: string, due: string, hold = false): Promise<boolean> => {
      if (hold) setHeld({ id, date: due })
      moving.current += 1
      try {
        const { posted, read } = await send(`tasks/${encodeURIComponent(id)}/reschedule`, { due }, 'Moved')
        // Moved but not read again: the card stays shown where the daemon has it, until a read lands.
        if (!posted || read) setHeld((now) => (now?.id === id && now.date === due ? undefined : now))
        return posted
      } finally {
        moving.current -= 1
      }
    },
    [send],
  )

  /** Any other change from the month (a Complete, a series edited or stopped): posted, then the month again. */
  const post = useCallback(async (path: string, body: unknown): Promise<boolean> => (await send(path, body, 'Done')).posted, [send])

  /** A future day of a series made a card (crit. 3.11, 4.2): the card, or nothing with the notice set. */
  const materialize = useCallback(async (seriesId: string, date: string): Promise<Task | undefined> => {
    const made = await send<Task>(`series/${encodeURIComponent(seriesId)}/materialize`, { date }, 'Made')
    return made.posted ? made.value : undefined
  }, [send])

  const add = useCallback(async (text: string, due: string): Promise<AddResult> => {
    const { posted, read } = await send('capture', { text, due }, 'Added')
    return !posted ? 'failed' : read ? 'added' : 'unread'
  }, [send])

  // A change refused in one month is not news in the next.
  useEffect(() => setSendError(undefined), [month])

  const clearError = useCallback(() => {
    setReadError(undefined)
    setSendError(undefined)
  }, [])
  return { view, error: sendError ?? readError, clearError, reload, move, add, post, materialize, held }
}
