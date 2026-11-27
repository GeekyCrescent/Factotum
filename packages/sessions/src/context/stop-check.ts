/**
 * Does the turn go back? (spec 2026-11-27-cableado-de-contexto, D6.)
 *
 * A comparison of paths, no AI: if the turn wrote a document (`.md`) inside the project and nothing in
 * the vault, the Stop hook sends the turn back ONCE with the hub's path. Otherwise it passes, silently.
 * Writes by `Bash` are not seen (the gate does not see them as writes either; requirements §2).
 */

import { z } from 'zod'
import type { HubMatch } from './hubs.ts'

/** Documents the code itself needs (crit. 14). Matched against the file name. */
export const ALLOWED_DOC_NAMES: readonly RegExp[] = [
  /^README/i,
  /^CHANGELOG/i,
  /^CLAUDE\.md$/i,
  /^CLAUDE\.local\.md$/i,
  /^AGENTS\.md$/i,
  /^LICENSE/i,
  /^CONTRIBUTING/i,
  /^SKILL\.md$/i,
]

/** Anything under one of these, at any depth, is not the owner's document (crit. 14). */
export const IGNORED_DIRS: readonly string[] = ['.claude', 'node_modules', 'dist', '.git']

/** How many paths the reason and the log name before "and N more". */
export const MAX_LISTED = 5

const withoutTrailingSlashes = (path: string): string => path.replace(/\/+$/, '')

/** The path relative to the first of `dirs` it is inside, or undefined. */
function relativeTo(path: string, dirs: readonly string[]): string | undefined {
  for (const dir of dirs) {
    const prefix = `${withoutTrailingSlashes(dir)}/`
    if (path.startsWith(prefix)) return path.slice(prefix.length)
  }
  return undefined
}

function documentRelative(path: string, projectDirs: readonly string[]): string | undefined {
  const relative = relativeTo(path, projectDirs)
  if (relative === undefined || !/\.md$/i.test(relative)) return undefined
  const segments = relative.split('/')
  const name = segments.at(-1) ?? ''
  if (ALLOWED_DOC_NAMES.some((allowed) => allowed.test(name))) return undefined
  if (segments.slice(0, -1).some((segment) => IGNORED_DIRS.includes(segment))) return undefined
  return relative
}

export function isProjectDocument(path: string, projectDirs: readonly string[]): boolean {
  return documentRelative(path, projectDirs) !== undefined
}

/** `a, b, c, d, e and 3 more`: what the reason and the log say. */
export function listedDocuments(documents: readonly string[]): string {
  const shown = documents.slice(0, MAX_LISTED).join(', ')
  const rest = documents.length - MAX_LISTED
  return rest > 0 ? `${shown} and ${rest} more` : shown
}

export type StopDecision =
  | { readonly kind: 'pass' }
  | { readonly kind: 'block'; readonly reason: string; readonly documents: readonly string[] }

const PASS: StopDecision = { kind: 'pass' }

function whereTheyBelong(hub: HubMatch): string {
  if (hub.kind === 'hub') {
    return `Documents and decisions belong in the owner's vault: ${hub.hubPath}. Move or summarise them there (use /decision), then finish.`
  }
  // `vault` never gets here; `none` gets the same line as the pointers (crit. 7).
  const reason = hub.kind === 'none' ? hub.reason : 'no-hub'
  return `Documents and decisions belong in the owner's vault. This project has no hub in the owner's vault (${reason}). If it should have one, suggest /nuevo-proyecto.`
}

export function decideStop(input: {
  readonly writes: readonly string[]
  /** `site.path` and `site.realPath`: the CLI reports resolved paths (macOS `/private`, tasks §M A2). */
  readonly projectDirs: readonly string[]
  readonly vaultRoot: string | undefined
  /** `undefined` when the vault could not be read this turn: never block on a failure (crit. 16). */
  readonly hub: HubMatch | undefined
  readonly blocked: boolean
  readonly stopHookActive: boolean
}): StopDecision {
  const { vaultRoot, hub } = input
  if (vaultRoot === undefined || hub === undefined || hub.kind === 'vault') return PASS
  if (input.stopHookActive || input.blocked) return PASS
  if (input.writes.some((path) => relativeTo(path, [vaultRoot]) !== undefined || path === vaultRoot)) return PASS

  const documents = input.writes.map((path) => documentRelative(path, input.projectDirs)).filter((doc): doc is string => doc !== undefined)
  if (documents.length === 0) return PASS

  const reason =
    `You wrote documents in the project folder: ${listedDocuments(documents)}. ${whereTheyBelong(hub)} ` +
    'If they are documentation the code itself needs, just finish.'
  return { kind: 'block', reason, documents }
}

/**
 * The two fields read from the Stop payload (measured, tasks §M A2). LOOSE: everything else the CLI
 * sends — `transcript_path`, `last_assistant_message` — passes through unread and is never logged.
 */
const stopPayloadSchema = z.looseObject({
  session_id: z.string().min(1),
  stop_hook_active: z.boolean().optional(),
})

/** `undefined` for anything that cannot be read: the answer to that is always "pass" (crit. 16). */
export function parseStopPayload(payload: unknown): { readonly sessionId: string; readonly stopHookActive: boolean } | undefined {
  const parsed = stopPayloadSchema.safeParse(payload)
  if (!parsed.success) return undefined
  return { sessionId: parsed.data.session_id, stopHookActive: parsed.data.stop_hook_active === true }
}
