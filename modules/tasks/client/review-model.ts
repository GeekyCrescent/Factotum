/**
 * The Monday review on the client (crit. 5.1, 5.4 to 5.6, design D8), PURE so `node --test` reaches it.
 *
 * The stack is the carried cards; each decision is local until the close sends them all in ONE
 * `cycles/close`. The state is immutable: every function returns a new one, or the same one when
 * nothing changes. A step is one decision, or one «All to …» batch, so `z` takes back a batch whole.
 */

import type { BoardView, CycleId, Task } from '../types.ts'
import { closeMoves, columnsOf, type Decision } from './model.ts'
import { closeUnfinished } from './snooze-model.ts'

export type { Decision }

type Step = readonly (readonly [string, Decision])[]

export interface Review {
  /** The stack as it came: the carried cards, top first. */
  readonly ids: readonly string[]
  /** The decisions, oldest first. */
  readonly steps: readonly Step[]
}

/** The stack (crit. 5.4): unfinished cards of the open cycle, not snoozed (crit. 4.7), In progress → Todo → Blocked, each in its board order. */
export function carriedOf(view: BoardView, today: string): readonly Task[] {
  const columns = columnsOf(closeUnfinished(view.tasks, view.openCycle, today))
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

/** «Later» stored for this cycle (crit. 5.1): `stored` is what `sessionStorage` held. */
export function isDeferred(stored: string | null, openCycle: CycleId): boolean {
  return stored === openCycle
}
