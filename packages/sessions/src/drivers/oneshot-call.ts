/**
 * One call with no conversation, ON THE HOST'S DRIVER (spec 2026-12-15-codex-como-motor, D6): the model and
 * effort resolved for it, its spec (`driver.oneShot`), the shared runner (`runOneShot`), and the spec's own
 * reading of the outcome (`classify`). Never throws.
 *
 * Used by the four packages when the host runs CODEX. With Claude each package keeps its own path, byte for
 * byte (block B): Claude's spec has no `classify`, and asking this for one is a programming error.
 */

import type { DriverChoice, Logger, Timers } from '@factotum/core'
import { driverFor } from './index.ts'
import { resolveEffort, resolveModel } from './models.ts'
import { runOneShot } from './oneshot-run.ts'
import type { OneShotInput, OneShotOutcome } from './types.ts'

/** Codex's JSONL carries the commentary too: a CV is tens of KB, its lines a few more. */
const STDOUT_MAX = 4 * 1024 * 1024
const KILL_GRACE_MS = 5_000
const SETTLE_GRACE_MS = 2_000

export interface OneShotCallOptions {
  /** The package's `<stateDir>/run`: the call's own temporary folder goes under it, and is removed. */
  readonly cwd: string
  readonly timers: Timers
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  /** The tests' fake CLI. Never from the configuration; `driver.bin` without it. */
  readonly bin?: string
  /** A SIGKILL that failed for a reason other than ESRCH. */
  readonly onKillError?: (code: string) => void
  /**
   * Where a failure says what its reason may not: the CLI's own error line, cut and cleaned (F3: «codex failed»
   * alone could not be debugged). The reason itself never carries it (criterion 41).
   */
  readonly log?: Logger
}

const DETAIL_CHARS = 200

/** The CLI's error, for the log only: the last `error`/`turn.failed` message, else stderr's end, cleaned. */
function detailOf(stdout: string, stderr: string): string {
  let said: string | undefined
  for (const line of stdout.split('\n')) {
    const match = /"message":"((?:[^"\\]|\\.)*)"/.exec(line)
    if (match !== null && /"type":"(error|turn\.failed)"/.test(line)) said = match[1]
  }
  const text = (said ?? stderr).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  return text === '' ? '(nothing said)' : text.slice(-DETAIL_CHARS)
}

export async function runOneShotCall(choice: DriverChoice, input: OneShotInput, options: OneShotCallOptions): Promise<OneShotOutcome> {
  const driver = driverFor(choice)
  const model = resolveModel(choice, input.model)
  if (!model.ok) return { ok: false, kind: 'failed', reason: model.reason }
  const effort = resolveEffort(choice, input.effort)
  if (!effort.ok) return { ok: false, kind: 'failed', reason: effort.reason }
  let spec: ReturnType<typeof driver.oneShot>
  try {
    spec = driver.oneShot({ ...input, model: model.model, effort: effort.effort }, { cwd: options.cwd })
  } catch (error) {
    // Codex's own home could not be made (I1): the call does not run rather than load the owner's rules.
    const reason = error instanceof Error ? error.message : String(error)
    options.log?.warn(`${driver.name} one-shot call not started: ${reason}`)
    return { ok: false, kind: 'failed', reason }
  }
  if (spec.classify === undefined) throw new Error(`${driver.name} one-shot calls are read by their own package`)
  const startedAt = Date.now()
  const raw = await runOneShot(spec, {
    bin: options.bin ?? driver.bin,
    cwd: options.cwd,
    timers: options.timers,
    timeoutMs: options.timeoutMs,
    stdoutMax: STDOUT_MAX,
    stderr: { keep: 'tail', max: 2_000 },
    killGraceMs: KILL_GRACE_MS,
    settleGraceMs: SETTLE_GRACE_MS,
    ...(options.onKillError === undefined ? {} : { onKillError: options.onKillError }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  const outcome = spec.classify(raw)
  if (!outcome.ok) options.log?.warn(`${driver.name} one-shot call failed (${outcome.reason}): ${detailOf(raw.stdout, raw.stderr)}`)
  return outcome.ok ? { ...outcome, usage: { ...outcome.usage, ms: Date.now() - startedAt } } : outcome
}
