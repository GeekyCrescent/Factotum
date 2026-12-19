/**
 * Words and numbers for the sessions screens: relative times, cuts, the preview's note. Pure, with
 * `now` injected, so every one has a test (spec 2026-09-18, design D5). No DOM (guardrail 11).
 */

import type { AskPreview, SessionState } from '../types.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "now", "5m", "3h", "2d". `''` for a date that cannot be read. */
export function ago(iso: string, now: number): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const ms = Math.max(0, now - at)
  if (ms < MINUTE) return 'now'
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h`
  return `${Math.floor(ms / DAY)}d`
}

/** "45s", "3m 12s", "1h 4m". Without an end, it counts to `now`. */
export function duration(fromIso: string, toIso: string | undefined, now: number): string {
  const from = Date.parse(fromIso)
  const to = toIso === undefined ? now : Date.parse(toIso)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return ''
  const seconds = Math.max(0, Math.round((to - from) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}

/** The local "HH:MM" of a deadline. */
export function clock(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** A conversation's date in a list: "07:05" today, "Yesterday", "15 Sep", "31 Dec 2025". */
export function day(iso: string, now: number): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  if (isToday(iso, now)) return clock(iso)
  const today = new Date(now)
  if (isToday(iso, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime())) return 'Yesterday'
  const date = `${at.getDate()} ${MONTHS[at.getMonth()]}`
  return at.getFullYear() === today.getFullYear() ? date : `${date} ${at.getFullYear()}`
}

export function isToday(iso: string, now: number): boolean {
  const at = new Date(iso)
  const today = new Date(now)
  return (
    at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth() && at.getDate() === today.getDate()
  )
}

export function fileName(path: string): string {
  const parts = path.split('/').filter((part) => part !== '')
  return parts[parts.length - 1] ?? path
}

/**
 * What an ask is about to do, as its heading's verb (spec 2026-12-15-codex-como-motor, D5): a Codex patch
 * that DELETES the file says so, instead of «Write» with an empty preview. Anything else: the tool's name.
 */
export function askVerb(toolName: string, op: string | undefined): string {
  if (op === 'delete') return 'Delete'
  // The source of a move stops existing where it is: not «Edit».
  return op === 'move-from' ? 'Move away' : toolName
}

/**
 * One more file of the patch, as the panel lists it: what happens to it first when it is not a plain write, and
 * «outside» when it is part of what is asked (security review, 2026-12-19: a delete must never look like a path).
 */
export function alsoLine(one: { readonly path: string; readonly op?: string; readonly outside: boolean }): string {
  const verb = one.op === 'delete' ? 'DELETE ' : one.op === 'move-from' ? 'MOVE AWAY (removed here) ' : one.op === 'move' ? 'move to ' : ''
  return `${verb}${one.path}${one.outside ? ' — outside' : ''}`
}

/** «and 2 more files» under the path of an ask that is one patch of several files. */
export function alsoLabel(count: number): string {
  return `and ${count} more file${count === 1 ? '' : 's'}`
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

export interface PreviewText {
  readonly head: string
  readonly tail: string
  /** "showing 2,000 of 48,213 characters", only when something was left out. */
  readonly cut: string | undefined
  /** "3 edits", only for a MultiEdit. */
  readonly edits: string | undefined
}

export function previewText(preview: AskPreview): PreviewText {
  const shown = preview.head.length + preview.tail.length
  return {
    head: preview.head,
    tail: preview.tail,
    cut: preview.total > shown ? `showing ${count(shown)} of ${count(preview.total)} characters` : undefined,
    edits: preview.edits === null ? undefined : `${preview.edits} edit${preview.edits === 1 ? '' : 's'}`,
  }
}

/** The argument that says what a call did, in the order a reader looks for it. */
const TELLING = ['file_path', 'notebook_path', 'command', 'pattern', 'path', 'url', 'query', 'description'] as const

export function toolArg(input: unknown): string {
  if (input === null || typeof input !== 'object') return input === undefined ? '' : String(input)
  const fields = input as Record<string, unknown>
  for (const key of TELLING) {
    const value = fields[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return JSON.stringify(input)
}

const STATES: Readonly<Record<SessionState, string>> = {
  running: 'Running',
  finished: 'Finished',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

export function stateLabel(state: SessionState): string {
  return STATES[state]
}

function count(n: number): string {
  return n.toLocaleString('en-US')
}

/**
 * A folder as a person reads it: under the home as `~/…`, and when long, cut in the MIDDLE so the
 * end, the folder's own name, always shows (spec 2026-09-30).
 */
export function shortPath(path: string, home: string, max = 48): string {
  const under = home !== '' && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path
  if (under.length <= max) return under
  const parts = under.split('/')
  const last = parts.at(-1) ?? ''
  const head = parts.slice(0, 2).join('/')
  const cut = `${head}/…/${last}`
  return cut.length < under.length ? cut : under
}
