/**
 * The `CODEX_HOME`s factotum gives Codex (spec 2026-12-15-codex-como-motor, block I): one for one-shot calls,
 * one for the gate's trust check. Both live at a FIXED path inside the module's own folder, never in `tmp`.
 *
 * WHY ITS OWN HOME. `--ignore-user-config` keeps the owner's `config.toml` and skills out of a one-shot call, but
 * NOT their global `AGENTS.md`, and no flag does (entorno-codex §M A14b). Measured on 2026-12-19 with the
 * owner's real 20 KB file: a synthetic classification took 5 183 input tokens in their home and 2 202 in its
 * own, with the same answer. The trust check wants an EMPTY home: the hash does not depend on it (A6), and the
 * owner's `~/.codex` is never read for it.
 *
 * THE LOGIN, BY LINK. A one-shot home holds one thing of the owner's: a symlink to their `auth.json`. Measured
 * that Codex writes `auth.json` THROUGH the link (the link stays, the owner's file changes, the lock goes next
 * to it): a refresh made here is the owner's refresh, never a stale copy that would log them out. A REAL file
 * where the link should be is never deleted, moved or rotated away (security review): it may be the only copy
 * of a refreshed login. Every use then fails with its path until someone looks.
 *
 * REGULAR CLEANING. Codex writes its own files in the home (logs, caches, small databases), and they grow.
 * Once a home is a day old (`HOME_ROTATE_MS`) it is renamed to `<dir>.prev` and a clean one is made; the
 * `.prev` is deleted once it has been the `.prev` for a day (its own `ROTATED_FILE` says since when). So there
 * are never more than two, and nothing deleted can be in use: no call lasts a day. A marker that is missing,
 * unreadable or in the future counts as old; a `.prev` too young to delete only postpones the rotation.
 *
 * ONLY EVER ITS OWN FOLDER (security review, 2026-12-19): a home that is not a real folder (a symlink to
 * `~/.codex`, say) is refused, never written through; a file is never deleted where the link goes, only a link;
 * and the owner's own `CODEX_HOME` is never used as one.
 *
 * Synchronous on purpose: Node never interleaves two of these, so two calls of one daemon cannot rotate at
 * once. Never throws.
 */

import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const AUTH_FILE = 'auth.json'
/** When the home was made, in ms: written by factotum, read to know when to rotate. */
export const MARKER_FILE = '.factotum-home'
/** When the home became the `.prev`, in ms: read to know when it may go. */
export const ROTATED_FILE = '.factotum-rotated'
export const PREVIOUS_SUFFIX = '.prev'
/** A day: Codex's logs start over, and the day before's are kept one more day. */
export const HOME_ROTATE_MS = 24 * 60 * 60 * 1000
/** The permission bits of the group and others: a home has none. */
const NOT_OWNER_BITS = 0o077
const PRIVATE_FOLDER = 0o700

export type CodexHome = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string }

export interface CodexHomeOptions {
  /** Inside the module's own folder: `<stateDir>/run/codex-home`, `<stateDir>/codex-trust-home`. */
  readonly dir: string
  /** The owner's `auth.json`, absolute, linked into the home. Absent: an empty home (the trust check). */
  readonly ownerAuth?: string
  readonly now: () => number
}

type Entry = 'missing' | 'link' | 'file' | 'folder'

function entryAt(path: string): Entry {
  try {
    const stats = lstatSync(path)
    return stats.isSymbolicLink() ? 'link' : stats.isDirectory() ? 'folder' : 'file'
  } catch {
    return 'missing'
  }
}

/** A REAL `auth.json` in `home`: the reason to touch nothing; else `undefined`. */
function realLoginIn(home: string): string | undefined {
  const login = join(home, AUTH_FILE)
  if (entryAt(login) !== 'file') return undefined
  return (
    `${login} is a file, not the link to the owner's login; left as it is. It may be a refreshed login: if it is ` +
    `newer than the owner's auth.json, copy it over that one by hand, then delete it`
  )
}

/** A timestamp factotum wrote, in ms; `undefined` when missing, unreadable or in the future (a clock set back). */
function stampIn(home: string, file: string, now: number): number | undefined {
  try {
    const value = Number(readFileSync(join(home, file), 'utf8'))
    return Number.isFinite(value) && value <= now ? value : undefined
  } catch {
    return undefined
  }
}

type Rotation = { readonly done: boolean } | { readonly refused: string }

/**
 * The day-old home becomes `.prev`, the old `.prev` goes. Not done (and tried again later) while the `.prev` has
 * been one for less than a day: a call may still use it. Refused when a real login is in the way.
 */
function rotate(dir: string, now: number): Rotation {
  const previous = `${dir}${PREVIOUS_SUFFIX}`
  if (entryAt(previous) !== 'missing') {
    const refused = realLoginIn(previous)
    if (refused !== undefined) return { refused }
    const rotatedAt = stampIn(previous, ROTATED_FILE, now)
    if (rotatedAt !== undefined && now - rotatedAt < HOME_ROTATE_MS) return { done: false }
    rmSync(previous, { recursive: true, force: true })
  }
  writeFileSync(join(dir, ROTATED_FILE), String(now), { mode: 0o600 })
  renameSync(dir, previous)
  return { done: true }
}

function makeHome(dir: string, now: number): void {
  mkdirSync(dir, { recursive: true, mode: PRIVATE_FOLDER })
  chmodSync(dir, PRIVATE_FOLDER)
  writeFileSync(join(dir, MARKER_FILE), String(now), { mode: 0o600 })
}

/** The login link, pointing at `ownerAuth` now: put back when missing or pointing elsewhere. NEVER removes a file. */
function linkLogin(dir: string, ownerAuth: string): string | undefined {
  const link = join(dir, AUTH_FILE)
  const entry = entryAt(link)
  if (entry === 'link' && readlinkSync(link) === ownerAuth) return undefined
  if (entry !== 'link' && entry !== 'missing') return `${link} is not a link; left as it is`
  rmSync(link, { force: true })
  symlinkSync(ownerAuth, link)
  return undefined
}

function isPrivate(dir: string): boolean {
  const stats = lstatSync(dir)
  return stats.uid === process.getuid?.() && (stats.mode & NOT_OWNER_BITS) === 0
}

export function ensureCodexHome(options: CodexHomeOptions): CodexHome {
  const { dir } = options
  try {
    const now = options.now()
    const entry = entryAt(dir)
    // A symlink here would have every write below land in its target (the owner's `~/.codex`, say).
    if (entry !== 'folder' && entry !== 'missing') return { ok: false, reason: `the codex home ${dir} is not a folder of its own; not used` }
    if (options.ownerAuth !== undefined && resolve(options.ownerAuth) === resolve(dir, AUTH_FILE)) {
      return { ok: false, reason: `the codex home ${dir} is the owner's own CODEX_HOME; not used` }
    }
    if (entry === 'folder') {
      if (!isPrivate(dir)) return { ok: false, reason: `the codex home ${dir} is not private (or not this user's); not used` }
      const refused = realLoginIn(dir)
      if (refused !== undefined) return { ok: false, reason: `codex could not use its own home (${refused})` }
      const made = stampIn(dir, MARKER_FILE, now)
      if (made === undefined || now - made >= HOME_ROTATE_MS) {
        const rotation = rotate(dir, now)
        if ('refused' in rotation) return { ok: false, reason: `codex could not clean its own home (${rotation.refused})` }
      }
    }
    if (entryAt(dir) === 'missing') makeHome(dir, now)
    if (options.ownerAuth !== undefined) {
      const refused = linkLogin(dir, options.ownerAuth)
      if (refused !== undefined) return { ok: false, reason: `codex could not use its own home (${refused})` }
    }
    return { ok: true, path: dir }
  } catch (error) {
    return { ok: false, reason: `the codex home ${dir} could not be prepared (${error instanceof Error ? error.message : String(error)})` }
  }
}
