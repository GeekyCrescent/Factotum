/**
 * Which hub of the owner's vault a project folder belongs to (spec 2026-11-27-cableado-de-contexto, D3).
 *
 * A hub is `<vault>/01-projects/<x>/<x>.md`, and its frontmatter `work-dir:` names the code folder.
 * The same vault is read on two hosts whose homes differ (`/Users/ferro`, `/home/ferro`), so paths
 * are compared RELATIVE TO THE HOME, and a repo that lives somewhere else on one host is still found
 * by its folder name when that name is unique.
 *
 * Pure, or with the I/O injected. Only pointers come out of here: a path, never a note's body.
 * `mockups` has its own reader for the same format; `sessions` does not depend on `mockups`, and
 * unifying them is debt for when a third reader appears (design §11).
 */

export interface HubEntry {
  /** Absolute path of `<projectsDir>/<x>/<x>.md`. */
  readonly hubPath: string
  /** The `work-dir:` as written, without quotes. */
  readonly workDir: string
}

export type HubMatch =
  | { readonly kind: 'hub'; readonly hubPath: string }
  /** The folder is inside the vault: the vault's own CLAUDE.md already loads (D1). */
  | { readonly kind: 'vault' }
  | { readonly kind: 'none'; readonly reason: 'no-hub' | 'ambiguous' }

/** The two calls `readHubEntries` makes, so tests need no disk. Shaped like `node:fs/promises`. */
export interface HubFs {
  readonly readdir: (path: string) => Promise<readonly { readonly name: string; isDirectory(): boolean }[]>
  readonly readFile: (path: string) => Promise<string>
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const WORK_DIR_LINE = /^work-dir:[ \t]*(.*?)[ \t]*$/m
const QUOTED = /^(["'])(.*)\1$/

/** `work-dir:` of the frontmatter, or undefined. Only that key; no YAML dependency. */
export function workDirOf(markdown: string): string | undefined {
  // NFC: a file written on another system can carry a decomposed «ó» (review G2).
  const frontmatter = FRONTMATTER.exec(markdown.normalize('NFC'))?.[1]
  if (frontmatter === undefined) return undefined
  const raw = WORK_DIR_LINE.exec(frontmatter)?.[1]?.trim()
  if (raw === undefined) return undefined
  const value = (QUOTED.exec(raw)?.[2] ?? raw).trim()
  return value === '' ? undefined : value
}

function withoutTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, '')
}

/** Strips `prefix/` from `path`, or undefined. An empty tail (the prefix itself) is undefined too. */
function tailAfter(path: string, prefix: string): string | undefined {
  if (!path.startsWith(`${prefix}/`)) return undefined
  const tail = path.slice(prefix.length + 1)
  return tail === '' ? undefined : tail
}

const OTHER_HOME = /^\/(?:Users|home)\/[^/]+\/(.+)$/

/** `~/X`, `/Users/<u>/X`, `/home/<u>/X` and `<home>/X` → `X`; anything else → undefined. */
export function homeRelative(path: string, home: string): string | undefined {
  const clean = withoutTrailingSlashes(path)
  if (clean.startsWith('~/')) return tailAfter(clean, '~')
  const own = tailAfter(clean, withoutTrailingSlashes(home))
  if (own !== undefined) return own
  return OTHER_HOME.exec(clean)?.[1]
}

function isInside(path: string, root: string): boolean {
  const cleanRoot = withoutTrailingSlashes(root)
  const cleanPath = withoutTrailingSlashes(path)
  return cleanPath === cleanRoot || cleanPath.startsWith(`${cleanRoot}/`)
}

function lastSegment(path: string): string {
  const clean = withoutTrailingSlashes(path).normalize('NFC')
  return clean.slice(clean.lastIndexOf('/') + 1).toLowerCase()
}

/** The hubs whose work-dir is `relative` or contains it; only the deepest ones (a subfolder of a repo). */
function deepestContaining(relative: string, home: string, entries: readonly HubEntry[]): readonly HubEntry[] {
  const scored = entries.flatMap((entry) => {
    const own = homeRelative(entry.workDir, home)
    return own !== undefined && (relative === own || relative.startsWith(`${own}/`)) ? [{ entry, depth: own.length }] : []
  })
  const deepest = Math.max(-1, ...scored.map((item) => item.depth))
  return scored.filter((item) => item.depth === deepest).map((item) => item.entry)
}

function single(found: readonly HubEntry[]): HubMatch | undefined {
  if (found.length === 0) return undefined
  const [only] = found
  return found.length === 1 && only !== undefined ? { kind: 'hub', hubPath: only.hubPath } : { kind: 'none', reason: 'ambiguous' }
}

/**
 * The rules of crit. 4, 5 and 7, in this order: the vault, the path relative to the home (the folder or
 * one inside it), a unique name.
 */
export function matchHub(input: {
  readonly cwd: string
  readonly home: string
  /** The configured root and its resolved path: the CLI and the registry may use either. */
  readonly vaultRoots: readonly string[]
  readonly entries: readonly HubEntry[]
}): HubMatch {
  if (input.vaultRoots.some((root) => isInside(input.cwd, root))) return { kind: 'vault' }

  const relative = homeRelative(input.cwd, input.home)
  if (relative !== undefined) {
    // The work-dir itself, or a folder inside it (review G2); the deepest hub wins.
    const byPath = single(deepestContaining(relative, input.home, input.entries))
    if (byPath !== undefined) return byPath
  }

  const name = lastSegment(input.cwd)
  const byName = single(input.entries.filter((entry) => lastSegment(entry.workDir) === name))
  return byName ?? { kind: 'none', reason: 'no-hub' }
}

/**
 * Reads `<projectsDir>/<x>/<x>.md` for every folder. A hub that cannot be read, or has no
 * `work-dir:`, is skipped. A directory that cannot be listed is `undefined` — NOT `[]` — so the
 * caller can tell "the vault is unreadable" (one warning, crit. 10) from "no hubs".
 */
export async function readHubEntries(projectsDir: string, fs: HubFs): Promise<readonly HubEntry[] | undefined> {
  const dir = withoutTrailingSlashes(projectsDir)
  let listing: Awaited<ReturnType<HubFs['readdir']>>
  try {
    listing = await fs.readdir(dir)
  } catch {
    return undefined
  }

  const read = await Promise.all(
    listing
      .filter((entry) => entry.isDirectory())
      .map(async (entry): Promise<HubEntry | undefined> => {
        const hubPath = `${dir}/${entry.name}/${entry.name}.md`
        try {
          const workDir = workDirOf(await fs.readFile(hubPath))
          return workDir === undefined ? undefined : { hubPath, workDir }
        } catch {
          return undefined
        }
      }),
  )
  return read.filter((entry): entry is HubEntry => entry !== undefined)
}
