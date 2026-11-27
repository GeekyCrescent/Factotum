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

import { realpath, stat } from 'node:fs/promises'

export type VaultConfig =
  | { readonly kind: 'off' }
  | { readonly kind: 'invalid'; readonly reason: string }
  /** `realRoot`: the resolved path, because the CLI reports resolved paths (macOS `/private`; review G2). */
  | { readonly kind: 'on'; readonly root: string; readonly realRoot: string }

const invalid = (why: string): VaultConfig => ({ kind: 'invalid', reason: `sessions.vault ${why}` })

export interface VaultDisk {
  readonly isDirectory: (path: string) => Promise<boolean>
  readonly realpath: (path: string) => Promise<string>
}

/** Same rules as `boundaryPath`, plus: it must be a directory here. Never throws. */
export async function interpretVaultConfig(raw: unknown, disk: VaultDisk): Promise<VaultConfig> {
  if (raw === undefined) return { kind: 'off' }
  if (typeof raw !== 'string' || raw === '') return invalid('must be a string with an absolute path')
  if (!raw.startsWith('/')) return invalid('must be an absolute path (no ~)')
  if (raw.split('/').includes('..')) return invalid('must not contain ".."')
  if (raw.includes('\0')) return invalid('must not contain a NUL')
  const root = raw.replace(/\/+$/, '') || '/'
  let exists = false
  try {
    exists = await disk.isDirectory(root)
  } catch {
    exists = false
  }
  if (!exists) return invalid('does not exist on this host, or is not a directory')
  const realRoot = await disk.realpath(root).catch(() => root)
  return { kind: 'on', root, realRoot }
}

export async function isDirectoryOnDisk(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

export const VAULT_DISK: VaultDisk = { isDirectory: isDirectoryOnDisk, realpath: (path) => realpath(path) }
