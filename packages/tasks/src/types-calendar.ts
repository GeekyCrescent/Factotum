/**
 * The month view's shapes (spec 2026-11-28-calendario, design D1 and D3). Their own file because
 * `types.ts` has no room left under 400 lines; it re-exports everything here.
 *
 * `modules/tasks/types-calendar.ts` declares these AGAIN, by hand, for the same reason `types.ts` has
 * a mirror (its header): the two meet at the assignment in `packages/cli/src/main.ts`.
 *
 * WHAT A CELL CARRIES AND NOTHING MORE (requirements §5): no notes, no subtasks, no sessions, no raw
 * text of a capture. `CalendarCard` is built field by field, never spread from a `Task`.
 */

import type { Estimate, Priority, ProjectRef, Status } from './types.ts'

/** What a cell paints of a card. */
export interface CalendarCard {
  readonly id: string
  readonly title: string
  readonly status: Status
  readonly priority: Priority
  readonly area: string | null
  readonly due: string | null
  readonly remindAt: string | null
  /** The reminder went out, or was marked missed: it no longer shows an hour. */
  readonly reminded: boolean
  /** `Task.alarm === true`: also in Triage, where it does not ring until the card is accepted. */
  readonly alarm: boolean
  /** Snoozed past the month's `today`: shown on its `due`, marked. */
  readonly snoozed: boolean
  /** The series of an occurrence. ABSENT on a card that is not one. */
  readonly series?: string
}

/** What the month says of a series: no notes, no subtasks (requirements §5). */
export interface SeriesRef {
  readonly id: string
  readonly title: string
  readonly repeat: Repeat
  readonly remindTime: string | null
}

/**
 * One thing on one day. `card`: open or in Triage, on its `due`, with `time` when its pending reminder
 * falls that same day. `done`: on the local day of `completedAt`. `reminder`: a pending reminder on
 * ANOTHER day than its `due`, or on a card with none. `occurrence` and `missed`: the series' virtual
 * days, ahead and behind (calendario D3, steps 4 and 5).
 */
export type CalendarItem =
  | { readonly kind: 'card'; readonly date: string; readonly time?: string; readonly card: CalendarCard }
  | { readonly kind: 'done'; readonly date: string; readonly card: CalendarCard }
  | { readonly kind: 'reminder'; readonly date: string; readonly time: string; readonly card: CalendarCard }
  /** A future day of a series, still with no card (crit. 4.2). */
  | { readonly kind: 'occurrence'; readonly date: string; readonly time?: string; readonly series: SeriesRef }
  /** A past day of a series nobody did, since its pattern last changed (crit. 4.3). */
  | { readonly kind: 'missed'; readonly date: string; readonly series: SeriesRef }

/** What `GET /calendar` answers (design D3). */
export interface CalendarView {
  /** `YYYY-MM`. */
  readonly month: string
  /** The daemon's day in `timeZone`: the client never asks its own clock. */
  readonly today: string
  readonly timeZone: string
  /** Monday and Sunday of the grid: always 42 days. */
  readonly start: string
  readonly end: string
  /** By date; within a day, the ones with an hour first, by hour. */
  readonly items: readonly CalendarItem[]
}

/** ISO weekday: 1 = Monday … 7 = Sunday, as the cycles. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** The fixed patterns (requirements §2). «Daily» is `{ every: 'day', interval: 1 }`. */
export type Repeat =
  | { readonly every: 'day'; readonly interval: number }
  | { readonly every: 'week'; readonly interval: number; readonly days: readonly Weekday[] }
  | { readonly every: 'month'; readonly day: number }

/** What a new occurrence is made of: a card with no status, no dates and no ids. */
export interface SeriesTemplate {
  readonly title: string
  readonly notes: string
  readonly area: string | null
  readonly project: ProjectRef | null
  readonly priority: Priority
  readonly labels: readonly string[]
  readonly estimate: Estimate | null
  readonly subtasks: readonly string[]
}

/** A repeating card (design D1, D4): only today's occurrence and the latest overdue one are cards. */
export interface Series {
  readonly id: string
  readonly template: SeriesTemplate
  readonly repeat: Repeat
  /** The anchor of «every N»: the first occurrence's date. Never moves. */
  readonly start: string
  /** Since when `repeat` holds: «missed» is only counted from here (crit. 4.3). */
  readonly since: string
  /** The last day with an occurrence, inclusive; `null` = no end. «Stop» writes today. */
  readonly until: string | null
  /** `HH:MM` in the board's zone: each occurrence's `remindAt` on its own day. */
  readonly remindTime: string | null
  /** Copied to each occurrence as `Task.alarm`. Only with `remindTime`. ABSENT when false. */
  readonly alarm?: true
  /** The latest pattern date the daily generation has dealt with. Never goes back. */
  readonly through: string
  /** Pattern dates > `through` already made into a card by `materializeOne`: never virtual again. ABSENT when empty. */
  readonly ahead?: readonly string[]
  readonly createdAt: string
  readonly updatedAt: string
}

/** On a card that is an occurrence. `date` is the PATTERN's date; `due` may have moved since. */
export interface Occurrence {
  readonly series: string
  readonly date: string
}

/** `POST /tasks/:id/repeat`: make a card the first occurrence of a new series. */
export interface RepeatInput {
  readonly repeat: Repeat
  readonly remindTime?: string | null
  readonly alarm?: boolean
  readonly until?: string | null
}

/** `POST /series/:id`: edit what is to come. `templateFrom`: an occurrence whose fields become the template. */
export interface SeriesPatch {
  readonly repeat?: Repeat
  readonly remindTime?: string | null
  readonly alarm?: boolean
  readonly until?: string | null
  readonly templateFrom?: string
}
