/**
 * The board as the daemon has it, and every change sent to it (design D11).
 *
 * NO OPTIMISM: a change is posted and the board read again. A single owner on a tailnet gets the
 * answer in milliseconds (criterion 4 measured ~10 ms for 2 000 cards), and a board that only ever
 * shows the daemon's state cannot drift from it.
 *
 * ONE NARROW EXCEPTION, AND IT HAS A NAME (design D1): a card in flight is hidden from the column it
 * leaves (`use-motion-board.ts`), until the daemon confirmed the change AND its copy landed. Nothing
 * else: no invented state is ever painted. `send` is what makes that possible — it hands back the
 * `POST`'s answer, or the error's `status`, and resolves only after its own read of the board.
 *
 * IN ORDER, ONE AT A TIME: two drops in a row are posted in a queue, so they cannot land the wrong way
 * round. A body can be a FUNCTION of the board, run when its turn comes: two quick ticks of subtasks
 * then each build on the card as the one before left it, instead of both on the card as it was at the
 * first tap (review of block K).
 *
 * THE NEWEST READ WINS: every read takes a number, and an answer older than the last one applied is
 * dropped — a slow read started when the tab came back must not paint over the read after a move.
 *
 * AT THE BOARD'S MIDNIGHT it is read again (crit. 4.0): `view.today` is the daemon's, so a board left
 * open overnight would keep yesterday. Every read schedules the next one a little after the midnight
 * of `view.today` in `view.timeZone` (`day-model.ts`); the browser's clock only measures the wait.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { BoardView } from '../types.ts'
import type { Api } from './contract.ts'
import { MIN_WAIT_MS, untilNextDay } from './day-model.ts'
import { messageOf } from './model.ts'
import { errorAfterClear, resultOf, type SendResult } from './send-model.ts'

export type { SendResult } from './send-model.ts'

export type Body = unknown | ((view: BoardView | undefined) => unknown)

export interface BoardState {
  readonly view: BoardView | undefined
  readonly error: string | undefined
  /** With `only`, the notice goes only if it is still that one (a newer one stays). */
  readonly clearError: (only?: string) => void
  /** Reads the board. Resolves with whether the read went through (or a newer one did). Never rejects. */
  readonly reload: () => Promise<boolean>
  /**
   * Posts, reads the board again, and resolves with the post's answer, or with the error's `status`
   * (`0` when there was no answer). Same queue and same read as `act`. Never rejects.
   */
  readonly send: <T>(path: string, body?: Body) => Promise<SendResult<T>>
  /** `send`, reduced to whether the post went through. Never rejects. */
  readonly act: (path: string, body?: Body) => Promise<boolean>
}

export function useBoard(api: Api): BoardState {
  const [view, setView] = useState<BoardView | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const latest = useRef<BoardView | undefined>(undefined)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const reads = useRef({ started: 0, applied: 0 })

  const reload = useCallback(async (): Promise<boolean> => {
    const mine = ++reads.current.started
    try {
      const next = await api.get<BoardView>('board')
      // A newer read was applied already: the board is at least as new as this one.
      if (mine < reads.current.applied) return true
      reads.current.applied = mine
      latest.current = next
      setView(next)
      return true
    } catch (cause) {
      if (mine >= reads.current.applied) setError(messageOf(cause))
      return false
    }
  }, [api])

  useEffect(() => {
    void reload()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  // Each read brings a new view, so a read before the daemon's midnight simply schedules the next.
  useEffect(() => {
    if (view === undefined) return
    const wait = untilNextDay(view.today, view.timeZone, Date.now())
    if (wait === undefined) return
    let live = true
    let timer = setTimeout(function read() {
      // A failed read leaves the view as it was, so nothing would schedule the next: retry in a minute.
      void reload().then((ok) => {
        if (!ok && live) timer = setTimeout(read, MIN_WAIT_MS)
      })
    }, wait)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [view, reload])

  const send = useCallback(
    <T>(path: string, body?: Body): Promise<SendResult<T>> => {
      const run = async (): Promise<SendResult<T>> => {
        let posted: { readonly ok: true; readonly value: T } | ReturnType<typeof resultOf>
        try {
          posted = { ok: true, value: await api.post<T>(path, typeof body === 'function' ? body(latest.current) : body) }
          setError(undefined)
        } catch (cause) {
          posted = resultOf(cause)
          setError(posted.message)
        }
        const read = await reload()
        return posted.ok ? { ...posted, read } : posted
      }
      const next = queue.current.then(run, run)
      queue.current = next
      return next
    },
    [api, reload],
  )

  const act = useCallback((path: string, body?: Body): Promise<boolean> => send(path, body).then((r) => r.ok), [send])

  const clearError = useCallback((only?: string) => setError((now) => errorAfterClear(now, only)), [])
  return { view, error, clearError, reload, send, act }
}

/** `true` from 900 px: six columns. Below, one column at a time with tabs (criterion 7). */
export function useWide(): boolean {
  const query = '(min-width: 900px)'
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const onChange = () => setWide(list.matches)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [])
  return wide
}
