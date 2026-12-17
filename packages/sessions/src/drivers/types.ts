/**
 * The seam between factotum and the CLI that does the work (spec 2026-12-15-codex-como-motor, D1).
 *
 * One driver per host, chosen by the root config's `driver` (data in `@factotum/core`), resolved to
 * code by `driverFor` — the only switch. Everything that knows a CLI's flags, its stream or its gate
 * lives behind this interface; the engine, the runner and the packages ask it.
 *
 * MEMBERS ARRIVE WITH THEIR CONSUMER. Design D1 lists the whole interface; this file holds the part
 * something calls today. `preflight` (D4), `normalize` (E2), `probe` (G3), the ask window
 * (`hookWindowSeconds`, `askMarginSeconds`, E5b), `asks` (D4b) and `handoff` (G2) are added by the
 * block that first reads them, so no member exists that nothing exercises.
 */

import type { DriverName } from '@factotum/core'
import type { BuildArgsInput } from '../run.ts'
import type { EventInput } from '../types.ts'

/** What a turn needs, whatever the CLI. Today it is Claude's input; Codex widens it in block D. */
export type SessionArgsInput = BuildArgsInput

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
}

export interface GateFilesInput {
  /** The daemon's base URL, as `setup.hookUrl()` gives it. */
  readonly hookUrl: string
}

/** The per-session gate file the engine writes. Claude: the `--settings` JSON. */
export interface GateFiles {
  readonly settings: string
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
  /** Argv, environment and stdin of one turn. Pure. */
  session(input: SessionArgsInput): SessionLaunch
  translator(): Translator
  gateFiles(input: GateFilesInput): GateFiles
  oneShot(input: OneShotInput): OneShotSpec
}
