/**
 * What each session WROTE in its current turn, with the gate's permission (spec
 * 2026-11-27-cableado-de-contexto, D5). The Stop check reads it at the end of the turn.
 *
 * In memory: a restart of the daemon loses it, and that is fine, because a restart also ends the turn.
 * Immutable from outside: every change replaces the entry with a new one, and a snapshot is a copy.
 * Only writes go in — the caller filters with `isWritingTool` — never reads (crit. 11).
 */

import type { HubMatch } from './hubs.ts'

/** Past this many paths a turn's list stops growing: a turn that writes 10 000 files stays bounded. */
export const MAX_TURN_WRITES = 200

export interface TurnSnapshot {
  readonly writes: readonly string[]
  readonly hub: HubMatch | undefined
  readonly blocked: boolean
}

export interface TurnWrites {
  /** A new turn of the session: an empty list, not blocked, and this turn's hub. */
  readonly begin: (sessionId: string, hub: HubMatch | undefined) => void
  /** A write the gate let through. An absolute, resolved path. Ignored for a session not begun. */
  readonly note: (sessionId: string, target: string) => void
  readonly snapshot: (sessionId: string) => TurnSnapshot | undefined
  readonly markBlocked: (sessionId: string) => void
  readonly forget: (sessionId: string) => void
}

export function createTurnWrites(): TurnWrites {
  const turns = new Map<string, TurnSnapshot>()

  const update = (sessionId: string, change: (current: TurnSnapshot) => TurnSnapshot): void => {
    const current = turns.get(sessionId)
    if (current !== undefined) turns.set(sessionId, change(current))
  }

  return {
    begin: (sessionId, hub) => void turns.set(sessionId, { writes: [], hub, blocked: false }),
    note: (sessionId, target) =>
      update(sessionId, (current) =>
        current.writes.length >= MAX_TURN_WRITES || current.writes.includes(target)
          ? current
          : { ...current, writes: [...current.writes, target] },
      ),
    snapshot: (sessionId) => {
      const current = turns.get(sessionId)
      return current === undefined ? undefined : { ...current, writes: [...current.writes] }
    },
    markBlocked: (sessionId) => update(sessionId, (current) => ({ ...current, blocked: true })),
    forget: (sessionId) => void turns.delete(sessionId),
  }
}
