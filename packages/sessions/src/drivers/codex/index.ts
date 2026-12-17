/**
 * The Codex driver (spec 2026-12-15-codex-como-motor). Built block by block:
 *
 * - D: turns (`session.ts`), the stream (`translate.ts`), the hooks' trust (`trust.ts`), failures.
 * - E: THE GATE (`gate.ts`, `gate-bridge.mjs`). Until it exists, `preflight` REFUSES every launch and
 *   reply: with no sandbox (P4, parity with Claude) the gate is the only control, and a Codex session
 *   without it would write anywhere unasked. Nothing here pretends otherwise.
 * - F: one-shot calls (`oneshot.ts`).
 */

import type { AgentExit } from '../../run.ts'
import type { Driver } from '../types.ts'
import { codexSession } from './session.ts'
import { CodexTranslator } from './translate.ts'

export const CODEX_BIN = 'codex'

/** What a launch says until the gate exists. */
export const NO_GATE_YET = 'Codex sessions are refused until factotum’s gate for Codex is built (spec block E): with no sandbox, the gate is the only control'

/**
 * A failed turn in the owner's words (design §11). Measured (A1): without a login, exit 1, stdout
 * empty and «Not logged in» on stderr. Not installed: the spawn's ENOENT, which `runAgent` puts first.
 */
export function describeCodexExit(exit: AgentExit): string | undefined {
  if (/ENOENT/.test(exit.stderr) && /spawn/.test(exit.stderr)) return 'Codex is not installed on this host: no `codex` on its PATH'
  if (/not logged in/i.test(exit.stderr)) return 'Codex has no session on this host: run `codex login`'
  return undefined
}

export const codexDriver: Driver = Object.freeze<Driver>({
  name: 'codex',
  bin: CODEX_BIN,
  // Waiting in the call re-runs the model about once a minute (§M A7): the call returns, the answer resumes.
  asks: 'release',
  // The gate's `-c` flags (hooks and their trust) arrive with block E; until then none, and `preflight`
  // refuses, so these args never run.
  session: (input) => codexSession(input, []),
  translator: (threadUsage) => new CodexTranslator(threadUsage),
  // Codex's gate goes entirely by `-c`: no file (D5).
  gateFiles: () => ({ settings: undefined }),
  oneShot: () => {
    throw new Error('Codex one-shot calls arrive in spec block F')
  },
  preflight: async () => ({ ok: false, reason: NO_GATE_YET }) as const,
  describeExit: describeCodexExit,
})
