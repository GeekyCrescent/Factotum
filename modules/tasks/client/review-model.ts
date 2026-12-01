/**
 * The Monday review on the client (crit. 5.1, 5.4 to 5.6, design D8), PURE so `node --test` reaches it.
 *
 * The stack is the carried cards; each decision is local until the close sends them all in ONE
 * `cycles/close`. The state is immutable: every function returns a new one, or the same one when
 * nothing changes. A step is one decision, or one «All to …» batch, so `z` takes back a batch whole.
 *
 * Also here, because they are rules and not wiring: which way of the swipe is which decision, which
 * keys the stack takes, and what the close does with the daemon's answer (`stack.tsx` is the thin side).
 */

import type { Direction } from '../../shared/swipe/swipe-model.ts'
import type { BoardView, CycleId, Task } from '../types.ts'
import { closeMoves, columnsOf, type Decision } from './model.ts'
import type { SendResult } from './send-model.ts'
import { closeUnfinished } from './snooze-model.ts'

export type { Decision }

type Step = readonly (readonly [string, Decision])[]

export interface Review {
  /** The stack as it came: the carried cards, top first. */
  readonly ids: readonly string[]
  /** The decisions, oldest first. */
  readonly steps: readonly Step[]
}

/**
 * The stack (crit. 5.4): unfinished cards of the open cycle, not snoozed (crit. 4.7), In progress → Todo →
 * Blocked, each in its board order. Not an occurrence of a repeating card: the close sends it on to the
 * new cycle by itself (calendario decision 5, crit. 4.5), and the summary's «carried» does not count it.
 */
export function carriedOf(view: BoardView, today: string): readonly Task[] {
  const columns = columnsOf(closeUnfinished(view.tasks.filter((task) => task.occurrence === undefined), view.openCycle, today))
  return [...columns.in_progress, ...columns.todo, ...columns.blocked]
}

export function reviewOf(ids: readonly string[]): Review {
  return { ids, steps: [] }
}

function decidedOf(state: Review): ReadonlyMap<string, Decision> {
  return new Map(state.steps.flat())
}

/** The cards still to decide, top first. */
export function remaining(state: Review): readonly string[] {
  const decided = decidedOf(state)
  return state.ids.filter((id) => !decided.has(id))
}

function withStep(state: Review, step: Step): Review {
  return step.length === 0 ? state : { ...state, steps: [...state.steps, step] }
}

/** Decides one card; one already decided, or not on the stack, changes nothing. */
export function decide(state: Review, id: string, d: Decision): Review {
  return withStep(state, remaining(state).includes(id) ? [[id, d]] : [])
}

/** «All to …» (crit. 5.5): every card that remains, in one step. */
export function decideAll(state: Review, d: Decision): Review {
  return withStep(state, remaining(state).map((id) => [id, d] as const))
}

/** `z` (crit. 5.4): takes back the last step. */
export function undo(state: Review): Review {
  return state.steps.length === 0 ? state : { ...state, steps: state.steps.slice(0, -1) }
}

/** What `cycles/close` is told (crit. 5.6). */
export function movesOf(state: Review): Readonly<Record<string, Decision>> {
  return closeMoves(decidedOf(state))
}

/** The stack after a read again: the cards still carried, in the order the review opened with, as they are now. */
export function stillCarried(frozen: readonly Task[], live: readonly Task[]): readonly Task[] {
  const now = new Map(live.map((task) => [task.id, task] as const))
  return frozen.flatMap((task) => now.get(task.id) ?? [])
}

/** The state with only the cards of `ids`: a card gone takes its decision with it; a step left empty goes. */
export function liveOf(state: Review, ids: readonly string[]): Review {
  const keep = new Set(ids)
  if (state.ids.every((id) => keep.has(id))) return state
  const steps = state.steps.map((step) => step.filter(([id]) => keep.has(id))).filter((step) => step.length > 0)
  return { ids: state.ids.filter((id) => keep.has(id)), steps }
}

const WENT: Readonly<Record<Decision, (to: string) => string>> = { next: (to) => `to ${to}`, backlog: () => 'to Backlog', cancel: () => 'canceled' }
const ALL_DECIDED = 'Every card is decided'

function nextLine(next: string | undefined): string {
  return next === undefined ? ALL_DECIDED : `Next: ${next}`
}

/** What the stack's status says after one card is decided (crit. 5.4): where it went, and the next. */
export function decidedLine(title: string, d: Decision, to: string, next: string | undefined): string {
  return `${title} ${WENT[d](to)}. ${nextLine(next)}`
}

/** What it says after «All to …» (crit. 5.5). */
export function allLine(count: number, d: Decision, to: string): string {
  return `${count} ${count === 1 ? 'card' : 'cards'} ${WENT[d](to)}. ${ALL_DECIDED}`
}

/** Where the focus goes after a step (crit. 5.4): «Close» when none is left, the button of the same way, or the stack's title. */
export function focusAfter(left: number, via: Decision | 'other'): Decision | 'close' | 'heading' {
  if (left === 0) return 'close'
  return via === 'other' ? 'heading' : via
}

export interface RouteInput {
  /** `undefined` until the board is read. */
  readonly needsClose: boolean | undefined
  readonly onBoard: boolean
  readonly reviewing: boolean
  readonly deferred: boolean
  readonly hasPending: boolean
}

/**
 * Where the board goes (crit. 5.1, `use-review-route.ts`): to the review with a close pending, on the
 * board itself, not deferred and with nothing in flight; back to the board once nothing is to close.
 */
export function routeOf({ needsClose, onBoard, reviewing, deferred, hasPending }: RouteInput): 'review' | 'board' | undefined {
  if (needsClose === undefined) return undefined
  if (needsClose && onBoard && !deferred && !hasPending) return 'review'
  return !needsClose && reviewing ? 'board' : undefined
}

/** «Later» stored for this cycle (crit. 5.1): `stored` is what `sessionStorage` held. */
export function isDeferred(stored: string | null, openCycle: CycleId): boolean {
  return stored === openCycle
}

/** The way a card leaves the stack (crit. 5.4): right on to the new cycle, up to Backlog, left to Cancel. */
export const DIRECTION_OF: Readonly<Record<Decision, Direction>> = { next: 'right', backlog: 'up', cancel: 'left' }

const DECISION_OF: Readonly<Record<Direction, Decision>> = { right: 'next', up: 'backlog', left: 'cancel' }

export function decisionOf(direction: Direction): Decision {
  return DECISION_OF[direction]
}

export type StackCommand = { readonly kind: 'decide'; readonly decision: Decision } | { readonly kind: 'undo' }

export interface StackMods {
  readonly meta: boolean
  readonly ctrl: boolean
  readonly alt: boolean
  readonly shift: boolean
}

export interface StackKeyTarget {
  /** The focused element's `tagName`, upper case as the DOM gives it. */
  readonly tag: string
  readonly editable: boolean
  /** A sheet, a dialog, the drawer or a menu is open over the review. */
  readonly inDialog: boolean
  /** The focus is in a widget whose arrows are its own: a menu, a slider, a tab list, a radio group. */
  readonly inWidget: boolean
}

const FIELDS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const ARROWS: Readonly<Record<string, Decision>> = { ArrowRight: 'next', ArrowUp: 'backlog', ArrowLeft: 'cancel' }

/** `→ ↑ ←` decide the top card and `z` takes back the last step (crit. 5.4) — with no modifier, never in a field or under a dialog. */
export function stackCommandOf(key: string, mods: StackMods, target: StackKeyTarget): StackCommand | undefined {
  if (mods.meta || mods.ctrl || mods.alt || mods.shift) return undefined
  if (target.editable || target.inDialog || target.inWidget || FIELDS.has(target.tag)) return undefined
  const decision = ARROWS[key]
  if (decision !== undefined) return { kind: 'decide', decision }
  return key.toLowerCase() === 'z' ? { kind: 'undo' } : undefined
}

/** A `409` from `cycles/close`: the cycle was closed already, on another device (requirements §0.1). */
export const CLOSED_ELSEWHERE = 409

/**
 * What the close does with its answer (crit. 5.6): `closed` and `elsewhere` both leave the review once
 * the board, read again, has nothing to close — `elsewhere` saying nothing; `retry` keeps the stack and
 * its decisions, with the board's notice. Only the `status` tells a 409 apart, never the message.
 */
export function closeOutcomeOf(result: SendResult<unknown>): 'closed' | 'elsewhere' | 'retry' {
  if (result.ok) return 'closed'
  return result.status === CLOSED_ELSEWHERE ? 'elsewhere' : 'retry'
}
