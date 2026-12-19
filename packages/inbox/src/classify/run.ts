/**
 * Classifying one batch: spawn `claude`, write the prompt to stdin, wait, parse (spec 2026-10-05, D6).
 *
 * THE TITLER'S PATTERN (`packages/sessions/src/titler/index.ts`), not `runAgent`: no session log, no
 * meta, no lock. Its own process group, a timeout on the kernel's clock that kills the group, and ONE
 * decision per process.
 *
 * WITH ONE DIFFERENCE THAT MATTERS: the titler leaves stdin closed, and this writes 160 KB into it. A
 * `claude` that exits without reading it makes the write fail with EPIPE, and an `error` on a stream
 * with no listener ends the daemon. So the listener is on `child.stdin` BEFORE the first byte is
 * written (criterion 11b, guardrail 8).
 *
 * NOTHING THROWS OUT OF HERE: every path is `{ ok: false, reason }`. And no reason carries a word of
 * the prompt — reasons end up in the log and in the digest file (criterion 27).
 */

import type { DriverChoice, Timers } from '@factotum/core'
import { driverFor, runOneShot, runOneShotCall, type RawOutcome } from '@factotum/sessions'
import { buildDigestArgs } from './args.ts'
import { buildBatchPrompt, type PromptMail } from './prompt.ts'
import { BATCH_JSON_SCHEMA, verdictSchema, type Verdict } from './schema.ts'

/** A batch of 40 took 26–38 s in A2 (tasks §M). Five times that is a batch that is stuck. */
export const BATCH_TIMEOUT_MS = 3 * 60_000
/**
 * After SIGTERM, how long the group gets before SIGKILL. The batch settles only on `close`: a group
 * that ignored SIGTERM would leave the run `running` for good, and `stop()` waiting on it.
 */
export const KILL_GRACE_MS = 5_000
/** The CLI's answer for 40 mails is a few KB; past this it is not an answer. */
const STDOUT_MAX = 1024 * 1024
/** Enough of stderr to say why the CLI refused, never a second log. */
const STDERR_MAX = 200

export interface BatchUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  /** Absent with Codex on Plus: no cost per call (spec 2026-12-15, D6). Never shown as «$0». */
  readonly costUsd?: number
  readonly ms: number
  readonly model: string | undefined
}

export type BatchResult =
  | { readonly ok: true; readonly verdicts: ReadonlyMap<string, Verdict>; readonly usage: BatchUsage }
  | { readonly ok: false; readonly reason: string }

export interface BatchInput {
  readonly mails: readonly PromptMail[]
  readonly today: string
  readonly model: string
  readonly effort: string | undefined
  /** `<stateDir>/run`: empty, and nobody's project. */
  readonly cwd: string
  /** The run's global cap: on abort, the group is killed (criterion 20). */
  readonly signal: AbortSignal
  readonly timers: Timers
  /** The seam for `fake-claude`. Never from the configuration. */
  readonly bin?: string
  /** A test cannot wait three minutes. */
  readonly timeoutMs?: number
  /** The host's driver (spec 2026-12-15, D6). Codex: the shared call. Absent or Claude: the path below, unchanged. */
  readonly driver?: DriverChoice
}

/** On Codex: the shared call with the minimal prompt; its items read PER ITEM, as Claude's are. */
async function classifyOnCodex(input: BatchInput, driver: DriverChoice, timeoutMs: number): Promise<BatchResult> {
  const outcome = await runOneShotCall(
    driver,
    {
      model: input.model,
      effort: input.effort,
      prompt: buildBatchPrompt({ mails: input.mails, today: input.today }),
      promptVia: 'stdin',
      output: { kind: 'schema', schema: BATCH_JSON_SCHEMA },
    },
    { cwd: input.cwd, timers: input.timers, timeoutMs, signal: input.signal, ...(input.bin === undefined ? {} : { bin: input.bin }) },
  )
  if (!outcome.ok) return { ok: false, reason: outcome.reason }
  const items = (outcome.value as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return { ok: false, reason: 'codex answered without the structured output' }
  const { inputTokens, outputTokens, ms, model } = outcome.usage
  return { ok: true, verdicts: verdictsOf(items, input), usage: { inputTokens, outputTokens, ms, model } }
}

export async function classifyBatch(input: BatchInput): Promise<BatchResult> {
  const timeoutMs = input.timeoutMs ?? BATCH_TIMEOUT_MS
  if (input.driver?.name === 'codex') return await classifyOnCodex(input, input.driver, timeoutMs)
  // Through the shared runner (`@factotum/sessions`, design D6): its own group, the timeout on the
  // kernel's clock and SIGKILL after a grace, one decision per process, and stdin's listener BEFORE the
  // first byte (criterion 11b). Only the start of stderr is kept, for a refusal.
  const outcome = await runOneShot(
    {
      files: [],
      args: () => buildDigestArgs({ model: input.model, effort: input.effort, schema: BATCH_JSON_SCHEMA }),
      stdin: buildBatchPrompt({ mails: input.mails, today: input.today }),
    },
    {
      // The binary is the driver's to name (criterion 22); this path only runs on Claude.
      bin: input.bin ?? driverFor({ name: 'claude' }).bin,
      cwd: input.cwd,
      timers: input.timers,
      timeoutMs,
      stdoutMax: STDOUT_MAX,
      stderr: { keep: 'head', max: STDERR_MAX },
      killGraceMs: KILL_GRACE_MS,
      signal: input.signal,
    },
  )
  return conclude(outcome, input, timeoutMs)
}

function conclude(outcome: RawOutcome, input: BatchInput, timeoutMs: number): BatchResult {
  if (outcome.aborted) return { ok: false, reason: 'stopped' }
  if (outcome.timedOut) return { ok: false, reason: `claude gave no answer within ${Math.round(timeoutMs / 1000)} s` }
  if (outcome.spawnError !== undefined) return { ok: false, reason: `claude could not start: ${outcome.spawnError.message}` }
  if (outcome.stdinError !== undefined) {
    return { ok: false, reason: `claude did not read the prompt (${codeOf(outcome.stdinError)})` }
  }
  if (outcome.code !== 0) {
    // The CLI's own complaint about its arguments (measured: a schema it refuses). It does not quote
    // the prompt, which it has not read by then; and it is cut to one line.
    const said = outcome.stderr.trim().split('\n')[0]?.slice(0, STDERR_MAX) ?? ''
    return { ok: false, reason: `claude exited with code ${outcome.code}${said === '' ? '' : `: ${said}`}` }
  }

  let parsed: CliResult
  try {
    parsed = JSON.parse(outcome.stdout) as CliResult
  } catch {
    return { ok: false, reason: 'claude answered something that is not JSON' }
  }
  if (parsed.is_error === true || parsed.subtype !== 'success') {
    return { ok: false, reason: `claude failed: ${String(parsed.api_error_status ?? parsed.subtype ?? 'unknown')}` }
  }
  const items = parsed.structured_output?.items
  if (!Array.isArray(items)) return { ok: false, reason: 'claude answered without the structured output' }
  return { ok: true, verdicts: verdictsOf(items, input), usage: usageOf(parsed) }
}

/**
 * PER ITEM: one `why` over its limit leaves that ONE mail unclassified, not the forty (criterion 12). An id
 * that was not in the batch is ignored. The same for both drivers.
 */
function verdictsOf(items: readonly unknown[], input: BatchInput): ReadonlyMap<string, Verdict> {
  const wanted = new Set(input.mails.map((mail) => mail.id))
  const verdicts = new Map<string, Verdict>()
  for (const item of items) {
    const checked = verdictSchema.safeParse(item)
    if (!checked.success || !wanted.has(checked.data.id)) continue
    const { id, ...verdict } = checked.data
    verdicts.set(id, verdict)
  }
  return verdicts
}

interface CliResult {
  readonly subtype?: string
  readonly is_error?: boolean
  readonly api_error_status?: unknown
  readonly structured_output?: { readonly items?: unknown }
  readonly total_cost_usd?: number
  readonly duration_ms?: number
  readonly usage?: {
    readonly input_tokens?: number
    readonly cache_creation_input_tokens?: number
    readonly cache_read_input_tokens?: number
    readonly output_tokens?: number
  }
  readonly modelUsage?: Readonly<Record<string, unknown>>
}

function usageOf(parsed: CliResult): BatchUsage {
  const usage = parsed.usage ?? {}
  return {
    inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: usage.output_tokens ?? 0,
    costUsd: parsed.total_cost_usd ?? 0,
    ms: parsed.duration_ms ?? 0,
    model: Object.keys(parsed.modelUsage ?? {})[0],
  }
}

function codeOf(error: Error): string {
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : error.message
}
