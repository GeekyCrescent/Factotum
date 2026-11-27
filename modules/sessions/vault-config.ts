/**
 * `sessions.vault`: where the owner's vault lives on THIS host (spec 2026-11-27-cableado-de-contexto, D2).
 *
 * IT DOES NOT RUN WHERE THE REST OF THE CONFIG RUNS, like `dictation` and `skills`: the schema carries
 * it as `z.unknown()` and this is applied in `start()`. A failure of `sessionsConfigSchema` takes the
 * whole fragment — the module — and the schema is synchronous, so it could not check that the path
 * exists anyway. A bad value switches off the hub pointers and the Stop check, not sessions (crit. 21).
 *
 * A REASON NEVER CARRIES THE VALUE (crit. 21, 25): a path names the owner's folders.
 */

import { stat } from 'node:fs/promises'

export type VaultConfig =
  | { readonly kind: 'off' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'on'; readonly root: string }

const invalid = (why: string): VaultConfig => ({ kind: 'invalid', reason: `sessions.vault ${why}` })

/** Same rules as `boundaryPath`, plus: it must be a directory here. `isDirectory` never needs to throw. */
export async function interpretVaultConfig(raw: unknown, isDirectory: (path: string) => Promise<boolean>): Promise<VaultConfig> {
  if (raw === undefined) return { kind: 'off' }
  if (typeof raw !== 'string' || raw === '') return invalid('must be a string with an absolute path')
  if (!raw.startsWith('/')) return invalid('must be an absolute path (no ~)')
  if (raw.split('/').includes('..')) return invalid('must not contain ".."')
  if (raw.includes('\0')) return invalid('must not contain a NUL')
  const root = raw.replace(/\/+$/, '') || '/'
  let exists = false
  try {
    exists = await isDirectory(root)
  } catch {
    exists = false
  }
  return exists ? { kind: 'on', root } : invalid('does not exist on this host, or is not a directory')
}

export async function isDirectoryOnDisk(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}
