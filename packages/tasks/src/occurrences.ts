/**
 * The occurrences' tick (spec 2026-11-28-calendario, design D4; crit. 3.4): the daily generation, run
 * every minute on the kernel's timers, and once on start without waiting.
 *
 * ITS OWN INTERVAL, not inside the reminders' pass: that pass is about SENDING — it skips while the one
 * before still sends, and a slow push would eat the minute an occurrence is due — and it must find
 * today's occurrence already there to send its reminder. `tasks.ts` starts this one first.
 *
 * IT ASKS NOTHING OF `notify`: an occurrence appears with no device subscribed (crit. 3.4).
 *
 * A PASS WITH NOTHING TO MAKE WRITES NOTHING: `generate` answers `undefined`, which becomes the store's
 * `conflict`, which is not logged — as the reminders' «nothing due». The log carries ids and counts,
 * never a title, notes or subtasks (crit. 5.3).
 */

import type { Logger, Timers } from '@factotum/core'
import { generate, type Generated } from './board/series-ops.ts'
import type { BoardStore } from './board/store.ts'
import { uuidv7 } from '@factotum/sessions'

export const OCCURRENCE_TICK_MS = 60_000

export interface OccurrencesDeps {
  readonly store: BoardStore
  readonly now: () => Date
  /** The board's zone, from the config: the day the generation counts in. */
  readonly timeZone: string
  readonly timers: Timers
  readonly log: Logger
  /** Ids for the new cards; uuidv7 by the clock without it. */
  readonly newId?: () => string
}

export interface Occurrences {
  readonly start: () => void
  /** One pass. Never rejects. */
  readonly tick: () => Promise<void>
  readonly stop: () => Promise<void>
}

export function createOccurrences(deps: OccurrencesDeps): Occurrences {
  let interval: Disposable | undefined
  let running: Promise<void> | undefined
  let stopped = false

  const pass = async (): Promise<void> => {
    let done: Generated | undefined
    const written = await deps.store.change((board) => {
      const now = deps.now()
      const newId = deps.newId ?? (() => uuidv7(now.getTime()))
      done = generate(board, { now, timeZone: deps.timeZone, newId })
      return done === undefined ? { ok: false, error: { code: 'conflict', reason: 'nothing to generate' } } : { ok: true, value: { board: done.board } }
    })
    if (!written.ok) {
      if (written.error.code !== 'conflict') deps.log.warn(`occurrences could not be written (${written.error.code}); the next tick tries again`)
      return
    }
    if (done === undefined) return
    const { created, lost } = done
    // Only `through` moved (a pattern day with its card already there): nothing to say.
    if (created.length + lost.length === 0) return
    deps.log.info(`occurrences: created ${created.length}, lost ${lost.length}${created.length > 0 ? ` (new ${created.join(', ')})` : ''}${lost.length > 0 ? ` (lost ${lost.join(', ')})` : ''}`)
  }

  /** One pass at a time; a tick during one waits for it rather than starting another. */
  const tick = async (): Promise<void> => {
    if (stopped) return
    if (running !== undefined) {
      await running
      return
    }
    running = pass()
      // The error's own message: a code fault, never a card's content (crit. 5.3).
      .catch((cause: unknown) => deps.log.error(`an occurrences tick failed unexpectedly (${cause instanceof Error ? cause.message : 'unknown'})`))
      .finally(() => {
        running = undefined
      })
    await running
  }

  return {
    start: () => {
      interval = deps.timers.setInterval(() => void tick(), OCCURRENCE_TICK_MS)
      // Not awaited: `start` has ten seconds, as the reminders' first pass.
      void tick()
    },
    tick,
    stop: async () => {
      stopped = true
      interval?.[Symbol.dispose]()
      interval = undefined
      await running
    },
  }
}
