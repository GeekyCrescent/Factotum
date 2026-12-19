/**
 * Codex's gate, declared per invocation (spec 2026-12-15-codex-como-motor, D5; measured in tasks §M A3–A6).
 *
 * Two `command` hooks, by `-c hooks={…}` — never in `~/.codex/config.toml` (guardrail 10):
 * - `PreToolUse`, matcher `*`, timeout `W`, and `onFailure="block"`: by default Codex FAILS OPEN (timeout,
 *   exit 1, exit 2 without stderr and a killed hook all let a patch through, A5); with it, all of those block.
 * - `Stop`, timeout 15 s and WITHOUT `onFailure`: there a failure must let the turn end (the bridge has 10 s).
 *
 * The command is fixed — this daemon's `node` and the bridge next to this file, both absolute — so its trust
 * hash is stable (A6); what varies (the session, the daemon's URL) goes by environment.
 */

import { fileURLToPath } from 'node:url'
import { tomlString } from './session.ts'

/** The ask window `W` (D5, table): Codex accepted up to 999 999 s and waited 700 s for real (A5). */
export const HOOK_WINDOW_SECONDS = 3600
/** Codex's timeout for the Stop hook: above the bridge's own 10 s, so the bridge always decides. */
export const STOP_TIMEOUT_SECONDS = 15
/** How many hooks the flags declare: what `preflight` expects to see trusted. */
export const GATE_HOOKS = 2

/** A POSIX single-quoted word: safe for any path. Pure. */
export function shellWord(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** Where the bridge is: next to this file, `.ts` when running from the sources, `.js` from `dist/`. */
export function bridgePath(here: string = import.meta.url): string {
  return fileURLToPath(new URL(`./gate-bridge.${here.endsWith('.ts') ? 'ts' : 'js'}`, here))
}

/** The `-c` flags that declare both hooks. Pure. */
export function gateFlags(node: string, bridge: string): readonly string[] {
  const command = (mode: 'pre' | 'stop'): string => tomlString(`${shellWord(node)} ${shellWord(bridge)} ${mode}`)
  const pre = `{matcher="*", hooks=[{type="command", command=${command('pre')}, timeout=${HOOK_WINDOW_SECONDS}, onFailure="block"}]}`
  const stop = `{hooks=[{type="command", command=${command('stop')}, timeout=${STOP_TIMEOUT_SECONDS}}]}`
  return ['-c', `hooks={PreToolUse=[${pre}], Stop=[${stop}]}`]
}
