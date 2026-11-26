/**
 * «What's next?» as state (design D7): what the last read of `GET next` said, `ask()` (`POST next`),
 * and the poll every `POLL_MS` while a run is going, only while the page is visible.
 *
 * `<Board>` MOUNTS IT, not the sheet, and hands it to the sheet by props: so a poll the sheet started
 * goes on after the sheet is closed, and the board learns when the run ends (crit. 3.2).
 *
 * MOUNTING IT READS NOTHING. The first `GET next` is `begin()`, which the sheet calls when it opens:
 * opening the board adds no request (crit. 3.3).
 *
 * `onAnswer` runs once each time the answer read is a new one since the last read (`isNewAnswer`):
 * `<Board>` reads the board again there. A card in flight stays hidden through that read (design D1).
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { NextStatus } from '../types.ts'
import type { Api } from './contract.ts'
import { messageOf, statusOf } from './model.ts'
import { isNewAnswer, shouldAsk } from './next-model.ts'
import { POLL_MS } from './use-triage.ts'

export interface NextState {
  readonly status: NextStatus | undefined
  readonly error: string | undefined
  /** Between a tap (or the opening) and the answer that says it is running: no blank, no double POST. */
  readonly pending: boolean
  readonly ask: () => Promise<void>
  /** Read where it stands, and ask when there is nothing of today to show. Also what «Try again» runs. */
  readonly begin: (alive: () => boolean, timeZone: string, today: string) => Promise<void>
}

export function useNext(api: Api, onAnswer: () => void): NextState {
  const [status, setStatus] = useState<NextStatus | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)
  const reads = useRef({ started: 0, applied: 0 })
  /** The `at` of the last answer read: `undefined` before the first read. */
  const seen = useRef<string | null | undefined>(undefined)
  const answered = useRef(onAnswer)
  answered.current = onAnswer
  // An answer that lands after `<Board>` went sets no state.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const reload = useCallback(async (): Promise<NextStatus | undefined> => {
    const mine = ++reads.current.started
    try {
      const next = await api.get<NextStatus>('next')
      if (!mounted.current || mine < reads.current.applied) return next
      reads.current.applied = mine
      const at = next.last?.at ?? null
      const fresh = isNewAnswer(seen.current, at)
      seen.current = at
      setStatus(next)
      setError(undefined)
      if (fresh) answered.current()
      return next
    } catch (cause) {
      if (mounted.current && mine >= reads.current.applied) setError(messageOf(cause))
      return undefined
    }
  }, [api])

  const ask = useCallback(async (): Promise<void> => {
    setPending(true)
    try {
      await api.post('next')
    } catch (cause) {
      // Already thinking (another tab, a double tap): wait for that run instead. Any other failure is
      // shown, and NOT read over: the read would clear the error before anyone saw it.
      if (statusOf(cause) !== 409) {
        if (mounted.current) {
          setError(messageOf(cause))
          setPending(false)
        }
        return
      }
    }
    await reload()
    if (mounted.current) setPending(false)
  }, [api, reload])

  const begin = useCallback(
    async (alive: () => boolean, timeZone: string, today: string): Promise<void> => {
      const first = await reload()
      if (first === undefined || !alive()) return
      if (shouldAsk(first, timeZone, today)) await ask()
    },
    [reload, ask],
  )

  const running = status?.running === true
  useEffect(() => {
    if (!running) return
    const tick = (): void => {
      if (document.visibilityState === 'visible') void reload()
    }
    const handle = window.setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(handle)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [running, reload])

  return { status, error, pending, ask, begin }
}
