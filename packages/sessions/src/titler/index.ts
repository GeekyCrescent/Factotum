/**
 * The titler: names a new conversation from its first message, once, in the background (spec
 * 2026-09-30, D4, D5).
 *
 * THE SIGNATURE IS THE GUARDRAIL. It is handed ONE function that writes — not the store, not the
 * locks, not the site. So it cannot take a lock, append an event or touch a project's folder,
 * whoever edits it next and whatever they forget.
 *
 * NOTHING HERE THROWS, OUTWARD OR INTO A TIMER. `start` runs right after `launch` has handed a live
 * session over, so an exception would turn a started conversation into a failed request. And the
 * kernel calls a timer's callback bare (`registry.ts:95-96`), so one thrown in there is an uncaught
 * exception that takes the daemon down. Every path ends in a log line instead.
 *
 * AND NOTHING RETRIES. A conversation that meets a full quota keeps its first line for good; the
 * owner can rename it. That is a decision, not an omission (requirements, assumption 3).
 *
 * NOT `runAgent` (D4): that one translates stream-json into the log, and leaves a process group the
 * next boot reconciles through `agentPid`. A title has no log and no meta of its own, and a stray
 * titler holds no lock.
 */

import type { DriverChoice, Logger, Timers } from '@factotum/core'
import { claudeDriver } from '../drivers/claude/index.ts'
import { runOneShotCall } from '../drivers/oneshot-call.ts'
import { startOneShot, type OneShotRun, type RawOutcome } from '../drivers/oneshot-run.ts'
import type { SessionMeta } from '../store.ts'
import type { TitlesConfig } from '../types.ts'
import { buildTitlerArgs } from './args.ts'
import { extractTitle } from './extract.ts'
import { buildTitlePrompt } from './prompt.ts'

/** Measured at about 5 s with Haiku (spec §0.7, tasks §M): six times that is a titler that is stuck. */
export const TITLER_TIMEOUT_MS = 30_000

/** A title is a few words: more than this on stdout is not a title, and is not kept. */
const STDOUT_MAX = 8 * 1024
/** Enough stderr to say what went wrong, never a second log. */
const STDERR_MAX = 300

export interface TitlerDeps {
  readonly config: TitlesConfig
  /** `<stateDir>/titler`: empty, and never a project's folder (criterion 19). */
  readonly cwd: string
  /** The kernel's, never the global `setTimeout` (CLAUDE.md §6). */
  readonly timers: Timers
  readonly log: Logger
  /** Writes the title if there is none yet. `undefined`: the conversation is gone. */
  readonly write: (sessionId: string, title: string) => Promise<SessionMeta | undefined>
  /** The seam the engine already has for tests. Never from the configuration. */
  readonly bin?: string
  /** A test cannot wait thirty seconds. */
  readonly timeoutMs?: number
  /**
   * The host's driver (spec 2026-12-15-codex-como-motor, D6). Codex: the shared call with the minimal prompt,
   * its text read the same way. Absent or Claude: the path below, unchanged.
   */
  readonly driver?: DriverChoice
}

export interface Titler {
  /** Synchronous, returns nothing, and never throws (guardrail 6). */
  readonly start: (sessionId: string, text: string) => void
  /** Kills whatever is in flight; afterwards nothing is written. Never throws. */
  readonly stop: () => void
}

/** `killGroup` without the throw, for the mail digest and anything else that imported it from here. */
export { killQuietly } from '../run.ts'

export function createTitler(deps: TitlerDeps): Titler {
  const { config, log } = deps
  const timeoutMs = deps.timeoutMs ?? TITLER_TIMEOUT_MS
  /** What `stop` kills: a Claude run, or a Codex call's abort. */
  const inFlight = new Set<Pick<OneShotRun, 'kill'>>()
  let stopped = false

  /** The title, written: the end both drivers share. */
  async function writeTitle(sessionId: string, startedAt: number, answer: string): Promise<void> {
    const title = extractTitle(answer)
    if (title === null) {
      log.info(`no title for session ${sessionId}: its first message does not say what it is about`)
      return
    }
    const written = await deps.write(sessionId, title)
    if (written === undefined) {
      log.info(`session ${sessionId} was deleted before its title`)
      return
    }
    // The happy path leaves its line, and it is not decoration: it is how the time is measured in
    // production (criterion 2). The title, never the prompt (guardrail 8).
    log.info(`session ${sessionId} titled in ${Date.now() - startedAt} ms: ${title}`)
  }

  /** On Codex: the shared call (its own temporary folder, removed), aborted by `stop`. Never throws. */
  function runOnCodex(sessionId: string, text: string, driver: DriverChoice): void {
    const startedAt = Date.now()
    const abort = new AbortController()
    const flight = { kill: () => abort.abort() }
    inFlight.add(flight)
    void runOneShotCall(
      driver,
      { model: config.model, effort: config.effort, prompt: buildTitlePrompt(text), promptVia: 'argv', output: { kind: 'text' } },
      { cwd: deps.cwd, timers: deps.timers, timeoutMs, signal: abort.signal, log, ...(deps.bin === undefined ? {} : { bin: deps.bin }) },
    )
      .then(async (outcome) => {
        inFlight.delete(flight)
        if (stopped) return
        if (!outcome.ok) {
          log.warn(`titler failed with ${outcome.reason} (session ${sessionId})`)
          return
        }
        await writeTitle(sessionId, startedAt, typeof outcome.value === 'string' ? outcome.value : '')
      })
      .catch((error: unknown) =>
        log.warn(`titler could not finish session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`),
      )
  }

  /** What one run came to, decided ONCE per process. */
  async function conclude(
    sessionId: string,
    startedAt: number,
    outcome: RawOutcome,
  ): Promise<void> {
    if (stopped) return
    if (outcome.timedOut) {
      log.warn(`titler gave up after ${Math.round(timeoutMs / 1000)} s (session ${sessionId})`)
      return
    }
    if (outcome.spawnError !== undefined || outcome.code !== 0) {
      const why = outcome.spawnError?.message ?? `code ${outcome.code}`
      log.warn(`titler failed with ${why} (session ${sessionId}): ${outcome.stderr.trim().slice(0, STDERR_MAX)}`)
      return
    }
    await writeTitle(sessionId, startedAt, outcome.stdout)
  }

  function run(sessionId: string, text: string): void {
    if (deps.driver?.name === 'codex') return runOnCodex(sessionId, text, deps.driver)
    const startedAt = Date.now()
    const args = buildTitlerArgs({ prompt: buildTitlePrompt(text), model: config.model, effort: config.effort })
    // Through the shared runner (design D6). stdin CLOSED (`stdin: undefined`): left open, the CLI waits
    // three seconds for it (spec §0.7). Its own group, so the timeout kills the whole of it — SIGTERM
    // only, no grace: a stuck titler costs nothing but its process. `startOneShot` THROWS when `spawn`
    // does, and `start` below logs it.
    const flight = startOneShot(
      { files: [], args: () => args, stdin: undefined },
      {
        bin: deps.bin ?? claudeDriver.bin,
        cwd: deps.cwd,
        timers: deps.timers,
        timeoutMs,
        stdoutMax: STDOUT_MAX,
        stderr: { keep: 'head', max: STDERR_MAX * 2 },
      },
    )
    inFlight.add(flight)
    // ONE DECISION PER PROCESS: the runner settles once, whether `error`, `close` or both arrive.
    void flight.done
      .then(async (outcome) => {
        inFlight.delete(flight)
        await conclude(sessionId, startedAt, outcome)
      })
      .catch((error: unknown) =>
        log.warn(`titler could not finish session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`),
      )
  }

  return {
    start: (sessionId, text) => {
      try {
        if (!config.enabled || stopped || text.trim() === '') return
        run(sessionId, text)
      } catch (error) {
        // `spawn` itself can throw — a NUL in an argument does (spec §0.5). The conversation is
        // already running; it simply keeps its first line.
        log.warn(`titler could not start for session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    },

    stop: () => {
      try {
        stopped = true
        for (const flight of inFlight) flight.kill()
        inFlight.clear()
      } catch (error) {
        log.warn(`titler did not stop cleanly: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
  }
}
