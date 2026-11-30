/**
 * The month view's shapes (spec 2026-11-28-calendario, design D1 and D3): a COPY, by hand, of
 * `packages/tasks/src/types-calendar.ts`. It lives apart from `types.ts` for the same reason as there
 * (no room under 400 lines), and `types.ts` re-exports it. The two declarations meet at the assignment
 * in `packages/cli/src/main.ts`, like the rest of the mirror (`types.ts`, its header).
 *
 * WHAT A CELL CARRIES AND NOTHING MORE: no notes, no subtasks, no sessions, no raw text of a capture.
 */

import type { Priority, Status } from './types.ts'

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
}

/**
 * One thing on one day. `card`: open or in Triage, on its `due`, with `time` when its pending reminder
 * falls that same day. `done`: on the local day of `completedAt`. `reminder`: a pending reminder on
 * ANOTHER day than its `due`, or on a card with none.
 */
export type CalendarItem =
  | { readonly kind: 'card'; readonly date: string; readonly time?: string; readonly card: CalendarCard }
  | { readonly kind: 'done'; readonly date: string; readonly card: CalendarCard }
  | { readonly kind: 'reminder'; readonly date: string; readonly time: string; readonly card: CalendarCard }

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
