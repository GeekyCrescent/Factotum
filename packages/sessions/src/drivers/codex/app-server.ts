/**
 * One question to `codex app-server` (JSON-RPC over stdio): `initialize`, `initialized`, then `method` as
 * request 2; the answer to request 2 is read and the process killed. It calls no model: zero tokens.
 * Used by the gate's trust (`hooks/list`, trust.ts) and the «/» list (`skills/list`, announce.ts). Never throws.
 */

import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export interface AppServerOptions {
  readonly bin: string
  /** Where `app-server` runs. */
  readonly cwd: string
  /** The `CODEX_HOME` it reads: factotum's empty one for trust, the owner's for their skills. */
  readonly codexHome: string
  readonly timeoutMs: number
}

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

/** What `app-server` is asked, as JSON-RPC lines on its stdin. Pure. */
export function appServerRequest(method: string, params: unknown): readonly string[] {
  return [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'factotum', version: '0' } } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }),
  ]
}

/**
 * Runs `codex app-server <flags>` until request 2 is answered, then kills it. `read` turns the answer into
 * the result; `failed` turns a reason (no start, no answer in time, ended early) into one.
 */
export function askAppServer<T>(
  question: { readonly method: string; readonly params: unknown; readonly flags?: readonly string[] },
  opts: AppServerOptions,
  read: (response: unknown) => T,
  failed: (reason: string) => T,
): Promise<T> {
  const { method } = question
  return new Promise((resolve) => {
    let settled = false
    const done = (result: T): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill('SIGKILL')
      resolve(result)
    }
    const child = spawn(opts.bin, ['app-server', ...(question.flags ?? [])], {
      cwd: opts.cwd,
      env: { ...process.env, CODEX_HOME: opts.codexHome },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const timer = setTimeout(() => done(failed(`codex app-server gave no ${method} within ${opts.timeoutMs} ms`)), opts.timeoutMs)
    timer.unref()
    child.on('error', (error) => done(failed(`codex app-server could not start: ${error.message}`)))
    child.on('close', () => done(failed(`codex app-server ended before answering ${method}`)))
    child.stdin.on('error', () => undefined)
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (recordOf(message)?.id === 2) done(read(message))
    })
    // Not ended: `app-server` serves until its stdin closes, and the answer comes first.
    child.stdin.write(`${appServerRequest(method, question.params).join('\n')}\n`)
  })
}
