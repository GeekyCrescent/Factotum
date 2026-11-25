/**
 * The pile of to-dos and what the owner decided about each mail (docs/inbox.md §8). Pure, no DOM:
 * tested by `node --test` like `model.ts`.
 *
 * A MAIL IS NAMED BY `markKey`: its Message-ID, which survives from one check to the next, or its
 * `<account>:<uid>` when the server gave none. The marks live in the daemon (`GET marks`); the digest
 * file never changes.
 */

import type { Digest, DigestEntry, Mark, Marks } from '../types.ts'
import { dueText, priorityOf, splitFrom, todoOrder } from './model.ts'

export type Decision = 'done' | 'later' | 'tasks'
export type BatchState = 'unsubscribed' | 'spam'

export function markKey(entry: DigestEntry): string {
  return entry.messageId ?? entry.key
}

export interface MarkIndex {
  readonly marks: ReadonlyMap<string, Mark>
  readonly drafts: ReadonlyMap<string, string>
}

export const NO_MARKS: MarkIndex = { marks: new Map(), drafts: new Map() }

export function indexOf(marks: Marks): MarkIndex {
  return {
    marks: new Map(marks.marks.map((mark) => [mark.key, mark])),
    drafts: new Map(marks.drafts.map((draft) => [draft.key, draft.text])),
  }
}

/** A new index with these keys marked: what the screen shows before the daemon has answered. */
export function withMarks(index: MarkIndex, keys: readonly string[], mark: Omit<Mark, 'key'>): MarkIndex {
  const marks = new Map(index.marks)
  for (const key of keys) marks.set(key, { ...mark, key })
  return { ...index, marks }
}

export function withoutMarks(index: MarkIndex, keys: readonly string[]): MarkIndex {
  const gone = new Set(keys)
  return { ...index, marks: new Map([...index.marks].filter(([key]) => !gone.has(key))) }
}

/** The draft on screen: the owner's edit, or the model's. */
export function draftOf(entry: DigestEntry, index: MarkIndex): string | undefined {
  return index.drafts.get(markKey(entry)) ?? entry.draft
}

/** A mail still asks for the owner when nothing was decided, or its «later» has come. */
export function isPending(entry: DigestEntry, index: MarkIndex, now: Date): boolean {
  const mark = index.marks.get(markKey(entry))
  if (mark === undefined) return true
  return mark.state === 'later' && mark.until !== undefined && Date.parse(mark.until) <= now.getTime()
}

/** What became of a mail that is not pending: `undefined` when it is. */
export function settledAs(entry: DigestEntry, index: MarkIndex, now: Date): Mark | undefined {
  return isPending(entry, index, now) ? undefined : index.marks.get(markKey(entry))
}

export interface Filter {
  /** An account or source label, as the entries carry it; `''` is every one. */
  readonly account: string
  readonly sender: string
}

export const NO_FILTER: Filter = { account: '', sender: '' }

export function isFiltering(filter: Filter): boolean {
  return filter.account !== '' || filter.sender.trim() !== ''
}

export function matches(entry: DigestEntry, filter: Filter): boolean {
  if (filter.account !== '' && entry.account !== filter.account) return false
  const needle = filter.sender.trim().toLowerCase()
  return needle === '' || entry.from.toLowerCase().includes(needle)
}

/** The labels the to-dos come through, most to-dos first: the filter's chips. */
export function accountLabels(entries: readonly DigestEntry[]): readonly string[] {
  const counts = new Map<string, number>()
  for (const entry of entries) counts.set(entry.account, (counts.get(entry.account) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label]) => label)
}

/** The pending to-dos that pass the filter, in the ranking of criterion 13. The top one is the card. */
export function queueOf(entries: readonly DigestEntry[], index: MarkIndex, now: Date, filter: Filter): readonly DigestEntry[] {
  return todoOrder(entries).filter((entry) => isPending(entry, index, now) && matches(entry, filter))
}

export interface Tally {
  readonly done: number
  readonly later: number
  readonly tasks: number
}

/** The to-dos of this digest decided each way: the trays' counts. */
export function tallyOf(entries: readonly DigestEntry[], index: MarkIndex, now: Date): Tally {
  let done = 0
  let later = 0
  let tasks = 0
  for (const entry of entries) {
    if (entry.category !== 'action') continue
    const mark = settledAs(entry, index, now)
    if (mark?.state === 'done') done += 1
    else if (mark?.state === 'later') later += 1
    else if (mark?.state === 'tasks') tasks += 1
  }
  return { done, later, tasks }
}

/** High priority, or due today or before: the red dot and the «urgent» count. */
export function isUrgent(entry: DigestEntry, today: string): boolean {
  if (priorityOf(entry) === 'high') return true
  return entry.due !== undefined && dueText(entry.due, today).urgent
}

export interface Changes {
  /** To-dos of this check that the previous one did not have. */
  readonly fresh: number
  /** To-dos of the previous check that this one no longer brings. */
  readonly gone: number
  /** To-dos in both that were not urgent then and are now. */
  readonly nowUrgent: number
}

/**
 * What changed since the previous check, by `markKey`. Without a previous one there is nothing to
 * compare: `fresh` falls back to the digest's own `seenLastTime`.
 */
export function changesSince(current: Digest, previous: Digest | undefined): Changes {
  const todos = current.entries.filter((entry) => entry.category === 'action')
  if (previous === undefined) return { fresh: todos.filter((entry) => !entry.seenLastTime).length, gone: 0, nowUrgent: 0 }
  const before = new Map(previous.entries.filter((entry) => entry.category === 'action').map((entry) => [markKey(entry), entry]))
  const now = new Set(current.entries.map(markKey))
  const todayNow = localDay(new Date(current.startedAt))
  const todayThen = localDay(new Date(previous.startedAt))
  let fresh = 0
  let nowUrgent = 0
  for (const entry of todos) {
    const old = before.get(markKey(entry))
    if (old === undefined) fresh += 1
    else if (isUrgent(entry, todayNow) && !isUrgent(old, todayThen)) nowUrgent += 1
  }
  const gone = [...before.keys()].filter((key) => !now.has(key)).length
  return { fresh, gone, nowUrgent }
}

export interface LaterChoice {
  readonly label: string
  readonly until: Date
}

const HOUR_MS = 3_600_000
const LATER_TODAY_HOURS = 3
const MORNING_HOUR = 9
const EVENING_HOUR = 18
const MONDAY = 1

/** Tomorrow at 9:00, local: what a swipe to the left means (owner's choice, 2026-11-24). */
export function laterDefault(now: Date): LaterChoice {
  return { label: 'Tomorrow 9:00', until: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, MORNING_HOUR, 0) }
}

/** Holding «Later» offers these: this evening (or three hours from now, past it), tomorrow, next Monday. */
export function laterChoices(now: Date): readonly LaterChoice[] {
  const today =
    now.getHours() < EVENING_HOUR - LATER_TODAY_HOURS
      ? { label: 'This evening', until: new Date(now.getFullYear(), now.getMonth(), now.getDate(), EVENING_HOUR, 0) }
      : { label: `In ${LATER_TODAY_HOURS} hours`, until: new Date(now.getTime() + LATER_TODAY_HOURS * HOUR_MS) }
  const toMonday = ((MONDAY - now.getDay() + 7) % 7) || 7
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + toMonday, MORNING_HOUR, 0)
  return [today, laterDefault(now), { label: 'Next week', until: monday }]
}

/** «until Tue 9:00» — short, local. */
export function untilText(iso: string): string {
  const date = new Date(iso)
  const day = date.toLocaleDateString('en', { weekday: 'short' })
  const time = date.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
  return `${day} ${time}`
}

export interface Segment {
  readonly text: string
  readonly figure: boolean
}

/** Amounts, times, dates and codes inside a sentence: inked so they read at a glance. */
const FIGURE = /(?:[A-Z]{1,2})?[$€£]\s?\d[\d,.]*|\d[\d,.:/-]*\d(?:st|nd|rd|th|\s?(?:%|AUD|USD|MXN|EUR|am|pm))?|\b\d(?:st|nd|rd|th)?\b/g

export function figures(text: string): readonly Segment[] {
  const segments: Segment[] = []
  let last = 0
  for (const match of text.matchAll(FIGURE)) {
    const start = match.index
    if (start > last) segments.push({ text: text.slice(last, start), figure: false })
    segments.push({ text: match[0], figure: true })
    last = start + match[0].length
  }
  if (last < text.length) segments.push({ text: text.slice(last), figure: false })
  return segments
}

/** The limits of `@factotum/tasks` (`shape.ts`): copied, as every module copies what it cannot import. */
const MAX_TITLE_CHARS = 200
const MAX_NOTES_CHARS = 4000
const TASK_PRIORITY = { high: 2, medium: 3, low: 4 } as const
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/

export interface NewTaskBody {
  readonly title: string
  readonly status: 'backlog'
  readonly notes: string
  readonly priority: 2 | 3 | 4
  readonly due?: string
}

/**
 * The card a to-do becomes. To the BACKLOG, not triage: triage is where the AI's cards wait, and a
 * card leaves it only by `accept` (`@factotum/tasks`, shape.ts). The owner sent this one by hand.
 */
export function taskFor(entry: DigestEntry, draft: string | undefined): NewTaskBody {
  const { name, address } = splitFrom(entry.from)
  const title = clip((entry.ask ?? entry.subject).trim() || '(no subject)', MAX_TITLE_CHARS)
  const lines = [
    `From ${name ? `${name} <${address}>` : address} · ${entry.account}`,
    entry.subject === '' ? '' : `Subject: ${entry.subject}`,
    entry.why === undefined ? '' : `Why: ${entry.why}`,
    entry.link === undefined ? '' : `Gmail: ${entry.link}`,
    draft === undefined ? '' : `\nDraft:\n${draft}`,
  ].filter((line) => line !== '')
  const body: NewTaskBody = { title, status: 'backlog', notes: clip(lines.join('\n'), MAX_NOTES_CHARS), priority: TASK_PRIORITY[priorityOf(entry)] }
  return entry.due !== undefined && CALENDAR_DAY.test(entry.due) ? { ...body, due: entry.due } : body
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** Today on this device, as `YYYY-MM-DD`. */
export function localDay(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
