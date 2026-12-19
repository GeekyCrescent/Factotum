/**
 * One run of `claude` with no conversation: spawn, prompt by stdin, wait, validate (design D5).
 *
 * THE INBOX'S PATTERN (`packages/inbox/src/classify/run.ts`), generic over the output: its own
 * process group, a timeout on the kernel's clock that kills the group (and SIGKILL after a grace),
 * ONE decision per process, and the listener on `child.stdin` BEFORE the first byte is written — a
 * `claude` that exits without reading would otherwise end the daemon with an EPIPE.
 *
 * NOTHING THROWS OUT OF HERE: every path is `{ ok: false, reason }`. `conclude` runs inside the
 * child's `close` handler, where a throw would end the daemon, so the CLI's JSON is SHAPED before a
 * field is read: valid JSON that is not an object is a failure, a number that is not one counts as 0.
 *
 * NO REASON CARRIES A WORD OF THE PROMPT, OF THE ANSWER OR OF STDERR — reasons end up in the log
 * (criterion 41), and what the CLI prints on stderr is not ours to vouch for.
 */

import type { DriverChoice, Timers } from '@factotum/core'
import { driverFor, runOneShot, runOneShotCall, type RawOutcome } from '@factotum/sessions'
import type { z } from 'zod'
import { buildClaudeArgs } from './args.ts'

/** After SIGTERM, how long the group gets before SIGKILL: a run settles only on `close`. */
export const KILL_GRACE_MS = 5_000
/** A card or seven suggestions are a few KB; past this it is not an answer (design D5). */
const STDOUT_MAX = 256 * 1024
/** Stderr is drained, never kept: a full pipe would block the child, and its text never reaches a reason. */

export interface RunUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  /** Absent with Codex on Plus: there is no cost per call (spec 2026-12-15, D6). Never logged as «$0». */
  readonly costUsd?: number
  readonly ms: number
  readonly model: string | undefined
}

/** `, $0.0123` for the log line, or nothing when the driver reports no cost. */
export const costOf = (usage: RunUsage): string => (usage.costUsd === undefined ? '' : `, $${usage.costUsd.toFixed(4)}`)

export type RunResult<T> = { readonly ok: true; readonly value: T; readonly usage: RunUsage } | { readonly ok: false; readonly reason: string }

export interface RunInput<T> {
  readonly prompt: string
  /** The draft-07 JSON Schema handed to `--json-schema`. */
  readonly jsonSchema: string
  /** What the structured output must pass, here, whatever the CLI promised. */
  readonly output: z.ZodType<T>
  readonly model: string
  readonly effort: string | undefined
  /** `<stateDir>/run`: empty, and nobody's project. */
  readonly cwd: string
  readonly timers: Timers
  /** `stop()` aborts it: the group is killed. */
  readonly signal: AbortSignal
  readonly timeoutMs: number
  /** The seam for `fake-claude`. Never from the configuration. */
  readonly bin?: string
  /**
   * The host's driver (spec 2026-12-15-codex-como-motor, D6). Codex: the call goes through `runOneShotCall`
   * with the minimal prompt. Absent or Claude: the path below, unchanged.
   */
  readonly driver?: DriverChoice
}

/** On Codex: the shared call, its value checked here against the same schema, the reasons in our words. */
async function runCodex<T>(input: RunInput<T>, driver: DriverChoice): Promise<RunResult<T>> {
  const outcome = await runOneShotCall(
    driver,
    { model: input.model, effort: input.effort, prompt: input.prompt, promptVia: 'stdin', output: { kind: 'schema', schema: input.jsonSchema } },
    { cwd: input.cwd, timers: input.timers, timeoutMs: input.timeoutMs, signal: input.signal, ...(input.bin === undefined ? {} : { bin: input.bin }) },
  )
  if (!outcome.ok) return { ok: false, reason: outcome.reason }
  const checked = input.output.safeParse(outcome.value)
  if (!checked.success) return { ok: false, reason: 'codex answered outside the schema' }
  const { inputTokens, outputTokens, ms, model } = outcome.usage
  return { ok: true, value: checked.data, usage: { inputTokens, outputTokens, ms, model } }
}

/** One call, on the host's driver: `runClaude` keeps its name, and Claude its path, byte for byte. */
export async function runClaude<T>(input: RunInput<T>): Promise<RunResult<T>> {
  if (input.driver?.name === 'codex') return await runCodex(input, input.driver)
  // Through the shared runner (`@factotum/sessions`, design D6): its own group, the timeout on the
  // kernel's clock, SIGKILL after a grace, one decision per process, stdin's listener before the first
  // byte. Stderr is drained and dropped: its text never reaches a reason.
  const outcome = await runOneShot(
    { files: [], args: () => buildClaudeArgs({ model: input.model, effort: input.effort, schema: input.jsonSchema }), stdin: input.prompt },
    {
      // The binary is the driver's to name (criterion 22); this path only runs on Claude.
      bin: input.bin ?? driverFor({ name: 'claude' }).bin,
      cwd: input.cwd,
      timers: input.timers,
      timeoutMs: input.timeoutMs,
      stdoutMax: STDOUT_MAX,
      stderr: 'drop',
      killGraceMs: KILL_GRACE_MS,
      signal: input.signal,
    },
  )
  return conclude(outcome, input)
}

function conclude<T>(outcome: RawOutcome, input: RunInput<T>): RunResult<T> {
  if (outcome.aborted) return { ok: false, reason: 'stopped' }
  if (outcome.timedOut) return { ok: false, reason: `claude gave no answer within ${Math.round(input.timeoutMs / 1000)} s` }
  if (outcome.spawnError !== undefined) return { ok: false, reason: `claude could not start: ${outcome.spawnError.message}` }
  if (outcome.stdinError !== undefined) return { ok: false, reason: `claude did not read the prompt (${codeOf(outcome.stdinError)})` }
  if (outcome.code !== 0) return { ok: false, reason: `claude exited with code ${outcome.code}` }

  let json: unknown
  try {
    json = JSON.parse(outcome.stdout)
  } catch {
    return { ok: false, reason: 'claude answered something that is not JSON' }
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return { ok: false, reason: 'claude answered something that is not a result' }
  }
  const parsed = json as CliResult
  if (parsed.is_error === true || parsed.subtype !== 'success') {
    return { ok: false, reason: `claude failed: ${statusOf(parsed.api_error_status ?? parsed.subtype)}` }
  }
  const checked = input.output.safeParse(parsed.structured_output)
  if (!checked.success) return { ok: false, reason: 'claude answered outside the schema' }
  return { ok: true, value: checked.data, usage: usageOf(parsed) }
}

/** What the CLI writes, as far as it is read — every field `unknown`, read only through the helpers below. */
interface CliResult {
  readonly subtype?: unknown
  readonly is_error?: unknown
  readonly api_error_status?: unknown
  readonly structured_output?: unknown
  readonly total_cost_usd?: unknown
  readonly duration_ms?: unknown
  readonly usage?: unknown
  readonly modelUsage?: unknown
}

/** A finite number, or 0: the usage is for the log, and a log line must never throw. */
function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** A status for a reason: a number or a short word, never free text of the CLI's. */
function statusOf(value: unknown): string {
  if (typeof value === 'number') return String(value)
  return typeof value === 'string' && /^[a-z_]{1,40}$/.test(value) ? value : 'unknown'
}

function usageOf(parsed: CliResult): RunUsage {
  const usage = (typeof parsed.usage === 'object' && parsed.usage !== null ? parsed.usage : {}) as Readonly<Record<string, unknown>>
  const models = typeof parsed.modelUsage === 'object' && parsed.modelUsage !== null ? Object.keys(parsed.modelUsage) : []
  return {
    inputTokens: numberOf(usage.input_tokens) + numberOf(usage.cache_creation_input_tokens) + numberOf(usage.cache_read_input_tokens),
    outputTokens: numberOf(usage.output_tokens),
    costUsd: numberOf(parsed.total_cost_usd),
    ms: numberOf(parsed.duration_ms),
    model: models[0],
  }
}

function codeOf(error: Error): string {
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : error.message
}
