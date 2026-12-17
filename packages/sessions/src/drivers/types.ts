/**
 * The seam between factotum and the CLI that does the work (spec 2026-12-15-codex-como-motor, D1).
 *
 * One driver per host, chosen by the root config's `driver` (data in `@factotum/core`), resolved to
 * code by `driverFor` — the only switch. Everything that knows a CLI's flags, its stream or its gate
 * lives behind this interface; the engine, the runner and the packages ask it.
 *
 * MEMBERS ARRIVE WITH THEIR CONSUMER. Design D1 lists the whole interface; this file holds the part
 * something calls today. `normalize` (E2), `probe` (G3), the ask window (`hookWindowSeconds`,
 * `askMarginSeconds`, E5b) and `handoff` (G2) are added by the block that first reads them, so no
 * member exists that nothing exercises.
 */

import type { DriverName } from '@factotum/core'
import type { AgentExit, BuildArgsInput } from '../run.ts'
import type { TokenCount } from '../store.ts'
import type { EventInput } from '../types.ts'

/**
 * What a turn needs, whatever the CLI: Claude's input plus what Codex reads (block D). Each driver takes
 * its part; Claude's `buildArgs` ignores the rest. REQUIRED (`T | undefined`) like `model`: a caller that
 * forgot one would compile and quietly lose it.
 */
export interface SessionArgsInput extends BuildArgsInput {
  /** The daemon's base URL (`setup.hookUrl()`): Codex's MCP URL and the hook bridge's target. */
  readonly hookUrl: string
  /** The hub pointers as TEXT (Codex: `developer_instructions`, first turn only); Claude reads `contextPath`. */
  readonly contextText: string | undefined
  /** The CLI's own thread id, from the first turn (Codex: `exec resume <id>`). Claude: never. */
  readonly threadId: string | undefined
  /** The effort, already resolved for the driver; `undefined` for the owner's default. */
  readonly effort: string | undefined
}

/** One turn's process: argv, extra environment over `process.env`, and stdin when there is one. */
export interface SessionLaunch {
  readonly args: readonly string[]
  /** Merged over `process.env`. Empty with Claude: its spawn is exactly the one of before. */
  readonly env: Readonly<Record<string, string>>
  /** Written and closed when present; stdin stays `ignore` when absent. */
  readonly stdin?: string
}

/** A NEW one per process: it keeps per-turn state (tool names, dropped ids). */
export interface Translator {
  push(line: unknown): readonly EventInput[]
  /** The CLI's own thread id, once it has said it. Claude: never (the session id is ours). */
  threadId(): string | undefined
  /** The turn's tokens and the thread's new total, once the turn ended. Claude: never (none reported). */
  usage?(): TurnUsage | undefined
}

export interface TurnUsage {
  /** This turn alone. */
  readonly turn: TokenCount
  /** The thread's running total: `meta.threadUsage`, the next turn's starting point. */
  readonly thread: TokenCount
}

export interface GateFilesInput {
  /** The daemon's base URL, as `setup.hookUrl()` gives it. */
  readonly hookUrl: string
}

/** The per-session gate file the engine writes. Claude: the `--settings` JSON. Codex: none (all by `-c`). */
export interface GateFiles {
  readonly settings: string | undefined
}

export interface PreflightInput {
  /** The project's folder: where the CLI will run. */
  readonly cwd: string
}

// ---------------------------------------------------------------------------
// One-shot calls (design D6): titler, inbox, tasks, jobs
// ---------------------------------------------------------------------------

export type OneShotOutput = { readonly kind: 'schema'; readonly schema: string } | { readonly kind: 'text' }

export interface OneShotInput {
  readonly model: string
  readonly effort: string | undefined
  readonly prompt: string
  /** Claude keeps the titler's prompt in argv (stdin left closed) and every other one on stdin. */
  readonly promptVia: 'stdin' | 'argv'
  readonly output: OneShotOutput
  /** A fixed prefix already on disk (jobs' master CV); absent = none. */
  readonly systemFile?: string | undefined
}

/** A file the runner writes into the call's own temporary folder before spawning. */
export interface OneShotFile {
  readonly name: string
  readonly content: string
}

export interface OneShotSpec {
  /** Empty with Claude: no temporary folder, the call runs in the cwd it is given. */
  readonly files: readonly OneShotFile[]
  /** `dir` is where `files` were written (the given cwd when there are none). */
  args(dir: string): readonly string[]
  /** `undefined`: stdin is `ignore` (closed), as the titler needs. */
  readonly stdin: string | undefined
}

export interface Driver {
  readonly name: DriverName
  readonly bin: string
  /**
   * How `ask_owner` waits (D5c): Claude HOLDS the call until the owner answers (free while it waits);
   * Codex RELEASES it at once and gets the answer as a new turn (it re-runs the model while it waits, A7).
   */
  readonly asks: 'hold' | 'release'
  /** Argv, environment and stdin of one turn. Pure. */
  session(input: SessionArgsInput): SessionLaunch
  /** `threadUsage`: what the thread had used before this turn (Codex reports running totals, A7b). */
  translator(threadUsage?: TokenCount): Translator
  gateFiles(input: GateFilesInput): GateFiles
  oneShot(input: OneShotInput): OneShotSpec
  /**
   * Before a launch or a reply, what the gate needs and argv does not show (D4). Claude: ok. Codex: its
   * hooks must be trusted, or they would be skipped in silence and the session run with no gate (A6).
   */
  preflight(input: PreflightInput): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>
  /** A failed turn in the owner's words, when the driver recognises it (§11); `undefined` otherwise. */
  describeExit(exit: AgentExit): string | undefined
}
