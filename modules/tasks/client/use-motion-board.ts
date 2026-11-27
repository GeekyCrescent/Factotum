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
 * `FLIGHT_GUARD_MS`, whatever happened, the flight is let go. `fly` never rejects: a `send` or a
 * `confirm` that throws counts as a failed send.
 *
 * CONFIRMED MEANS READ: a send that went through but whose read of the board failed (`read: false`),
 * or whose source's own read (`confirm`) failed, is NOT confirmed — the read on screen is older than
 * the change. The flight then waits for the guard, and the card shows again with the next read.
 *
 * `after(effect)`: a Complete for the first frame the card is back in a column (crit. 1.4). Every frame
 * of `<Board>` with one pending runs `stepOf` and counts, whatever the body paints; a frame is a rAF or,
 * if none comes in `FRAME_FALLBACK_MS` (a throttled tab), a timer. A hidden tab, or a `<Board>` already
 * gone, sends with no animation, so a Complete is never lost.
 *
 * `complete(task, face)`: a swipe to Done (crit. 2.1). The same flight as a Complete from the view, and
 * the Complete goes on the stack of Deshacer (`use-undo.ts`, crit. 2.5); a send that fails leaves it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { cardIn, toDone } from './fly-targets.ts'
import {
  confirm,
  expire,
  fail,
  flightsKey,
  hasPendingEffects,
  hide,
  inFlightFrom,
  isHidden as hiddenIn,
  land,
  pendingKey,
  settled,
  stepOf,
  type Flight,
  type PendingEffect,
  type Source,
} from './flight-model.ts'
import type { Status, Task } from '../types.ts'
import { columnsOf, type Column } from './model.ts'
import { FLIGHT_GUARD_MS, flyerOf } from './motion.ts'
import { resultOf } from './send-model.ts'
import { isOpen } from './status-model.ts'
import { undoOf } from './undo-model.ts'
import { useWide, type BoardState, type Body, type SendResult } from './use-board.ts'
import { useUndo, type Undoing } from './use-undo.ts'

export interface MotionOptions {
  /** Only on the board's phone layout: so `after()` can switch to the card's tab. */
  readonly phone?: { readonly tab: Column; readonly setTab: (column: Column) => void }
  /**
   * What confirms a source with a list of its own, after the send: for Triage, read `GET /triage`
   * again. Resolves with whether that read went through; `false` leaves the flight to the guard.
   */
  readonly confirm?: (source: Source) => Promise<boolean>
}

export type Animate = (copy: HTMLElement) => Promise<void>

export interface MotionBoard {
  /** The same function while the same cards fly from the same places: a `memo` list keeps it. */
  readonly isHidden: (id: string, source: Source) => boolean
  /** A card from `source` is in flight (the desk keeps the Triage column until it lets go). */
  readonly inFlight: (source: Source) => boolean
  /** Animates `el` and sends `path` AT ONCE. Lets go when the daemon confirmed AND the copy landed. */
  readonly fly: <T = unknown>(id: string, source: Source, el: HTMLElement, animate: Animate, path: string, body?: Body) => Promise<SendResult<T>>
  /** The same flight, of a copy already on `body` (the drag's, crit. 1.6b): it is removed as `fly`'s. */
  readonly flyFrom: <T = unknown>(id: string, source: Source, copy: HTMLElement, animate: Animate, path: string, body?: Body) => Promise<SendResult<T>>
  /** A Complete for the first frame the board is in view again («Complete» from the view or the focus). */
  readonly after: (effect: PendingEffect) => void
  /** A Complete is still to go out: the redirect to the review waits for it (crit. 5.1). */
  readonly hasPending: boolean
  /** A swipe to Done (crit. 2.1): `face` flies to Done, and the Complete goes on the undo stack (2.5). */
  readonly complete: (task: Task, face: HTMLElement) => void
  /** The last Completes, newest last, and the notice of the newest (crit. 2.5). */
  readonly undoing: Undoing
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

/** The next frame of `after()`: a rAF, and a timer in case the rAF never comes. */
interface Frame {
  readonly raf: number
  readonly timer: ReturnType<typeof setTimeout>
}

/** `expire` keeps a flight of exactly `FLIGHT_GUARD_MS`: the guard fires one ms past it. */
const GUARD_PAST_MS = 1
/** A frame that has not come in this long (a hidden or throttled tab) is counted anyway. */
const FRAME_FALLBACK_MS = 100
const COMPLETE = { status: 'done' } as const
const movePath = (id: string): string => `tasks/${encodeURIComponent(id)}/move`
const tabHidden = (): boolean => document.visibilityState === 'hidden'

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

  /** `send`, then the reads that confirm it. A throw anywhere is a failed send: `fly` never rejects. */
  const sendAndConfirm = useCallback(async <T,>(source: Source, path: string, body?: Body): Promise<{ result: SendResult<T>; confirmed: boolean }> => {
    try {
      const result = await latest.current.board.send<T>(path, body)
      if (!result.ok) return { result, confirmed: false }
      const own = latest.current.options.confirm
      const confirmed = result.read && (own === undefined || (await own(source)))
      return { result, confirmed }
    } catch (cause) {
      return { result: resultOf(cause), confirmed: false }
    }
  }, [])

  /** The flight of a copy already on `body`: hide, animate and send at once (the order at the top). */
  const flyFrom = useCallback(
    async <T = unknown>(id: string, source: Source, copy: HTMLElement, animate: Animate, path: string, body?: Body): Promise<SendResult<T>> => {
      end(id)
      const token = ++tokens.current
      const guard = setTimeout(() => step(id, token, (f) => expire(f, performance.now())), FLIGHT_GUARD_MS + GUARD_PAST_MS)
      trips.current.set(id, { token, copy, guard })
      step(id, token, (f) => hide(f, { id, source, since: performance.now(), confirmed: false, landed: false }))

      void (async () => {
        try {
          await animate(copy)
        } catch {
          // An animation that could not start or was cut lands now (crit. 1.5): the send goes on.
        }
        copy.remove()
        step(id, token, (f) => land(f, id))
      })()

      const { result, confirmed } = await sendAndConfirm<T>(source, path, body)
      if (!result.ok) step(id, token, (f) => fail(f, id))
      // A read that failed confirms nothing: the flight waits for the guard (see the top of the file).
      else if (confirmed) step(id, token, (f) => confirm(f, id))
      return result
    },
    [end, step, sendAndConfirm],
  )

  const fly = useCallback(
    async <T = unknown>(id: string, source: Source, el: HTMLElement, animate: Animate, path: string, body?: Body): Promise<SendResult<T>> => {
      let copy: HTMLElement
      try {
        copy = flyerOf(el)
      } catch {
        // Nothing could be measured or copied: the change still goes, with no animation.
        return (await sendAndConfirm<T>(source, path, body)).result
      }
      return flyFrom<T>(id, source, copy, animate, path, body)
    },
    [flyFrom, sendAndConfirm],
  )

  // A column's ids as the board has them now: where an undo's neighbour is looked up (`placedIn`).
  const columnOf = useCallback((status: Status): readonly string[] => {
    const view = latest.current.board.view
    return view === undefined || status === 'triage' ? [] : columnsOf(view.tasks)[status].map((t) => t.id)
  }, [])
  const undoing = useUndo(board.send, columnOf)
  const { push } = undoing
  const complete = useCallback(
    (task: Task, face: HTMLElement): void => {
      // Only an open card (`status-model.ts`): Triage, Done and Canceled have nothing to complete.
      if (!isOpen(task.status)) return
      // Its place among ALL the cards of its column, not only the ones a filter shows.
      const column = latest.current.board.view === undefined ? [task.id] : columnOf(task.status)
      const sent = fly(task.id, task.status, face, toDone(latest.current.wide), movePath(task.id), COMPLETE).then((s) => s.ok)
      push(undoOf(task, column), task.title, sent)
    },
    [fly, push, columnOf],
  )

  const waiting = useRef<readonly Waiting[]>([])
  const frame = useRef<Frame | undefined>(undefined)
  const tickRef = useRef<() => void>(() => undefined)
  /** Only a change of WHICH effects wait re-renders `<Board>`: the frame counts stay in the ref. */
  const setWaiting = useCallback((next: readonly Waiting[]): void => {
    const was = waiting.current
    waiting.current = next
    const effects = next.map((w) => w.effect)
    if (alive.current && pendingKey(effects) !== pendingKey(was.map((w) => w.effect))) setPending(effects)
  }, [])
  const sendPlain = useCallback((effect: PendingEffect): void => {
    void latest.current.board.send(movePath(effect.id), COMPLETE).catch(() => undefined)
  }, [])

  const cancelFrame = useCallback((): void => {
    const f = frame.current
    if (f === undefined) return
    cancelAnimationFrame(f.raf)
    clearTimeout(f.timer)
    frame.current = undefined
  }, [])
  /** The next frame: whichever comes first of a rAF and the fallback timer, once. */
  const schedule = useCallback((): void => {
    if (frame.current !== undefined) return
    const run = (): void => {
      cancelFrame()
      tickRef.current()
    }
    frame.current = { raf: requestAnimationFrame(run), timer: setTimeout(run, FRAME_FALLBACK_MS) }
  }, [cancelFrame])

  const tick = useCallback((): void => {
    const { phone } = latest.current.options
    const next: Waiting[] = []
    for (const w of waiting.current) {
      const card = cardIn(w.effect.id)
      const s = stepOf(w.effect, card !== null, phone?.tab, w.frames)
      if (tabHidden() || s.kind === 'send-plain') {
        // Nobody sees an animation in a hidden tab, and it might never finish: the Complete goes plain.
        sendPlain(w.effect)
      } else if (s.kind === 'animate' && card !== null) {
        void fly(w.effect.id, w.effect.status, card, toDone(latest.current.wide), movePath(w.effect.id), COMPLETE)
      } else {
        if (s.kind === 'switch-tab') phone?.setTab(s.to)
        next.push({ ...w, frames: w.frames + 1 })
      }
    }
    setWaiting(next)
    if (next.length > 0) schedule()
  }, [fly, sendPlain, setWaiting, schedule])
  tickRef.current = tick

  const after = useCallback(
    (effect: PendingEffect): void => {
      // `<Board>` is gone, or the tab is hidden: no frame will show it, so it goes with no animation.
      if (!alive.current || tabHidden()) {
        sendPlain(effect)
        return
      }
      setWaiting([...waiting.current.filter((w) => w.effect.id !== effect.id), { effect, frames: 0 }])
      schedule()
    },
    [setWaiting, schedule, sendPlain],
  )

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      cancelFrame()
      // Leaving with a Complete still pending (Cycles, Triage): it goes, with no animation (crit. 1.4).
      for (const w of waiting.current) sendPlain(w.effect)
      waiting.current = []
      for (const id of [...trips.current.keys()]) end(id)
    }
  }, [end, sendPlain, cancelFrame])

  // The flights as of the last change of what is hidden: a `confirm` or a `land` keeps the same
  // `isHidden`, so the memo'd lists do not paint again for it (design D1).
  const key = flightsKey(flights)
  const painted = useMemo(() => flights, [key])
  const isHidden = useCallback((id: string, source: Source): boolean => hiddenIn(painted, id, source), [painted])
  const inFlight = useCallback((source: Source): boolean => inFlightFrom(painted, source), [painted])
  return { isHidden, inFlight, fly, flyFrom, after, hasPending: hasPendingEffects(pending), complete, undoing }
}
