/**
 * The `CODEX_HOME` of one-shot calls (spec 2026-12-15-codex-como-motor, block I1).
 *
 * `--ignore-user-config` keeps the owner's `config.toml` and skills out of a one-shot call, but NOT their
 * global `AGENTS.md`, and no flag does (entorno-codex §M A14b). Measured on 2026-12-19 with the owner's real
 * 20 KB file: a synthetic classification went from 2 195 input tokens (this home) to 5 183 (theirs), same answer.
 *
 * So a one-shot call runs with a home of factotum's own, holding ONE thing of the owner's: a symlink to their
 * `auth.json`, the login. Measured that Codex writes `auth.json` THROUGH the link (the link stays, the owner's
 * file changes, and the lock goes next to the owner's file): a token refresh made here is the owner's refresh,
 * never a stale copy that would break their login. What else Codex writes here (logs, model cache) is ours.
 *
 * Made once per process, under `parent`; made again when something (the OS cleaning `tmp`) removed it. Never
 * throws, and never falls back to the owner's home: a call that cannot have its own does not run.
 */

import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const AUTH_FILE = 'auth.json'

export type OneShotHome = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string }

export interface OneShotHomeOptions {
  /** Where the folder goes: the OS's `tmp`, as the gate's trust home. */
  readonly parent: string
  /** The owner's `CODEX_HOME` (read on every call: the daemon's environment decides it). */
  readonly ownerCodexHome: () => string
}

/** The permission bits of the group and others: a folder of ours to reuse has none. */
const NOT_OWNER_BITS = 0o077

/** Still a folder of this process's user, private: reused; anything else, a new one is made. */
const isOurFolder = (path: string): boolean => {
  try {
    const stats = lstatSync(path)
    return stats.isDirectory() && stats.uid === process.getuid?.() && (stats.mode & NOT_OWNER_BITS) === 0
  } catch {
    return false
  }
}

type LinkState = 'missing' | 'link' | 'file'

function linkState(path: string): LinkState {
  try {
    return lstatSync(path).isSymbolicLink() ? 'link' : 'file'
  } catch {
    return 'missing'
  }
}

/**
 * The login link, pointing at the owner's `auth.json` now: put back when missing or pointing elsewhere. A REAL
 * file there is never touched (security review, 2026-12-19): it would be a login Codex wrote in place of the
 * link — possibly the only copy of a refreshed token, which deleting would log the owner out. Its reason is
 * returned, and the folder KEPT: every call fails with that path until someone looks, rather than a new folder
 * quietly leaving the token behind.
 */
function ensureLogin(home: string, ownerAuth: string): string | undefined {
  const link = join(home, AUTH_FILE)
  const state = linkState(link)
  if (state === 'file') return `${link} is a file, not the link to the owner's login; left as it is`
  if (state === 'link' && readlinkSync(link) === ownerAuth) return undefined
  rmSync(link, { force: true })
  symlinkSync(ownerAuth, link)
  return undefined
}

export function createOneShotHome(options: OneShotHomeOptions): () => OneShotHome {
  let current: string | undefined
  return () => {
    try {
      // Absolute: a relative CODEX_HOME would make a link that points nowhere from this folder.
      // With no login there (none yet, or a keyring one) the link dangles and Codex says «not logged in»: it
      // writes nothing without a login to refresh (the call is an auth failure, said as such).
      const ownerAuth = join(resolve(options.ownerCodexHome()), AUTH_FILE)
      if (current === undefined || !isOurFolder(current)) {
        mkdirSync(options.parent, { recursive: true })
        current = mkdtempSync(join(options.parent, 'factotum-codex-oneshot-'))
        chmodSync(current, 0o700)
      }
      const refused = ensureLogin(current, ownerAuth)
      if (refused !== undefined) return { ok: false, reason: `codex one-shot calls could not use their own home (${refused})` }
      return { ok: true, path: current }
    } catch (error) {
      current = undefined
      return { ok: false, reason: `codex one-shot calls could not prepare their own home (${error instanceof Error ? error.message : String(error)})` }
    }
  }
}
