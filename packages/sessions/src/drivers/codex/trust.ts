/**
 * The trust of the gate's hooks (spec 2026-12-15-codex-como-motor, D4; measured in tasks §M A3, A6).
 *
 * A Codex hook nobody trusted is SKIPPED IN SILENCE: no warning, no event (A6). A session would then
 * run with no gate at all. So trust goes per invocation, like everything else: `-c hooks.state=
 * {"<key>"={trusted_hash="<sha256>"}}` (an inline table: the dotted form is refused, A3), with the
 * hash `codex app-server` reports for each hook (`hooks/list` → `currentHash`). It calls no model:
 * zero tokens. The hash depends ONLY on the hook's definition (A6), which is fixed, so it is cached per
 * Codex version and definition.
 *
 * And before every launch the same question is asked again WITH the state: anything but `trusted`
 * for every hook, and the session does not start (`driver.preflight`).
 *
 * `app-server` runs with an EMPTY `CODEX_HOME` of factotum's own: the hash does not depend on it (A6)
 * and the owner's `~/.codex` is never read for this, let alone written (guardrail 10).
 */

import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export interface HookTrust {
  readonly key: string
  readonly currentHash: string
  readonly trustStatus: string
}

export type TrustResult = { readonly ok: true; readonly hooks: readonly HookTrust[] } | { readonly ok: false; readonly reason: string }

/** What `app-server` is asked, as JSON-RPC lines on its stdin. */
export function hooksListRequest(cwd: string): readonly string[] {
  return [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'factotum', version: '0' } } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'hooks/list', params: { cwds: [cwd] } }),
  ]
}

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

/**
 * The hooks the SESSION FLAGS declared, from `hooks/list`'s answer. Only `source: sessionFlags`: hooks of
 * the owner's own config are theirs, and not what this checks. Pure.
 */
export function parseHooksList(response: unknown): TrustResult {
  const record = recordOf(response)
  const error = recordOf(record?.error)
  if (error !== undefined) return { ok: false, reason: `codex app-server refused hooks/list: ${String(error.message)}` }
  const data = recordOf(record?.result)?.data
  if (!Array.isArray(data)) return { ok: false, reason: 'codex app-server answered hooks/list without data' }
  const hooks: HookTrust[] = []
  for (const entry of data) {
    const listed = recordOf(entry)?.hooks
    if (!Array.isArray(listed)) continue
    for (const hook of listed) {
      const h = recordOf(hook)
      if (h?.source !== 'sessionFlags') continue
      if (typeof h.key !== 'string' || typeof h.currentHash !== 'string' || typeof h.trustStatus !== 'string') {
        return { ok: false, reason: 'codex app-server listed a hook without key, hash or status' }
      }
      hooks.push({ key: h.key, currentHash: h.currentHash, trustStatus: h.trustStatus })
    }
  }
  return { ok: true, hooks }
}

/** `-c hooks.state={…}` trusting exactly these hooks at exactly these hashes. Pure. */
export function stateFlags(hooks: readonly HookTrust[]): readonly string[] {
  const entries = hooks.map((hook) => `${JSON.stringify(hook.key)}={trusted_hash=${JSON.stringify(hook.currentHash)}}`)
  return ['-c', `hooks.state={${entries.join(', ')}}`]
}

/** Every declared hook trusted, and at least one declared. Pure. */
export function allTrusted(hooks: readonly HookTrust[], expected: number): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (hooks.length !== expected) return { ok: false, reason: `codex sees ${hooks.length} of factotum's ${expected} hooks` }
  const untrusted = hooks.find((hook) => hook.trustStatus !== 'trusted')
  if (untrusted !== undefined) return { ok: false, reason: `codex does not trust factotum's hook ${untrusted.key} (${untrusted.trustStatus})` }
  return { ok: true }
}

export interface AppServerOptions {
  readonly bin: string
  /** Where `app-server` runs: any folder; the hooks of session flags do not depend on it. */
  readonly cwd: string
  /** An empty folder of factotum's own: never the owner's `~/.codex` (guardrail 10). */
  readonly codexHome: string
  readonly timeoutMs: number
}

/** Runs `codex app-server <flags>` until `hooks/list` answers, then kills it. Never throws. */
export function askHooksList(flags: readonly string[], opts: AppServerOptions): Promise<TrustResult> {
  return new Promise((resolve) => {
    let settled = false
    const done = (result: TrustResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill('SIGKILL')
      resolve(result)
    }
    const child = spawn(opts.bin, ['app-server', ...flags], {
      cwd: opts.cwd,
      env: { ...process.env, CODEX_HOME: opts.codexHome },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const timer = setTimeout(() => done({ ok: false, reason: `codex app-server gave no hooks/list within ${opts.timeoutMs} ms` }), opts.timeoutMs)
    timer.unref()
    child.on('error', (error) => done({ ok: false, reason: `codex app-server could not start: ${error.message}` }))
    child.on('close', () => done({ ok: false, reason: 'codex app-server ended before answering hooks/list' }))
    child.stdin.on('error', () => undefined)
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (recordOf(message)?.id === 2) done(parseHooksList(message))
    })
    // Not ended: `app-server` serves until its stdin closes, and the answer comes first.
    child.stdin.write(`${hooksListRequest(opts.cwd).join('\n')}\n`)
  })
}

/**
 * The trust flags for `gateFlags`, cached per Codex version and definition, and checked: hashes first
 * (one `hooks/list` without state), then the same question WITH the state must say `trusted` for each.
 */
export function createTrust(ask: (flags: readonly string[]) => Promise<TrustResult>) {
  const cache = new Map<string, readonly HookTrust[]>()
  return async (version: string, gateFlags: readonly string[], expected: number): Promise<{ ok: true; flags: readonly string[] } | { ok: false; reason: string }> => {
    const key = `${version}\u0000${gateFlags.join('\u0000')}`
    let hooks = cache.get(key)
    if (hooks === undefined) {
      const listed = await ask(gateFlags)
      if (!listed.ok) return listed
      hooks = listed.hooks
    }
    const flags = stateFlags(hooks)
    const checked = await ask([...gateFlags, ...flags])
    if (!checked.ok) return checked
    const trusted = allTrusted(checked.hooks, expected)
    if (!trusted.ok) {
      cache.delete(key)
      return trusted
    }
    cache.set(key, hooks)
    return { ok: true, flags }
  }
}
