/**
 * The shape of the capability this module consumes, DECLARED HERE AND IN `types-calendar.ts` (the
 * month's shapes, spec 2026-11-28-calendario, D1), AND NOWHERE ELSE IN THIS MODULE (spec 2026-10-14-
 * tareas-kanban, D1). The same arrangement as the sessions module's `types.ts`, whose header explains
 * it; this is the fourth place that uses it (ADR-0005, ADR-0018).
 *
 * Imports nothing but `@factotum/core` (CLAUDE.md §1; criterion 43). The two declarations meet at one
 * assignment in `packages/cli/src/main.ts`, which catches a member renamed or removed, or an argument
 * that changes shape — and NOT a field added on the other side, which this module would drop in
 * silence.
 *
 * MEMBERS ARE FUNCTION-TYPED PROPERTIES, never method syntax: a method's parameter is bivariant, and
 * the assignment in `main.ts` would stop catching an argument that changes shape.
 */

import type { DriverChoice, Logger, Notifier, PeerCaller, Timers } from '@factotum/core'
import type { CalendarView, Occurrence, Series } from './types-calendar.ts'

export type { CalendarCard, CalendarItem, CalendarView, Occurrence, Repeat, RepeatInput, Series, SeriesPatch, SeriesRef, SeriesTemplate, Weekday } from './types-calendar.ts'

export type Status = 'triage' | 'backlog' | 'todo' | 'in_progress' | 'blocked' | 'done' | 'canceled'
export type Priority = 0 | 1 | 2 | 3 | 4
export type Estimate = 1 | 2 | 3 | 5 | 8
export type CycleId = string

/** `YYYY-Www`, the week always with two digits. A COPY of the package's rule, for `?cycle=`. */
export const CYCLE_ID_PATTERN = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/

export interface ProjectRef {
  /** `null` is the BOARD's host (design D9). */
  readonly host: string | null
  readonly siteId: string
}

export interface Subtask {
  readonly id: string
  readonly text: string
  readonly done: boolean
}

export type TaskSource =
  | { readonly kind: 'owner' }
  | { readonly kind: 'capture'; readonly raw: string; readonly parse: 'pending' | 'ok' | 'failed' | 'skipped' }
  | { readonly kind: 'agent'; readonly host: string | null; readonly sessionId: string; readonly siteId: string }

export interface SessionLink {
  readonly host: string | null
  readonly sessionId: string
  readonly at: string
}

export interface Task {
  readonly id: string
  readonly title: string
  readonly notes: string
  readonly status: Status
  readonly order: string
  readonly cycle: CycleId | null
  readonly area: string | null
  readonly project: ProjectRef | null
  readonly priority: Priority
  readonly labels: readonly string[]
  readonly estimate: Estimate | null
  readonly due: string | null
  readonly remindAt: string | null
  readonly remindedAt: string | null
  readonly reminderMissed: boolean
  readonly subtasks: readonly Subtask[]
  readonly source: TaskSource
  readonly sessions: readonly SessionLink[]
  readonly createdAt: string
  readonly updatedAt: string
  readonly completedAt: string | null
  /** `YYYY-MM-DD`, the day it comes back. ABSENT when not snoozed: never `null` (crit. 4.8). */
  readonly snoozedUntil?: string
  /** `true`: it rings as an alarm on the paired phone. ABSENT otherwise, never `false` (alarmas D1). */
  readonly alarm?: true
  /** The series and PATTERN date of an occurrence (calendario D1). ABSENT on a card that is not one. */
  readonly occurrence?: Occurrence
}

export interface ClosedCycle {
  readonly id: CycleId
  readonly closedAt: string
  readonly done: readonly Task[]
  readonly canceled: readonly Task[]
  readonly carried: readonly string[]
}

export interface CycleRange {
  readonly start: string
  readonly end: string
}

export interface BoardView {
  readonly timeZone: string
  readonly openCycle: CycleId
  readonly openRange: CycleRange
  readonly currentCycle: CycleId
  readonly needsClose: boolean
  readonly tasks: readonly Task[]
  readonly triage: number
  readonly areas: readonly string[]
  readonly labels: readonly string[]
  readonly projects: readonly ProjectRef[]
  /** `YYYY-MM-DD` by the daemon's clock, in the board's zone (crit. 4.0). */
  readonly today: string
  /** The last answer of What's next: the board and Today in one read (crit. 3.3). */
  readonly next: NextResult | null
  /** By card id, the state of each alarm on the cards above (spec 2026-11-28-alarmas, D4). Absent with none. */
  readonly alarmStates?: Readonly<Record<string, AlarmState>>
}

export interface CycleSummary {
  readonly id: CycleId
  readonly range: CycleRange
  readonly closedAt: string
  readonly done: number
  readonly canceled: number
  readonly carried: number
}

/** `GET /activity` (crit. 5.3): only counts. */
export interface Activity {
  readonly days: readonly { readonly date: string; readonly done: number }[]
  readonly streak: number
}

/** What the close does with an unfinished card (crit. 5.7). */
export type CloseMove = 'next' | 'backlog' | 'cancel'

export type TaskError =
  | { readonly code: 'invalid'; readonly field: string; readonly reason: string }
  | { readonly code: 'not-found'; readonly reason: string }
  | { readonly code: 'conflict'; readonly reason: string }
  | { readonly code: 'module-error'; readonly reason: string }
  | { readonly code: 'not-yet'; readonly reason: string }

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: TaskError }

export interface AgentTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: unknown
}

export interface AgentToolResult {
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  readonly isError?: true
}

export interface AgentCall {
  readonly sessionId: string
  readonly siteId: string
  readonly toolUseId: string | undefined
  readonly name: string
  readonly raw: unknown
}

export interface AgentToolImpl {
  readonly tools: () => readonly AgentTool[]
  readonly call: (input: AgentCall) => Promise<AgentToolResult>
}

/** The link `main.ts` hands to this module and, in the second cut, to `sessions` (design D1). */
export interface TasksLink {
  readonly family: AgentToolImpl
  readonly fill: (impl: AgentToolImpl) => void
  readonly clear: () => void
}

/** The last answer of «What's next?» (design D5): real cards only, each with why. */
export interface NextResult {
  readonly at: string
  readonly items: readonly { readonly id: string; readonly why: string }[]
  readonly note: string
}

/** Where «What's next?» stands (criteria 38–40): running, the last answer kept, and why the last run failed. */
export interface NextStatus {
  readonly running: boolean
  readonly last: NextResult | null
  readonly error: string | null
}

export interface Tasks {
  readonly board: (filter?: { readonly cycle?: CycleId }) => BoardView
  readonly get: (id: string) => Task | undefined
  readonly create: (input: unknown) => Promise<Result<Task>>
  readonly patch: (id: string, patch: unknown) => Promise<Result<Task>>
  readonly move: (id: string, to: unknown) => Promise<Result<Task>>
  readonly accept: (id: string, to: unknown) => Promise<Result<Task>>
  /** `{ until: 'YYYY-MM-DD' | null }`: snoozes the card until that day, or wakes it (design D6). */
  readonly snooze: (id: string, input: unknown) => Promise<Result<Task>>
  readonly remove: (id: string) => Promise<Result<{ readonly id: string }>>
  readonly linkSession: (id: string, link: unknown) => Promise<Result<Task>>
  readonly closeCycles: (input: unknown) => Promise<Result<readonly ClosedCycle[]>>
  readonly cycles: () => readonly CycleSummary[]
  readonly cycle: (id: string) => ClosedCycle | undefined
  /** The completed cards per day and the streak: only counts (crit. 5.3). */
  readonly activity: () => Activity
  /** `GET /calendar`: the month's grid. `raw` is `?month=`, shaped by the package. */
  readonly calendar: (raw: unknown) => Result<CalendarView>
  /** `POST /tasks/:id/reschedule`: `{ due }`; a pending reminder moves the same days. */
  readonly reschedule: (id: string, input: unknown) => Promise<Result<Task>>
  /** `POST /tasks/:id/repeat`: the card becomes the first occurrence of a new series. */
  readonly repeat: (id: string, input: unknown) => Promise<Result<{ readonly series: Series; readonly task: Task }>>
  /** `GET /series/:id`. */
  readonly series: (id: string) => Series | undefined
  /** `POST /series/:id`: what is to come; no card is made or touched. */
  readonly editSeries: (id: string, input: unknown) => Promise<Result<Series>>
  /** `POST /series/:id/stop`: no occurrence after today. */
  readonly stopSeries: (id: string) => Promise<Result<Series>>
  /** `POST /series/:id/materialize`: `{ date }`, a future occurrence made a card (or the one there is). */
  readonly materialize: (id: string, input: unknown) => Promise<Result<Task>>
  /** The cards in triage, oldest first. Not a column: they never show on the board (criterion 19). */
  readonly triage: () => readonly Task[]
  readonly capture: (input: unknown) => Promise<Result<Task>>
  readonly runNext: () => Result<{ readonly started: true }>
  readonly nextStatus: () => NextStatus
  readonly agent: AgentToolImpl
  readonly where: () => WhereView
  /** `POST /agent-tasks`: a `create_task` the relay of the other host forwarded (design D8). */
  readonly fromPeer: (raw: unknown) => Promise<AgentToolResult>
  /** The alarms phone (spec 2026-11-28-alarmas, D3). */
  readonly phone: Phone
  readonly stop: () => Promise<void>
}

// --- the alarms phone (spec 2026-11-28-alarmas, D3): a COPY of `packages/tasks/src/phone/types.ts` ---

export interface PhonePermissionsView {
  readonly notifications: boolean
  readonly exactAlarm: boolean
  readonly fullScreen: boolean
}

/** `GET /phone`: no token, no deviceId, no origin (design D9). */
export interface PhoneView {
  readonly name: string
  readonly pairedAt: string
  readonly lastSeenAt: string
  readonly permissions: PhonePermissionsView
  readonly fcm: 'ok' | 'stale' | 'off'
}

/** Where one alarm stands, for the card's sheet (design D4; crit. 28). */
export type AlarmState = 'no-phone' | 'pending' | 'will-push' | 'on-phone' | 'dismissed' | 'pushed' | 'not-answered'

export interface AlarmView {
  readonly key: string
  readonly taskId: string
  readonly title: string
  readonly at: string
}

export type PhoneError =
  | { readonly code: 'invalid'; readonly field: string; readonly reason: string }
  | { readonly code: 'not-paired'; readonly reason: string }
  | { readonly code: 'stale'; readonly reason: string }
  | { readonly code: 'module-error'; readonly reason: string }

export type PhoneResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: PhoneError }

export interface Phone {
  readonly pair: (raw: unknown) => Promise<PhoneResult<{ readonly paired: true }>>
  readonly alarms: (deviceId: string | undefined) => Promise<PhoneResult<{ readonly now: string; readonly alarms: readonly AlarmView[] }>>
  readonly ack: (raw: unknown) => Promise<PhoneResult<{ readonly accepted: readonly string[]; readonly late: readonly string[]; readonly unknown: readonly string[] }>>
  readonly check: (raw: unknown) => Promise<PhoneResult<{ readonly ring: boolean }>>
  readonly action: (raw: unknown) => Promise<PhoneResult<{ readonly ok: true }>>
  readonly unpair: () => Promise<PhoneResult<{ readonly paired: false }>>
  readonly view: () => PhoneView | null
}

/** `GET /where` (crit. 29b): this host keeps the board, or relays to the one that does. */
export type WhereView = { readonly mode: 'board' } | { readonly mode: 'relay'; readonly host: string }

/** A host in relay mode: no board, where it is, and `create_task` forwarded (block R). */
export interface Relay {
  readonly where: () => WhereView
  readonly agent: AgentToolImpl
  readonly stop: () => Promise<void>
}

/** What `start` hands to the factory. The config is RAW: the one schema lives in the package. */
export interface TasksSetup {
  readonly config: unknown
  readonly stateDir: string
  readonly log: Logger
  readonly now: () => Date
  readonly timers: Timers
  readonly notify: Notifier
  /** `ctx.peers`: the relay forwards through it, the board names the peer it heard from (block R). */
  readonly peers: PeerCaller
  /**
   * The CLI behind a capture and «What's next?» (spec 2026-12-15-codex-como-motor, D2): `ctx.driver`, or
   * claude. REQUIRED on both sides, so forgetting it fails to compile instead of running Claude on a Codex host.
   */
  readonly driver: DriverChoice
}

export type CreateTasksResult =
  | { readonly ok: true; readonly tasks: Tasks }
  | { readonly ok: true; readonly relay: Relay }
  | { readonly ok: false; readonly reason: string }

export type CreateTasks = (setup: TasksSetup) => Promise<CreateTasksResult>
