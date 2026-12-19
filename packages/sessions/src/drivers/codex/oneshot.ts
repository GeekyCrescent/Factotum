/**
 * A one-shot Codex call: titles, the inbox, «What's next?», jobs (spec 2026-12-15-codex-como-motor, D6;
 * measured in tasks §M A8, A8b). Pure.
 *
 * THE MINIMAL PROMPT. Without it Codex sends ~54 KB of its own prompt on every call (agent instructions,
 * skills, shell, browser, images, apps, environment) to classify one line. With these flags, measured:
 * `gpt-6.1-sol` 12 422 → 5 567 input tokens, `gpt-5.6-luna` 10 449 → 4 127 (−60 %), same answer. What
 * cannot go (`exec` + `wait`, ~9 KB) is the model's own.
 *
 * Guardrail 7, measured: `-s read-only` (a write → «blocked by read-only sandbox») and `--ephemeral` (no
 * session saved: `~/.codex/sessions/` does not grow). `--ignore-user-config`: none of the owner's setup.
 * And NOTHING TO REACH (guardrail 2 of the inbox and tasks): no shell, no web search, no file-reading tool —
 * what is left (`exec`/`wait`, Codex's own core) cannot read a file outside the call's folder (measured).
 * The prompt by stdin, ALWAYS (where `ps` cannot see it), even the titler's.
 *
 * And a `CODEX_HOME` of its own (block I1, `oneshot-home.ts`): `--ignore-user-config` does not keep out the
 * owner's global `AGENTS.md`, which more than doubled the input tokens of every call (measured 2 195 → 5 183).
 */

import { tomlString } from './session.ts'
import { dropOptionalNulls, toStrictSchema } from './strict-schema.ts'
import type { RawOutcome } from '../oneshot-run.ts'
import type { OneShotInput, OneShotOutcome, OneShotSpec, OneShotUsage } from '../types.ts'

export const INSTRUCTIONS_FILE = 'instructions.md'
export const SCHEMA_FILE = 'schema.json'

/** The reasons of the pauses, ours (the CLI's text never reaches a reason). */
export const LIMIT_REASON = 'codex hit its usage limit'
export const AUTH_REASON = 'codex is not logged in on this host'

/** Everything A8b found can go, by invocation. */
const MINIMAL = [
  '--disable',
  'shell_tool',
  '--disable',
  'unified_exec',
  '--disable',
  'sleep_tool',
  '--disable',
  'apps',
  '--disable',
  'image_generation',
  '--disable',
  'goals',
  '--disable',
  'browser_use',
  '--disable',
  'computer_use',
  '--disable',
  'in_app_browser',
  '--disable',
  'view_image',
  '-c',
  'skills.include_instructions=false',
  '-c',
  'include_environment_context=false',
  '-c',
  'include_permissions_instructions=false',
  '-c',
  'include_apps_instructions=false',
  // NOT in A8b, measured on 2026-12-17 after a security review: the minimal prompt still left Codex's WEB
  // SEARCH, and a mail or a job posting that gives orders could have it open a URL carrying the rest of the
  // batch. Off, it said «no web search tool is available»; it also has no tool to read a local file (measured
  // with a file outside its folder). So a one-shot call reaches nothing, as Claude's does with `--tools ''`.
  '-c',
  'web_search="disabled"',
] as const

/**
 * The call's instructions: they REPLACE Codex's own (`model_instructions_file`), so they say what the call
 * is and nothing else. Jobs bring theirs (the master CV and the guide) as `systemFile`.
 */
function instructionsFor(input: OneShotInput): string {
  return input.output.kind === 'schema'
    ? 'Answer only with the JSON the schema asks for. Use no tools.\n'
    : 'Answer only with the text the message asks for, with nothing before or after it. Use no tools.\n'
}

/** Codex's usage limit, in the words its errors use. Kept tight: an error that mentions a limit in passing stays a failure. */
const LIMIT_TEXT = /usage limit|rate limit|hit your .*limit|quota exceeded/i
/** No login (A1: «Not logged in»), or a session refused. */
const AUTH_TEXT = /not logged in|unauthorized|401|invalid api key|please log in|codex login/i

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

interface Read {
  readonly answer: string | undefined
  readonly usage: Readonly<Record<string, unknown>> | undefined
  readonly error: string | undefined
}

/** The JSONL, read without throwing: the last final answer, the usage, the first error. */
function readLines(stdout: string): Read {
  let answer: string | undefined
  let usage: Readonly<Record<string, unknown>> | undefined
  let error: string | undefined
  for (const line of stdout.split('\n')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    const record = recordOf(parsed)
    if (record === undefined) continue
    const item = recordOf(record.item)
    if (record.type === 'item.completed' && item?.type === 'agent_message' && item.phase === 'final_answer' && typeof item.text === 'string') answer = item.text
    if (record.type === 'turn.completed') usage = recordOf(record.usage) ?? {}
    if (record.type === 'turn.failed') error ??= String(recordOf(record.error)?.message ?? 'turn failed')
    if (record.type === 'error') error ??= String(record.message ?? 'error')
  }
  return { answer, usage, error }
}

const failed = (reason: string): OneShotOutcome => ({ ok: false, kind: 'failed', reason })

/** The package's schema, parsed; `undefined` for text, or a schema that is not JSON (the CLI then says so). */
function parsedSchema(input: OneShotInput): unknown {
  if (input.output.kind !== 'schema') return undefined
  try {
    return JSON.parse(input.output.schema) as unknown
  } catch {
    return undefined
  }
}

/** The schema file's text: the strict form, or the text as it came when it is not JSON. */
function strictText(schema: string): string {
  try {
    return JSON.stringify(toStrictSchema(JSON.parse(schema) as unknown))
  } catch {
    return schema
  }
}

function classifyWith(input: OneShotInput): (raw: RawOutcome) => OneShotOutcome {
  return (raw) => {
    if (raw.aborted) return failed('stopped')
    if (raw.timedOut) return failed('codex gave no answer within its time')
    if (raw.spawnError !== undefined) return failed(`codex could not start (${(raw.spawnError as { code?: unknown }).code ?? 'error'})`)
    if (raw.truncated) return failed('codex answered more than the call reads: truncated, not read')
    const read = readLines(raw.stdout)
    const said = `${read.error ?? ''}\n${raw.stderr}`
    if (LIMIT_TEXT.test(said)) return { ok: false, kind: 'limit', reason: LIMIT_REASON }
    if (raw.code !== 0 && read.answer === undefined && AUTH_TEXT.test(said)) return { ok: false, kind: 'auth', reason: AUTH_REASON }
    if (read.error !== undefined || raw.code !== 0) return failed('codex failed')
    if (raw.stdinError !== undefined) return failed('codex did not read the prompt')
    if (read.answer === undefined) return failed('codex gave no answer')
    const usage: OneShotUsage = {
      inputTokens: count(read.usage?.input_tokens),
      cachedInputTokens: count(read.usage?.cached_input_tokens),
      outputTokens: count(read.usage?.output_tokens),
      // The caller measures the time; the CLI's JSON carries none.
      ms: 0,
      model: input.model,
    }
    if (input.output.kind === 'text') return { ok: true, value: read.answer, usage }
    try {
      // The `null` of a field the package's schema had as optional goes: its own check reads it as before.
      return { ok: true, value: dropOptionalNulls(JSON.parse(read.answer) as unknown, parsedSchema(input)), usage }
    } catch {
      return failed('codex answered something that is not JSON')
    }
  }
}

export interface CodexOneShotOptions {
  /** A `CODEX_HOME` of factotum's own (`oneshot-home.ts`), so the owner's global `AGENTS.md` stays out (I1). */
  readonly codexHome?: string
}

export function codexOneShot(input: OneShotInput, options: CodexOneShotOptions = {}): OneShotSpec {
  const files = [
    ...(input.systemFile === undefined ? [{ name: INSTRUCTIONS_FILE, content: instructionsFor(input) }] : []),
    // STRICT, as Codex's structured output demands (F3): every property required, the optional ones nullable.
    ...(input.output.kind === 'schema' ? [{ name: SCHEMA_FILE, content: strictText(input.output.schema) }] : []),
  ]
  return {
    files,
    args: (dir) => [
      'exec',
      '--json',
      // The call's own temporary folder is not a git repository (A8).
      '--skip-git-repo-check',
      '--ephemeral',
      '--ignore-user-config',
      '-s',
      'read-only',
      '-c',
      `approval_policy=${tomlString('never')}`,
      '-m',
      input.model,
      ...(input.effort === undefined ? [] : ['-c', `model_reasoning_effort=${tomlString(input.effort)}`]),
      '-c',
      `model_instructions_file=${tomlString(input.systemFile ?? `${dir}/${INSTRUCTIONS_FILE}`)}`,
      ...MINIMAL,
      ...(input.output.kind === 'schema' ? ['--output-schema', `${dir}/${SCHEMA_FILE}`] : []),
      '-',
    ],
    stdin: input.prompt,
    classify: classifyWith(input),
    ...(options.codexHome === undefined ? {} : { env: { CODEX_HOME: options.codexHome } }),
  }
}
