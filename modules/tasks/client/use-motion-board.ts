/**
 * Animate, then confirm (design D1): the thin hook over the rules of `flight-model.ts`.
 *
 * THE ORDER OF THINGS in `fly`: (1) measure the card and put a fixed copy on `body` — the thing that
 * flies; (2) hide the original, so `use-flip` closes its gap; (3) start the animation and `send` side by
 * side. Neither waits for the other: through the relay the `POST` can be slow, and the card must not
 * hang in the air for it.
 *
 * A FLIGHT IS LET GO when the daemon confirmed AND the copy landed, in either order (crit. 1.6c). The
 * copy goes when it lands or the send fails — never when `send` resolves, so it never vanishes mid-arc.
 * An animation that throws counts as landed: the copy goes and the send goes on (crit. 1.5). A failed
 * send lets go at once, and its message is already in `board.error` (`send` put it there). After
 * `FLIGHT_GUARD_MS`, whatever happened, the flight is let go. `fly` never throws.
 *
 * `after(effect)`: a Complete for the first frame the card is back in a column (crit. 1.4). Every frame
 * of `<Board>` with one pending runs `stepOf` and counts, whatever the body paints; an effect still
 * pending when `<Board>` goes is sent with no animation, so a Complete is never lost.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { cardIn, toDone } from './fly-targets.ts'
import {
  confirm,
  expire,
  fail,
  hasPendingEffects,
  hide,
  inFlightFrom,
  isHidden as hiddenIn,
  land,
  settled,
  stepOf,
  type Flight,
  type PendingEffect,
  type Source,
} from './flight-model.ts'
import type { Column } from './model.ts'
import { FLIGHT_GUARD_MS, flyerOf } from './motion.ts'
import { useWide, type BoardState, type Body, type SendResult } from './use-board.ts'

export interface MotionOptions {
  /** Only on the board's phone layout: so `after()` can switch to the card's tab. */
  readonly phone?: { readonly tab: Column; readonly setTab: (column: Column) => void }
  /** What confirms a source with a list of its own, after the send: for Triage, read `GET /triage` again. */
  readonly confirm?: (source: Source) => Promise<void>
}

export type Animate = (copy: HTMLElement) => Promise<void>

export interface MotionBoard {
  readonly isHidden: (id: string, source: Source) => boolean
  /** A card from `source` is in flight (the desk keeps the Triage column until it lets go). */
  readonly inFlight: (source: Source) => boolean
  /** Animates `el` and sends `path` AT ONCE. Lets go when the daemon confirmed AND the copy landed. */
  readonly fly: <T = unknown>(id: string, source: Source, el: HTMLElement, animate: Animate, path: string, body?: Body) => Promise<SendResult<T>>
  /** A Complete for the first frame the board is in view again («Complete» from the view or the focus). */
  readonly after: (effect: PendingEffect) => void
  /** A Complete is still to go out: the redirect to the review waits for it (crit. 5.1). */
  readonly hasPending: boolean
}

/** One flight's copy and guard; `token` tells it from a later flight of the same card. */
interface Trip {
  readonly token: number
  readonly copy: HTMLElement
  readonly guard: ReturnType<typeof setTimeout>
}

interface Waiting {
  readonly effect: PendingEffect
  readonly frames: number
}

/** `expire` keeps a flight of exactly `FLIGHT_GUARD_MS`: the guard fires one ms past it. */
const GUARD_PAST_MS = 1
const COMPLETE = { status: 'done' } as const
const movePath = (id: string): string => `tasks/${encodeURIComponent(id)}/move`

export function useMotionBoard(board: BoardState, options: MotionOptions = {}): MotionBoard {
  const wide = useWide()
  const [flights, setFlights] = useState<readonly Flight[]>([])
  const [pending, setPending] = useState<readonly PendingEffect[]>([])
  const current = useRef<readonly Flight[]>([])
  const trips = useRef(new Map<string, Trip>())
  const tokens = useRef(0)
  const alive = useRef(true)
  const latest = useRef({ board, options, wide })
  latest.current = { board, options, wide }

  /** Drops a card's copy and guard: its flight is over, or a new one replaces it. */
  const end = useCallback((id: string): void => {
    const trip = trips.current.get(id)
    if (trip === undefined) return
    clearTimeout(trip.guard)
    trip.copy.remove()
    trips.current.delete(id)
  }, [])

  /** One change to this flight's state, ignored if a later flight of the card took its place. */
  const step = useCallback(
    (id: string, token: number, change: (flights: readonly Flight[]) => readonly Flight[]): void => {
      if (trips.current.get(id)?.token !== token) return
      current.current = settled(change(current.current))
      if (alive.current) setFlights(current.current)
      if (!current.current.some((f) => f.id === id)) end(id)
    },
    [end],
  )

  const fly = useCallback(
    async <T = unknown>(id: string, source: Source, el: HTMLElement, animate: Animate, path: string, body?: Body): Promise<SendResult<T>> => {
      const { send } = latest.current.board
      let copy: HTMLElement
      try {
        copy = flyerOf(el)
      } catch {
        // Nothing could be measured or copied: the change still goes, with no animation.
        return send<T>(path, body)
      }
      end(id)
      const token = ++tokens.current
      const guard = setTimeout(() => step(id, token, (f) => expire(f, Date.now())), FLIGHT_GUARD_MS + GUARD_PAST_MS)
      trips.current.set(id, { token, copy, guard })
      step(id, token, (f) => hide(f, { id, source, since: Date.now(), confirmed: false, landed: false }))

      void (async () => {
        try {
          await animate(copy)
        } catch {
          // An animation that could not start or was cut lands now (crit. 1.5): the send goes on.
        }
        copy.remove()
        step(id, token, (f) => land(f, id))
      })()

      const result = await send<T>(path, body)
      if (!result.ok) {
        step(id, token, (f) => fail(f, id))
        return result
      }
      try {
        await latest.current.options.confirm?.(source)
      } catch {
        // The source's own read shows its error; the send went through, so the flight is confirmed.
      }
      step(id, token, (f) => confirm(f, id))
      return result
    },
    [end, step],
  )

  const waiting = useRef<readonly Waiting[]>([])
  const frame = useRef<number | undefined>(undefined)
  const setWaiting = useCallback((next: readonly Waiting[]): void => {
    waiting.current = next
    if (alive.current) setPending(next.map((w) => w.effect))
  }, [])
  const sendPlain = useCallback((effect: PendingEffect): void => {
    void latest.current.board.send(movePath(effect.id), COMPLETE)
  }, [])

  const tick = useCallback((): void => {
    frame.current = undefined
    const { phone } = latest.current.options
    const next: Waiting[] = []
    for (const w of waiting.current) {
      const card = cardIn(w.effect.id)
      const s = stepOf(w.effect, card !== null, phone?.tab, w.frames)
      if (s.kind === 'animate' && card !== null) {
        void fly(w.effect.id, w.effect.status, card, toDone(latest.current.wide), movePath(w.effect.id), COMPLETE)
      } else if (s.kind === 'send-plain') {
        sendPlain(w.effect)
      } else {
        if (s.kind === 'switch-tab') phone?.setTab(s.to)
        next.push({ ...w, frames: w.frames + 1 })
      }
    }
    setWaiting(next)
    if (next.length > 0) frame.current = requestAnimationFrame(tick)
  }, [fly, sendPlain, setWaiting])

  const after = useCallback(
    (effect: PendingEffect): void => {
      setWaiting([...waiting.current.filter((w) => w.effect.id !== effect.id), { effect, frames: 0 }])
      if (frame.current === undefined) frame.current = requestAnimationFrame(tick)
    },
    [setWaiting, tick],
  )

  useEffect(
    () => () => {
      alive.current = false
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
      // Leaving with a Complete still pending (Cycles, Triage): it goes, with no animation (crit. 1.4).
      for (const w of waiting.current) sendPlain(w.effect)
      waiting.current = []
      for (const id of [...trips.current.keys()]) end(id)
    },
    [end, sendPlain],
  )

  const isHidden = useCallback((id: string, source: Source): boolean => hiddenIn(flights, id, source), [flights])
  const inFlight = useCallback((source: Source): boolean => inFlightFrom(flights, source), [flights])
  return { isHidden, inFlight, fly, after, hasPending: hasPendingEffects(pending) }
}
