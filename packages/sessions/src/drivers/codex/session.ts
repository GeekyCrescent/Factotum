/**
 * A Codex turn: argv, environment and stdin (spec 2026-12-15-codex-como-motor, D4; measured in tasks §M
 * A1–A3, A7, A7b). Pure.
 *
 *   first:  codex exec --json -m M [-c effort] -s danger-full-access -c approval_policy="never"
 *                 <gate> -c mcp_servers.factotum={…} [-c developer_instructions=…] -
 *   resume: codex exec resume <thread> --json -m M [-c effort] -c sandbox_mode="danger-full-access"
 *                 -c approval_policy="never" <gate> -c mcp_servers.factotum={…} -
 *
 * - THE PROMPT GOES BY STDIN (`-`), where `ps` cannot see it.
 * - `resume` DOES NOT ACCEPT `-s` (A7b): there the sandbox goes by `-c sandbox_mode`. Both turns say it
 *   explicitly anyway (guardrail 1; P4: parity with Claude, no sandbox, the gate is the control).
 * - THE MODEL AND THE EFFORT ON EVERY TURN: resumed without them, Codex falls back to the owner's
 *   `config.toml` default and the cache is lost (A2).
 * - `approval_policy` only exists as `-c` (no flag in `exec`). There is no terminal to answer an approval.
 * - THE HUB TEXT ON THE FIRST TURN ONLY: `developer_instructions` stays in the thread (A3).
 * - The gate (hooks and their trust, `-c`) is handed in by `codex/gate.ts` (block E), on every turn.
 * - Nothing is ever written to `~/.codex/config.toml`: every setting is per invocation (guardrail 10).
 */

import { SERVER_NAME } from '../../questions/mcp.ts'
import { MCP_ROUTE } from '../../questions/config.ts'
import type { SessionArgsInput, SessionLaunch } from '../types.ts'

/**
 * Codex's MCP tool timeout, per invocation (A7: its default is 300 s). The hour of the ask window, as
 * Claude's `--mcp-config`: `ask_owner` no longer waits with Codex (D5c), the other tools may.
 */
export const MCP_TOOL_TIMEOUT_SECONDS = 3600

export const SANDBOX = 'danger-full-access'

/**
 * A TOML basic string. `JSON.stringify` writes exactly the escapes TOML accepts (`\"`, `\\`, `\n`,
 * `\t`, `\uXXXX`) and never `\/`, so a value with quotes or newlines cannot end the string early or
 * become another key. Pure.
 */
export function tomlString(value: string): string {
  return JSON.stringify(value)
}

const baseOf = (url: string): string => url.replace(/\/+$/, '')

export function codexSession(input: SessionArgsInput, gate: readonly string[]): SessionLaunch {
  if (input.resume && input.threadId === undefined) {
    throw new Error('a Codex resume needs the thread id the first turn reported')
  }
  const base = baseOf(input.hookUrl)
  const model = input.model === undefined ? [] : ['-m', input.model]
  const effort = input.effort === undefined ? [] : ['-c', `model_reasoning_effort=${tomlString(input.effort)}`]
  const sandbox = input.resume ? ['-c', `sandbox_mode=${tomlString(SANDBOX)}`] : ['-s', SANDBOX]
  const mcp = `mcp_servers.${SERVER_NAME}={url=${tomlString(`${base}${MCP_ROUTE}/${input.sessionId}`)}, tool_timeout_sec=${MCP_TOOL_TIMEOUT_SECONDS}}`
  const instructions =
    !input.resume && input.contextText !== undefined ? ['-c', `developer_instructions=${tomlString(input.contextText)}`] : []

  return {
    args: [
      'exec',
      ...(input.resume ? ['resume', input.threadId as string] : []),
      '--json',
      ...model,
      ...effort,
      ...sandbox,
      '-c',
      `approval_policy=${tomlString('never')}`,
      ...gate,
      '-c',
      mcp,
      ...instructions,
      '-',
    ],
    // The hook bridge is a fixed command (its trust hash depends only on its definition, A6): what varies
    // reaches it through the environment it inherits from `codex exec` (A3).
    env: { FACTOTUM_SESSION_ID: input.sessionId, FACTOTUM_DAEMON_URL: base },
    // A catalog `command` is a SKILL with Codex, invoked as `$name` (G1, measured: `$demo-skill` ran it), and
    // ONLY on the first turn, as Claude's `/name`. A subagent's instructions come from the engine (`contextText`).
    stdin: !input.resume && input.invoke.kind === 'command' ? `$${input.invoke.name} ${input.input}`.trim() : input.input,
  }
}
