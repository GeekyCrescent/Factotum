/**
 * The countdown of focus mode (design D7; crit. 3.4), PURE so `node --test` reaches it.
 *
 * A state is how much has run before the last pause (`ranMs`) and when the current run began
 * (`since`, `null` while paused). What is left is worked out from the time it is asked at, so a tick
 * that comes late or a tab put to sleep never drifts the clock. Nothing is stored: the screen holds
 * the state, and a reload starts again from 25 minutes.
 */

export const FOCUS_MS = 25 * 60_000

const SECOND_MS = 1000
const MINUTE_S = 60

export interface FocusState {
  readonly durationMs: number
  /** What had run before the current run, in ms. */
  readonly ranMs: number
  /** When the current run began; `null` while paused. */
  readonly since: number | null
}

export function startFocus(now: number, durationMs: number = FOCUS_MS): FocusState {
  return { durationMs, ranMs: 0, since: now }
}

export function isRunning(state: FocusState): boolean {
  return state.since !== null
}

/** What has run up to `now`. A clock that went back adds nothing. */
function ranAt(state: FocusState, now: number): number {
  return state.since === null ? state.ranMs : state.ranMs + Math.max(0, now - state.since)
}

/** What is left at `now`: from `durationMs` down to 0, never below. */
export function remainingMs(state: FocusState, now: number): number {
  return Math.max(0, state.durationMs - ranAt(state, now))
}

/** Stops the countdown at `now`. A paused focus is returned as it is. */
export function pause(state: FocusState, now: number): FocusState {
  if (state.since === null) return state
  return { ...state, ranMs: Math.min(state.durationMs, ranAt(state, now)), since: null }
}

/** Starts the countdown again at `now`. A running or ended focus is returned as it is. */
export function resume(state: FocusState, now: number): FocusState {
  if (state.since !== null || remainingMs(state, now) === 0) return state
  return { ...state, since: now }
}

/** What the one button of the timer does at `now` (crit. 3.4). */
export type FocusAction = 'pause' | 'resume' | 'restart'

export function actionOf(state: FocusState, now: number): FocusAction {
  if (remainingMs(state, now) === 0) return 'restart'
  return isRunning(state) ? 'pause' : 'resume'
}

/** The button pressed at `now`: Pause, Resume, or — time up — a new countdown of the same length. */
export function press(state: FocusState, now: number): FocusState {
  const action = actionOf(state, now)
  if (action === 'restart') return startFocus(now, state.durationMs)
  return action === 'pause' ? pause(state, now) : resume(state, now)
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** `mm:ss`, a part second rounded up: 00:00 shows only at the end. */
export function clockOf(ms: number): string {
  const seconds = Math.ceil(Math.max(0, ms) / SECOND_MS)
  return `${pad(Math.floor(seconds / MINUTE_S))}:${pad(seconds % MINUTE_S)}`
}
