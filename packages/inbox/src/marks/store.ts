/**
 * What the owner decided about each mail, kept across checks: `<stateDir>/marks/marks.json` (docs/inbox.md §8).
 *
 * KEYED BY MESSAGE-ID, not by the digest: a to-do marked done must not come back with the next check,
 * which reads the same mail again. A mail without one falls back to `<account>:<uid>` (`markKey`).
 *
 * ONE QUEUE, ONE FILE, IN MEMORY. Every change runs on the state OF THAT MOMENT and is written with
 * temp + rename before it is answered, the way `@factotum/tasks` keeps its board. A file that does
 * not pass the schema is never overwritten: it is copied aside and the store starts empty — losing
 * marks hides nothing that matters, the mails just show again (CLAUDE.md §5, degrade). A file that
 * cannot be read, or copied aside, is not overwritten either: the store refuses every write until the
 * owner fixes or removes it.
 *
 * NOTHING HERE NAMES A SENDER OR A SUBJECT. A draft is mail text, so it is kept with the same care
 * as a digest: 0600 in a 0700 folder, and pruned after `keepDays`.
 */

import { copyFile, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from '@factotum/core'
import type { DraftEdit, Mark, Marks, MarksResult } from '../types.ts'
import { draftInputSchema, markInputSchema, marksFileSchema, parseWith, unmarkInputSchema } from './schema.ts'

export const MARKS_FILE = 'marks.json'

export interface MarksStore {
  readonly view: () => Marks
  readonly mark: (input: unknown) => Promise<MarksResult>
  readonly unmark: (input: unknown) => Promise<MarksResult>
  readonly saveDraft: (input: unknown) => Promise<MarksResult>
  /** Marks and drafts whose `at` is older than `keepDays` calendar days. Never throws. */
  readonly prune: (keepDays: number, now: Date) => Promise<number>
}

interface State {
  readonly marks: ReadonlyMap<string, Mark>
  readonly drafts: ReadonlyMap<string, DraftEdit>
}

const EMPTY: State = { marks: new Map(), drafts: new Map() }

export async function openMarksStore(dir: string, log: Logger, now: () => Date): Promise<MarksStore> {
  const file = join(dir, MARKS_FILE)
  const loaded = await load(file, log, now)
  let state = loaded.state
  let queue: Promise<unknown> = Promise.resolve()

  /** Serialises every change; a failed write leaves the state as it was. */
  const change = (next: (current: State) => State): Promise<MarksResult> => {
    const run = queue.then(async (): Promise<MarksResult> => {
      if (!loaded.writable) return { ok: false, code: 'io', reason: 'marks.json could not be read; fix or remove it, then restart' }
      const candidate = next(state)
      try {
        await persist(file, candidate)
      } catch (error) {
        log.warn(`marks could not be written: ${codeOf(error)}`)
        return { ok: false, code: 'io', reason: 'the marks could not be saved' }
      }
      state = candidate
      return { ok: true, marks: viewOf(state) }
    })
    queue = run.catch(() => undefined)
    return run
  }

  return {
    view: () => viewOf(state),

    mark: async (input) => {
      const parsed = parseWith(markInputSchema, input)
      if (!parsed.ok) return { ok: false, code: 'invalid', reason: parsed.reason }
      const at = now().toISOString()
      const value = parsed.value
      return await change((current) => {
        const marks = new Map(current.marks)
        for (const key of value.keys) {
          const mark: Mark =
            value.state === 'later'
              ? { key, state: 'later', at, until: value.until }
              : value.state === 'tasks' && value.taskId !== undefined
                ? { key, state: 'tasks', at, taskId: value.taskId }
                : { key, state: value.state, at }
          marks.set(key, mark)
        }
        return { ...current, marks }
      })
    },

    unmark: async (input) => {
      const parsed = parseWith(unmarkInputSchema, input)
      if (!parsed.ok) return { ok: false, code: 'invalid', reason: parsed.reason }
      const keys = new Set(parsed.value.keys)
      return await change((current) => ({ ...current, marks: new Map([...current.marks].filter(([key]) => !keys.has(key))) }))
    },

    saveDraft: async (input) => {
      const parsed = parseWith(draftInputSchema, input)
      if (!parsed.ok) return { ok: false, code: 'invalid', reason: parsed.reason }
      const { key, text } = parsed.value
      const at = now().toISOString()
      return await change((current) => {
        const drafts = new Map(current.drafts)
        if (text === '') drafts.delete(key)
        else drafts.set(key, { key, text, at })
        return { ...current, drafts }
      })
    },

    prune: async (keepDays, when) => {
      const cutoff = new Date(when.getFullYear(), when.getMonth(), when.getDate() - keepDays, when.getHours(), when.getMinutes()).getTime()
      // A «later» counts from when it comes due, not from when it was set.
      const fresh = (at: string): boolean => Date.parse(at) >= cutoff
      const stale = (current: State): number =>
        [...current.marks.values()].filter((mark) => !fresh(mark.until ?? mark.at)).length + [...current.drafts.values()].filter((draft) => !fresh(draft.at)).length
      if (stale(state) === 0) return 0
      let removed = 0
      // Filtered INSIDE the queue: a mark written while this waited is not swept away with the stale ones.
      const result = await change((current) => {
        removed = stale(current)
        return {
          marks: new Map([...current.marks].filter(([, mark]) => fresh(mark.until ?? mark.at))),
          drafts: new Map([...current.drafts].filter(([, draft]) => fresh(draft.at))),
        }
      })
      return result.ok ? removed : 0
    },
  }
}

function viewOf(state: State): Marks {
  return { marks: [...state.marks.values()], drafts: [...state.drafts.values()] }
}

interface Loaded {
  readonly state: State
  /** False when what is on disk could not be read or kept aside: writing would destroy it. */
  readonly writable: boolean
}

async function load(file: string, log: Logger, now: () => Date): Promise<Loaded> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return { state: EMPTY, writable: true }
    log.warn(`marks could not be read: ${codeOf(error)}; the screen's actions are off until it is fixed`)
    return { state: EMPTY, writable: false }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    raw = undefined
  }
  const parsed = marksFileSchema.safeParse(raw)
  if (parsed.success) {
    const marks = new Map(parsed.data.marks.map((mark) => [mark.key, mark as Mark]))
    const drafts = new Map(parsed.data.drafts.map((draft) => [draft.key, draft]))
    return { state: { marks, drafts }, writable: true }
  }
  const aside = `${file}.bad-${now().toISOString().replace(/[:.]/g, '-')}`
  try {
    await copyFile(file, aside)
    log.warn(`marks.json did not pass its schema; kept aside as ${aside.slice(aside.lastIndexOf('/') + 1)}, starting empty`)
    return { state: EMPTY, writable: true }
  } catch (error) {
    log.warn(`marks.json did not pass its schema and could not be kept aside (${codeOf(error)}); the screen's actions are off until it is fixed`)
    return { state: EMPTY, writable: false }
  }
}

async function persist(file: string, state: State): Promise<void> {
  const temp = `${file}.tmp`
  const body = { version: 1, marks: [...state.marks.values()], drafts: [...state.drafts.values()] }
  await writeFile(temp, `${JSON.stringify(body)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temp, file)
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string') return code
  return error instanceof Error ? error.message : String(error)
}
