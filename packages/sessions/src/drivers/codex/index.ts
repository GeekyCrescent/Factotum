/**
 * The Codex driver (spec 2026-12-15-codex-como-motor).
 *
 * THE GATE BEFORE EVERY TURN. `preflight` declares factotum's hooks (`gate.ts`), gets their trust hashes from
 * `codex app-server` and checks they come back `trusted` (`trust.ts`): an untrusted hook is skipped in
 * silence (A6), and with no sandbox (P4) the gate is the only control. Anything short of that and the turn
 * does not start. The flags it returns ride the turn's argv (`SessionArgsInput.gate`).
 */

import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AgentExit } from '../../run.ts'
import type { Driver, PreflightResult } from '../types.ts'
import { bridgePath, GATE_HOOKS, gateFlags, HOOK_WINDOW_SECONDS } from './gate.ts'
import { codexOneShot } from './oneshot.ts'
import { AUTH_FILE, ensureCodexHome } from './codex-home.ts'
import { codexSession } from './session.ts'
import { CodexTranslator } from './translate.ts'
import { askHooksList, createTrust } from './trust.ts'

export const CODEX_BIN = 'codex'
/** How long `app-server` gets to answer `hooks/list`: it starts in about a second. */
const TRUST_TIMEOUT_MS = 20_000
const VERSION_TIMEOUT_MS = 10_000
export const NOT_INSTALLED = 'Codex is not installed on this host: no `codex` on its PATH'
/** The homes factotum gives Codex, inside a module's own folder (`codex-home.ts`). */
export const TRUST_HOME = 'codex-trust-home'
export const ONESHOT_HOME = 'codex-home'

/**
 * A failed turn in the owner's words (design §11). Measured (A1): without a login, exit 1, stdout
 * empty and «Not logged in» on stderr. Not installed: the spawn's ENOENT, which `runAgent` puts first.
 */
export function describeCodexExit(exit: AgentExit): string | undefined {
  if (/ENOENT/.test(exit.stderr) && /spawn/.test(exit.stderr)) return NOT_INSTALLED
  if (/not logged in/i.test(exit.stderr)) return 'Codex has no session on this host: run `codex login`'
  return undefined
}

function versionOf(bin: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(bin, ['--version'], { timeout: VERSION_TIMEOUT_MS }, (error, stdout) => resolve(error === null ? stdout.trim() : undefined))
  })
}

export interface CodexDriverOptions {
  readonly bin: string
  /** This daemon's `node`: the bridge runs with it, not with whatever `node` the PATH finds. */
  readonly node: string
  readonly bridge: string
}

export function createCodexDriver(options: CodexDriverOptions): Driver {
  // The trust check asks `app-server` with an EMPTY home of factotum's own: the hash does not depend on it (A6),
  // and the owner's `~/.codex` is never read for this, let alone written (guardrail 10).
  const trust = createTrust((flags, codexHome) => askHooksList(flags, { bin: options.bin, cwd: codexHome, codexHome, timeoutMs: TRUST_TIMEOUT_MS }))
  const flags = gateFlags(options.node, options.bridge)
  // The owner's login, for one-shot homes: their `CODEX_HOME`, read on every call as Codex itself would, absolute
  // (a relative one would link to nowhere from the home).
  const ownerAuth = (): string => join(resolve(process.env['CODEX_HOME'] ?? join(homedir(), '.codex')), AUTH_FILE)

  async function preflight(input: { readonly stateDir: string }): Promise<PreflightResult> {
    const version = await versionOf(options.bin)
    if (version === undefined) return { ok: false, reason: NOT_INSTALLED }
    const home = ensureCodexHome({ dir: join(input.stateDir, TRUST_HOME), now: Date.now })
    if (!home.ok) return { ok: false, reason: `Codex's gate could not be checked: ${home.reason}` }
    const trusted = await trust(version, flags, GATE_HOOKS, home.path)
    if (!trusted.ok) return { ok: false, reason: `Codex does not trust factotum's gate, so the session would run without it: ${trusted.reason}` }
    return { ok: true, gate: [...flags, ...trusted.flags] }
  }

  return Object.freeze<Driver>({
    name: 'codex',
    bin: options.bin,
    // Waiting in the call re-runs the model about once a minute (§M A7): the call returns, the answer resumes.
    asks: 'release',
    hookWindowSeconds: HOOK_WINDOW_SECONDS,
    // The bridge gives up at W − 30 s; the daemon answers before it (D5, table).
    askMarginSeconds: 60,
    session: (input) => codexSession(input, input.gate),
    translator: (threadUsage) => new CodexTranslator(threadUsage),
    // Codex's gate goes entirely by `-c`: no file (D5).
    gateFiles: () => ({ settings: undefined }),
    // THROWS when the call cannot have its own home: it must not run with the owner's (`runOneShotCall` says why).
    oneShot: (input, where) => {
      if (where === undefined) throw new Error('a codex one-shot call needs its folder, to keep its own home there')
      const home = ensureCodexHome({ dir: join(where.cwd, ONESHOT_HOME), ownerAuth: ownerAuth(), now: Date.now })
      if (!home.ok) throw new Error(home.reason)
      return codexOneShot(input, { codexHome: home.path })
    },
    preflight,
    describeExit: describeCodexExit,
  })
}

export const codexDriver: Driver = createCodexDriver({ bin: CODEX_BIN, node: process.execPath, bridge: bridgePath() })
