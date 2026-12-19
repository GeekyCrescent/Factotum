/**
 * A Codex hook payload → the calls the gate already judges (spec 2026-12-15-codex-como-motor, D5;
 * measured in tasks §M A4). Pure.
 *
 * - `Bash`, `mcp__…`, `webrun`: one call, as it came (`tool_input.command` has no `/bin/zsh -lc`, A4).
 * - `apply_patch`: ONE CALL PER FILE, shaped like Claude's writing tools so the gate needs nothing new:
 *     `*** Add File: p`    → `Write { file_path: p, content: <+ lines> }`             op `add`
 *     `*** Update File: p` → `Edit  { file_path: p, old_string: <− lines>, new_string: <+ lines> }`  `update`
 *     `*** Delete File: p` → `Write { file_path: p, content: '' }`                     op `delete`
 *     `*** Move to: q`     → also `Write { file_path: q, content: <+ lines> }`         op `move`, and the
 *                             source's `Edit` is op `move-from`: it stops existing there
 *   Paths may be relative: the gate resolves them against the PAYLOAD's `cwd` (A4: a `cd sub &&` shows there).
 * - A patch through the shell (`apply_patch <<'EOF'`) fires the hook twice (A4): first `Bash` with the heredoc,
 *   then `apply_patch` with the patch extracted. The paths are judged on the second. The first passes as a
 *   `Bash` only if its patch PARSES; if not, it is refused — a belt, in case a Codex version stopped
 *   intercepting it.
 * - `session_id` becomes factotum's (the bridge sends it); Codex's own is its thread id.
 *
 * Anything that does not parse is refused: an unknown patch is not something the gate can place.
 */

import type { PreToolUsePayload } from '../../permissions/payload.ts'
import { resolveAgainst } from '../../sites.ts'
import type { PatchOp } from '../../types.ts'

export type { PatchOp }

export interface CanonicalCall {
  /** What `preToolUsePayloadSchema` accepts: the gate judges it as it judges Claude's. */
  readonly payload: PreToolUsePayload
  /** Outside `tool_input`: the gate never sees it. The ask, the notice and `turnWrites` do. */
  readonly op?: PatchOp
}

export type NormalizeResult = { readonly ok: true; readonly calls: readonly CanonicalCall[] } | { readonly ok: false; readonly reason: string }

export interface PatchFile {
  readonly op: 'add' | 'update' | 'delete'
  readonly path: string
  readonly moveTo: string | undefined
  readonly added: string
  readonly removed: string
}

const HEADER = /^\*\*\* (Add File|Update File|Delete File): (.+)$/
const MOVE = /^\*\*\* Move to: (.+)$/
const BEGIN = '*** Begin Patch'
const END = '*** End Patch'
const END_OF_FILE = '*** End of File'

/**
 * The patch's files, or a reason. STRICT, and that is the security property (review of block E): a line
 * this parser reads one way and Codex another is how a write outside the project goes unjudged. So:
 * - exactly ONE `*** Begin Patch` and ONE `*** End Patch`, the End being the LAST line of the block —
 *   a context line that only looks like an End (` *** End Patch`) refuses the patch;
 * - ANY line whose text, trimmed, starts with `***` must be exactly a header, a Move, or `*** End of File`,
 *   unindented: an indented header (which Codex may read as a header) refuses the patch;
 * - each file takes only its own lines: Add `+…`; Delete none; Update `@@…`, ` …`, `+…`, `-…`, empty.
 * What this refuses, the agent can write again as a clean `apply_patch`. Pure.
 */
export function parsePatch(text: string): { readonly ok: true; readonly files: readonly PatchFile[] } | { readonly ok: false; readonly reason: string } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const begins = lines.flatMap((line, i) => (line.trim() === BEGIN ? [i] : []))
  const ends = lines.flatMap((line, i) => (line.trim() === END ? [i] : []))
  if (begins.length !== 1 || ends.length !== 1) return { ok: false, reason: 'the patch needs exactly one *** Begin Patch and one *** End Patch' }
  const start = begins[0]!
  const end = ends[0]!
  if (end < start) return { ok: false, reason: 'the patch ends before it begins' }
  if (lines[start] !== BEGIN || lines[end] !== END) return { ok: false, reason: 'the patch markers are indented' }

  const files: PatchFile[] = []
  let current: { op: PatchFile['op']; path: string; moveTo: string | undefined; added: string[]; removed: string[] } | undefined
  const close = (): void => {
    if (current !== undefined) files.push({ ...current, added: current.added.join('\n'), removed: current.removed.join('\n') })
  }
  for (const line of lines.slice(start + 1, end)) {
    if (line.includes('\r')) return { ok: false, reason: 'the patch has a stray carriage return' }
    const header = HEADER.exec(line)
    if (header !== null) {
      close()
      const kind = header[1]
      current = { op: kind === 'Add File' ? 'add' : kind === 'Delete File' ? 'delete' : 'update', path: header[2]!.trim(), moveTo: undefined, added: [], removed: [] }
      continue
    }
    const move = MOVE.exec(line)
    if (move !== null) {
      if (current?.op !== 'update' || current.moveTo !== undefined) return { ok: false, reason: 'a *** Move to that does not follow an Update File' }
      current.moveTo = move[1]!.trim()
      continue
    }
    // Anything else that reads as a marker once trimmed is a marker THIS parser does not take as Codex might.
    if (line.trim().startsWith('***') && !(line === END_OF_FILE && current?.op === 'update')) {
      return { ok: false, reason: `the patch has a line factotum cannot place: ${JSON.stringify(line.slice(0, 60))}` }
    }
    if (current === undefined) {
      if (line.trim() === '') continue
      return { ok: false, reason: 'the patch has text before its first file' }
    }
    if (line === END_OF_FILE) continue
    if (current.op === 'add') {
      if (!line.startsWith('+')) return { ok: false, reason: `an Add File line that does not start with +: ${current.path}` }
      current.added.push(line.slice(1))
      continue
    }
    if (current.op === 'delete') {
      if (line.trim() !== '') return { ok: false, reason: `a Delete File with content: ${current.path}` }
      continue
    }
    if (line.startsWith('+')) current.added.push(line.slice(1))
    else if (line.startsWith('-')) current.removed.push(line.slice(1))
    else if (!(line.startsWith('@@') || line.startsWith(' ') || line === '')) {
      return { ok: false, reason: `an Update File line factotum cannot place: ${current.path}` }
    }
  }
  close()
  if (files.length === 0) return { ok: false, reason: 'the patch names no file' }
  if (files.some((file) => file.path === '' || file.moveTo === '')) return { ok: false, reason: 'the patch names a file with no path' }
  return { ok: true, files }
}

/** `apply_patch` RUN by the shell: the word at a command's start (`apply_patch <<…`), not one mentioned. */
const RUNS_APPLY_PATCH = /(?:^|[;&|(\n]|&&|\|\|)\s*(?:cd\s+\S+\s*&&\s*)?apply_patch(?=\s|<<|$)/
/** A leading `cd <dir> &&`: where a patch through the shell resolves its relative paths (A4). */
const LEADING_CD = /^\s*cd\s+(\S+)\s*&&/

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

/** What every call of one payload shares. */
interface CallBase {
  readonly hook_event_name: 'PreToolUse'
  readonly session_id: string
  readonly tool_use_id: string
  readonly cwd: string
}

function patchCalls(files: readonly PatchFile[], base: CallBase): CanonicalCall[] {
  return files.flatMap((file): CanonicalCall[] => {
    switch (file.op) {
      case 'add':
        return [{ payload: { ...base, tool_name: 'Write', tool_input: { file_path: file.path, content: file.added } }, op: 'add' }]
      case 'delete':
        return [{ payload: { ...base, tool_name: 'Write', tool_input: { file_path: file.path, content: '' } }, op: 'delete' }]
      case 'update': {
        const edit: CanonicalCall = {
          payload: { ...base, tool_name: 'Edit', tool_input: { file_path: file.path, old_string: file.removed, new_string: file.added } },
          // A move REMOVES its source: said as such, never as a plain update (security review, 2026-12-19).
          op: file.moveTo === undefined ? 'update' : 'move-from',
        }
        if (file.moveTo === undefined) return [edit]
        return [edit, { payload: { ...base, tool_name: 'Write', tool_input: { file_path: file.moveTo, content: file.added } }, op: 'move' }]
      }
    }
  })
}

export function normalizeCodex(raw: unknown, factotumSessionId: string): NormalizeResult {
  const record = recordOf(raw)
  const toolName = record?.['tool_name']
  const cwd = record?.['cwd']
  const toolUseId = record?.['tool_use_id']
  if (typeof toolName !== 'string' || toolName === '' || typeof cwd !== 'string' || !cwd.startsWith('/') || typeof toolUseId !== 'string' || toolUseId === '') {
    return { ok: false, reason: 'the Codex hook payload has no tool_name, absolute cwd or tool_use_id' }
  }
  const input = record?.['tool_input']
  const base: CallBase = { hook_event_name: 'PreToolUse', session_id: factotumSessionId, tool_use_id: toolUseId, cwd }

  if (toolName === 'apply_patch') {
    const command = recordOf(input)?.['command']
    if (typeof command !== 'string') return { ok: false, reason: 'an apply_patch with no patch text' }
    const parsed = parsePatch(command)
    if (!parsed.ok) return { ok: false, reason: `factotum could not read this patch (${parsed.reason}), so it cannot place it` }
    return { ok: true, calls: patchCalls(parsed.files, base) }
  }

  const call: CanonicalCall = { payload: { ...base, tool_name: toolName, tool_input: input } }
  if (toolName === 'Bash') {
    const command = recordOf(input)?.['command']
    if (typeof command === 'string' && RUNS_APPLY_PATCH.test(command)) {
      const parsed = parsePatch(command)
      if (!parsed.ok) return { ok: false, reason: `a patch through the shell that factotum cannot read (${parsed.reason}); use apply_patch directly` }
      // ALSO judged by its paths, here — not only when Codex sends the extracted payload (review E): a form
      // Codex does not intercept must not write unjudged. Relative paths against a leading `cd`'s folder.
      const cd = LEADING_CD.exec(command)?.[1]
      const where = cd === undefined ? cwd : resolveAgainst(cwd, cd)
      return { ok: true, calls: [call, ...patchCalls(parsed.files, { ...base, cwd: where })] }
    }
  }
  return { ok: true, calls: [call] }
}
