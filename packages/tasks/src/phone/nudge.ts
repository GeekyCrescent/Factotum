/**
 * The watcher that tells the phone to sync (spec 2026-11-28-alarmas, design D5; crit. 26).
 *
 * A WATCHER, NOT A HOOK IN EVERY WRITE: the board has ten paths that write (create, patch, move,
 * accept, remove, the close, the capture, the tick, the phone's action…). Comparing what the phone
 * must hold covers them all without touching them, folds a burst into one message, and sends nothing
 * for a note or a label. It is a pure function over ≤ 100 entries every 5 s.
 *
 * The first fingerprint is taken at start, without sending. An alarm that reaches its hour leaves the
 * list and sends one sync more: accepted.
 *
 * No retry: a failed send waits for the next change, and the pull covers it.
 */

import type { Logger, Timers } from '@factotum/core'
import type { Board } from '../types.ts'
import { alarmsAhead, fingerprint } from './alarms.ts'
import type { Fcm } from './fcm.ts'
import type { PhoneStore } from './store.ts'

export const NUDGE_INTERVAL_MS = 5_000

export interface NudgeDeps {
  readonly board: () => Board
  readonly phone: PhoneStore
  /** Absent: FCM is off (`tasks.phone.fcm`), and the watcher sends nothing. */
  readonly fcm: Fcm | undefined
  readonly now: () => Date
  readonly timers: Timers
  readonly log: Logger
}

export interface Nudge {
  readonly start: () => void
  /** One look. Never rejects. */
  readonly check: () => Promise<void>
  readonly stop: () => Promise<void>
}

export function createNudge(deps: NudgeDeps): Nudge {
  let last = ''
  let interval: Disposable | undefined
  let running: Promise<void> | undefined

  const current = (): string => fingerprint(alarmsAhead(deps.board(), deps.now()))

  const look = async (): Promise<void> => {
    const seen = current()
    if (seen === last) return
    last = seen
    const phone = deps.phone.current().phone
    if (deps.fcm === undefined || phone === null || phone.fcmToken === null || phone.fcmStale) return
    const token = phone.fcmToken
    const result = await deps.fcm.sync(token)
    if (result !== 'unregistered') return
    // Only the token that was refused: a pair in between brought a new one.
    const written = await deps.phone.change((file) =>
      file.phone?.deviceId === phone.deviceId && file.phone.fcmToken === token ? { ...file, phone: { ...file.phone, fcmStale: true } } : file,
    )
    if (!written.ok) deps.log.warn(`the phone's FCM token could not be marked stale (${written.error.code})`)
  }

  const check = async (): Promise<void> => {
    if (running !== undefined) return running
    running = look()
      .catch(() => deps.log.error('a nudge failed unexpectedly'))
      .finally(() => {
        running = undefined
      })
    return running
  }

  return {
    start: () => {
      last = current()
      interval = deps.timers.setInterval(() => void check(), NUDGE_INTERVAL_MS)
    },
    check,
    stop: async () => {
      interval?.[Symbol.dispose]()
      interval = undefined
      await running
    },
  }
}
