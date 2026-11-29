/**
 * The paired phone, as the board shows it (spec 2026-11-28-alarmas, crit. 29): `GET /phone`, read
 * once the board has been read and again whenever it is, so «last synced» follows it.
 *
 * `undefined` until it answers, and for good if it fails: an older daemon without the route, or a
 * relay. Then there is simply no chip.
 *
 * NEWEST WINS, as in `use-board.ts`: reads overlap (a burst of moves re-reads the board each time), and
 * an older answer landing late must not paint over a newer one — nor over an unpair.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { PhoneView } from '../types.ts'
import type { Api } from './contract.ts'

export interface PhoneState {
  readonly phone: PhoneView | null | undefined
  /** Unpairs. `false` if the board did not take it. */
  readonly unpair: () => Promise<boolean>
}

export function usePhone(api: Api, readAgain: unknown): PhoneState {
  const [phone, setPhone] = useState<PhoneView | null | undefined>(undefined)
  const reads = useRef({ started: 0, applied: 0 })
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )

  const reload = useCallback(async (): Promise<void> => {
    const mine = ++reads.current.started
    try {
      const answer = await api.get<{ readonly phone: PhoneView | null }>('phone')
      if (!alive.current || mine < reads.current.applied) return
      reads.current.applied = mine
      setPhone(answer.phone)
    } catch {
      // No route, or the board is restarting: what was shown stands.
    }
  }, [api])

  useEffect(() => {
    // Not before the board's first read: that one is what tells there is a board at all.
    if (readAgain !== undefined) void reload()
  }, [reload, readAgain])

  const unpair = useCallback(async (): Promise<boolean> => {
    try {
      await api.post('phone/unpair', {})
    } catch {
      return false
    }
    // Every read started before this is older than the unpair.
    reads.current.applied = ++reads.current.started
    if (alive.current) setPhone(null)
    return true
  }, [api])

  return { phone, unpair }
}
