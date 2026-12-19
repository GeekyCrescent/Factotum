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
 * `app-server` runs with an EMPTY `CODEX_HOME` of factotum's own (`codex-home.ts`, in the sessions module's
 * folder): the hash does not depend on it (A6) and the owner's `~/.codex` is never read for this, let alone
 * written (guardrail 10).
 */

import { appServerRequest, askAppServer, type AppServerOptions } from './app-server.ts'

export interface HookTrust {
  readonly key: string
  readonly currentHash: string
  readonly trustStatus: string
}

export type TrustResult = { readonly ok: true; readonly hooks: readonly HookTrust[] } | { readonly ok: false; readonly reason: string }

/** What `app-server` is asked, as JSON-RPC lines on its stdin. */
export function hooksListRequest(cwd: string): readonly string[] {
  return appServerRequest('hooks/list', { cwds: [cwd] })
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

export type { AppServerOptions }

/** Runs `codex app-server <flags>` until `hooks/list` answers, then kills it. Never throws. */
export function askHooksList(flags: readonly string[], opts: AppServerOptions): Promise<TrustResult> {
  return askAppServer({ method: 'hooks/list', params: { cwds: [opts.cwd] }, flags }, opts, parseHooksList, (reason) => ({ ok: false, reason }))
}

/**
 * The trust flags for `gateFlags`, cached per Codex version and definition, and checked: hashes first
 * (one `hooks/list` without state), then the same question WITH the state must say `trusted` for each.
 */
export function createTrust(ask: (flags: readonly string[], codexHome: string) => Promise<TrustResult>) {
  const cache = new Map<string, readonly HookTrust[]>()
  return async (
    version: string,
    gateFlags: readonly string[],
    expected: number,
    codexHome: string,
  ): Promise<{ ok: true; flags: readonly string[] } | { ok: false; reason: string }> => {
    const key = `${version}\u0000${gateFlags.join('\u0000')}`
    let hooks = cache.get(key)
    if (hooks === undefined) {
      const listed = await ask(gateFlags, codexHome)
      if (!listed.ok) return listed
      hooks = listed.hooks
    }
    const flags = stateFlags(hooks)
    const checked = await ask([...gateFlags, ...flags], codexHome)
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
