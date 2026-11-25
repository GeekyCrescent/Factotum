/**
 * What the screen may write about a mail: a mark (done, later, sent to Tasks, unsubscribed, spam) and
 * an edited draft (the inbox redesign; docs/inbox.md §8).
 *
 * THE FACADE TAKES `unknown` and asks this file, as `@factotum/tasks` does with `shape.ts`: a route
 * hands the body over as it came, so the one place that knows a limit is here.
 *
 * REFUSED, NEVER CLIPPED, and `strictObject` everywhere: zod drops an unknown key in silence
 * (CLAUDE.md §2). A reason carries zod's message and a path, never a value — a draft is mail text.
 *
 * A MARK NEVER LEAVES FACTOTUM. «Unsubscribed» and «spam» hide the mail from the screen; nothing is
 * sent to Gmail, which stays read-only (ADR-0018).
 */

import { z } from 'zod'

/** `MAX_PER_RUN` (`inbox.ts`): a batch never names more mails than one check holds. A copy, not an import — that file imports this one. */
export const MAX_KEYS = 400
export const MARK_STATES = ['done', 'later', 'tasks', 'unsubscribed', 'spam'] as const
/** A Message-ID is at most 998 characters by RFC 5322; the fallback `<account>:<uid>` is far shorter. */
export const MAX_KEY_CHARS = 1000
export const MAX_DRAFT_CHARS = 8000
export const MAX_TASK_ID_CHARS = 64

const key = z.string().min(1).max(MAX_KEY_CHARS)
const keys = z.array(key).min(1).max(MAX_KEYS)
const until = z.iso.datetime({ offset: true, error: 'until is an ISO date-time with its offset' })

export const markInputSchema = z.discriminatedUnion('state', [
  z.strictObject({ keys, state: z.literal('later'), until }),
  z.strictObject({ keys, state: z.literal('tasks'), taskId: z.string().min(1).max(MAX_TASK_ID_CHARS).optional() }),
  z.strictObject({ keys, state: z.enum(['done', 'unsubscribed', 'spam']) }),
])

export const unmarkInputSchema = z.strictObject({ keys })

/** An empty text forgets the edit: the screen shows the model's draft again. */
export const draftInputSchema = z.strictObject({ key, text: z.string().max(MAX_DRAFT_CHARS) })

const iso = z.string().min(1).max(64)

/** The file on disk. Strict as well: the store writes back what it read (CLAUDE.md §2). */
export const marksFileSchema = z.strictObject({
  version: z.literal(1),
  marks: z.array(
    z.strictObject({
      key,
      state: z.enum(MARK_STATES),
      at: iso,
      until: iso.optional(),
      taskId: z.string().min(1).max(MAX_TASK_ID_CHARS).optional(),
    }),
  ),
  drafts: z.array(z.strictObject({ key, text: z.string().max(MAX_DRAFT_CHARS), at: iso })),
})

export type MarkInput = z.infer<typeof markInputSchema>
export type UnmarkInput = z.infer<typeof unmarkInputSchema>
export type DraftInput = z.infer<typeof draftInputSchema>

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

export function parseWith<T>(schema: z.ZodType<T>, raw: unknown): Parsed<T> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'the body must be a JSON object' }
  const parsed = schema.safeParse(raw)
  if (parsed.success) return { ok: true, value: parsed.data }
  const issue = parsed.error.issues[0]
  if (issue === undefined) return { ok: false, reason: 'invalid' }
  const path = issue.code === 'unrecognized_keys' ? [...issue.path, issue.keys[0] ?? ''] : issue.path
  return { ok: false, reason: `${path.length === 0 ? 'body' : path.map(String).join('.')}: ${issue.message}` }
}
