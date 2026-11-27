/**
 * The rules of a card in flight (design D1), with no DOM so they have a test (requirements §0.13).
 *
 * THE ONE EXCEPTION TO «NO OPTIMISM»: a card in flight is hidden from the source it leaves, and nothing
 * else is invented. A flight is let go when BOTH things happened, in either order:
 *   - CONFIRMED: `send` resolved ok (so the view is the daemon's after the change, or newer) and, for a
 *     source with a list of its own (`triage`), that list was read again;
 *   - LANDED: the copy finished its animation (or its reduced-motion fade, or could not start one).
 * Only one is not enough: confirmed alone shows two cards while the copy flies; landed alone could show
 * a read the daemon has not confirmed (crit. 1.6c). `fail` lets go at once (crit. 1.5), and the guard
 * after `FLIGHT_GUARD_MS` lets go of anything, so nothing stays hidden for ever.
 *
 * A READ IS NOT AN INPUT. No function here takes a view: a read in the middle of the flight cannot let
 * it go, nor show the card again (crit. 1.6). Every function returns a new list.
 */

import type { Column } from './model.ts'
import { FLIGHT_GUARD_MS } from './motion.ts'

/** Where the card leaves from: a column of the board, or the Triage list (not in `BoardView.tasks`). */
export type Source = Column | 'triage'

export interface Flight {
  readonly id: string
  readonly source: Source
  /** When it took off, in ms of a monotonic clock (`performance.now()`), for the guard. */
  readonly since: number
  /** The daemon confirmed: `send` resolved ok AND, if the source has a list of its own, it was re-read. */
  readonly confirmed: boolean
  /** The copy arrived: the animation ended (or was a reduced-motion fade, or could not start). */
  readonly landed: boolean
}

/** A card in flight. The same card again replaces its flight instead of stacking a second. */
export function hide(flights: readonly Flight[], flight: Flight): readonly Flight[] {
  return [...flights.filter((f) => f.id !== flight.id), flight]
}

function mark(flights: readonly Flight[], id: string, change: Partial<Pick<Flight, 'confirmed' | 'landed'>>): readonly Flight[] {
  return flights.map((f) => (f.id === id ? { ...f, ...change } : f))
}

export function confirm(flights: readonly Flight[], id: string): readonly Flight[] {
  return mark(flights, id, { confirmed: true })
}

export function land(flights: readonly Flight[], id: string): readonly Flight[] {
  return mark(flights, id, { landed: true })
}

/** `send` gave an error: let go NOW, landed or not, so the card comes back to where it was. */
export function fail(flights: readonly Flight[], id: string): readonly Flight[] {
  return flights.filter((f) => f.id !== id)
}

/** Drops the flights that are confirmed AND landed. */
export function settled(flights: readonly Flight[]): readonly Flight[] {
  return flights.filter((f) => !(f.confirmed && f.landed))
}

/** Drops the flights older than `FLIGHT_GUARD_MS`, whatever their state. */
export function expire(flights: readonly Flight[], now: number): readonly Flight[] {
  return flights.filter((f) => now - f.since <= FLIGHT_GUARD_MS)
}

/**
 * Hidden from EVERY list while it flies, not only the one it leaves (tasks §M, C7): a read that lands
 * mid-flight already puts the card in its destination (an open Done, the Todo an accepted card goes
 * to), and showing it there while the copy is still in the air is two cards (crit. 1.6c, 1.8). The
 * `source` names the list asking, and is kept so every caller says where it paints.
 */
export function isHidden(flights: readonly Flight[], id: string, _source: Source): boolean {
  return flights.some((f) => f.id === id)
}

/**
 * What the lists paint from: which cards fly, and from where. `confirm` and `land` leave it as it is,
 * so the hook can hand the lists the same `isHidden` and none of them paints again (design D1).
 */
export function flightsKey(flights: readonly Flight[]): string {
  return flights.map((f) => `${f.source}:${f.id}`).join(' ')
}

/**
 * Whether a card from `source` is in flight: the desk keeps the Triage column mounted, empty or not,
 * until its last flight lets go, so the columns do not shift under a card that is turning (crit. 1.8).
 */
export function inFlightFrom(flights: readonly Flight[], source: Source): boolean {
  return flights.some((f) => f.source === source)
}

// --- after(): an effect for the first frame the board is in view again --------------------------

/** «Complete» from the task view or the focus: the card flies to Done once the columns are back. */
export interface PendingEffect {
  readonly kind: 'complete'
  readonly id: string
  /** The column the card is in now: the tab the phone has to show for it to mount. */
  readonly status: Column
}

/** How many frames `after()` waits for the card to mount before sending with no animation. */
export const AFTER_FRAMES = 3

export type Step =
  | { readonly kind: 'switch-tab'; readonly to: Column }
  | { readonly kind: 'wait' }
  | { readonly kind: 'animate' }
  | { readonly kind: 'send-plain' }

/**
 * What `after()` does with a pending effect on one frame of `<Board>`, whatever the body paints.
 * `mounted`: the card is in `[data-columns] [data-card]`. `tab`: the phone's tab, `undefined` on the
 * desk. `frames`: the frames already waited. The cap runs always, so a Complete is ALWAYS sent (crit. 1.4).
 */
export function stepOf(effect: PendingEffect, mounted: boolean, tab: Column | undefined, frames: number): Step {
  if (mounted) return { kind: 'animate' }
  if (frames >= AFTER_FRAMES) return { kind: 'send-plain' }
  if (tab !== undefined && tab !== effect.status) return { kind: 'switch-tab', to: effect.status }
  return { kind: 'wait' }
}

/** The pending effects as a key: a frame of `after()` that only counts leaves it as it is. */
export function pendingKey(pending: readonly PendingEffect[]): string {
  return pending.map((p) => `${p.kind}:${p.status}:${p.id}`).join(' ')
}

/** Whether a Complete is still to go out: the redirect to the review waits for it (crit. 5.1). */
export function hasPendingEffects(pending: readonly PendingEffect[]): boolean {
  return pending.length > 0
}
