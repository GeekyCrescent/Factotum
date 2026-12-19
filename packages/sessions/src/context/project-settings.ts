/**
 * Whether a project's own Claude settings may load (the owner's decision, 2026-11-27, after A1 and the review).
 *
 * With `--setting-sources user,project`, a repository's `.claude/settings.json` loads, and under `-p` there
 * is no trust dialog: its `hooks`, `apiKeyHelper` (measured: it ran, and its key took precedence over the
 * owner's login), `env` and the servers of a `.mcp.json` (measured: started even without enabling them,
 * and from ANY folder above the project too, git or not) act before the agent does anything — and the
 * gate sees none of it, because none of it is a tool call.
 * A launch or a reply in such a project is REFUSED, with the keys named.
 *
 * AN ALLOWLIST, not a denylist: the CLI keeps adding keys that run commands (`awsAuthRefresh`,
 * `otelHeadersHelper`, …), and a list of the bad ones is out of date the day one is added.
 */

/** Top-level keys known to change nothing outside the gate's reach. Everything else refuses. */
export const SAFE_PROJECT_KEYS: readonly string[] = [
  '$schema',
  'permissions',
  'model',
  // Both pinned in the session's own --settings, which outranks the project (tasks §M, A1 and G2).
  'disableAllHooks',
  'allowedHttpHookUrls',
  'includeCoAuthoredBy',
  'cleanupPeriodDays',
  'outputStyle',
  'alwaysThinkingEnabled',
  'respectGitignore',
  'language',
]

export type ProjectSettingsVerdict = { readonly kind: 'ok' } | { readonly kind: 'refused'; readonly reason: string }

const OK: ProjectSettingsVerdict = { kind: 'ok' }
const MAX_KEY_CHARS = 40
const UNSAFE = /[\u0000-\u001F\u007F‎‏‪-‮⁦-⁩]/g
const WHAT_TO_DO = "Remove it from the repository, or work on this project from a terminal (docs/running-agents.md, 'The project's own configuration')."

/** A key name is the repository's text: cleaned and cut before it reaches the screen. */
const shown = (key: string): string => {
  const clean = key.replace(UNSAFE, '')
  return clean.length > MAX_KEY_CHARS ? `${clean.slice(0, MAX_KEY_CHARS)}…` : clean
}

const MAX_PATH_CHARS = 200
const shownPath = (path: string): string => {
  const clean = path.replace(UNSAFE, '') || '/'
  return clean.length > MAX_PATH_CHARS ? `…${clean.slice(-MAX_PATH_CHARS)}` : clean
}

const refused = (what: string): ProjectSettingsVerdict => ({
  kind: 'refused',
  reason: `this project ${what}, which would act outside factotum's gate. ${WHAT_TO_DO}`,
})

/**
 * `settingsText` undefined: there is no `.claude/settings.json`. `mcpJsonIn`: the folder where a `.mcp.json`
 * was found (the project's or one above it), or undefined. Pure.
 */
export function judgeProjectSettings(input: { readonly settingsText: string | undefined; readonly mcpJsonIn: string | undefined }): ProjectSettingsVerdict {
  if (input.mcpJsonIn !== undefined) {
    return refused(`would load the .mcp.json in ${shownPath(input.mcpJsonIn)}, whose servers start with every session`)
  }
  if (input.settingsText === undefined) return OK

  let parsed: unknown
  try {
    parsed = JSON.parse(input.settingsText)
  } catch {
    return refused('has a .claude/settings.json that is not valid JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return refused('has a .claude/settings.json that is not a JSON object')
  }

  const unsafe = Object.keys(parsed).filter((key) => !SAFE_PROJECT_KEYS.includes(key))
  if (unsafe.length === 0) return OK
  return refused(`sets ${unsafe.map(shown).join(', ')} in .claude/settings.json`)
}

/** The two reads, so tests need no disk. Shaped like `node:fs/promises`. */
export interface ProjectSettingsFs {
  readonly readFile: (path: string) => Promise<string>
  readonly exists: (path: string) => Promise<boolean>
}

const isMissing = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'ENOENT'

/** `/a/b/c` → `['/a/b/c', '/a/b', '/a', '/']`. */
function selfAndAncestors(dir: string): readonly string[] {
  const parts = dir.split('/').filter((part) => part !== '')
  return [...parts.map((_, i) => `/${parts.slice(0, parts.length - i).join('/')}`), '/']
}

/** The first folder, from `dir` up to `/`, that holds a `.mcp.json`. A check that fails counts as found. */
async function mcpJsonIn(dir: string, fs: ProjectSettingsFs): Promise<string | undefined> {
  for (const folder of selfAndAncestors(dir)) {
    const file = folder === '/' ? '/.mcp.json' : `${folder}/.mcp.json`
    if (await fs.exists(file).catch(() => true)) return folder
  }
  return undefined
}

/**
 * Reads `<dir>/.claude/settings.json` — only there: a parent's is not loaded (measured) — and looks for a
 * `.mcp.json` in `<dir>` and every folder above it. A file that cannot be read refuses.
 */
export async function checkProjectSettings(dir: string, fs: ProjectSettingsFs): Promise<ProjectSettingsVerdict> {
  const root = dir.replace(/\/+$/, '')
  let settingsText: string | undefined
  try {
    settingsText = await fs.readFile(`${root}/.claude/settings.json`)
  } catch (error) {
    if (!isMissing(error)) return refused('has a .claude/settings.json that cannot be read')
    settingsText = undefined
  }
  return judgeProjectSettings({ settingsText, mcpJsonIn: await mcpJsonIn(root, fs) })
}

// ---------------------------------------------------------------------------
// Codex (spec 2026-12-15-codex-como-motor, D4, criterion 11b; measured in tasks §M A3)
// ---------------------------------------------------------------------------

/**
 * What `codex exec` loads from a TRUSTED project, by presence. Measured (A3): `config.toml`, `hooks.json`
 * and `rules/` (its own `execpolicy`). Named in the binary, not measured, refused the same: agents,
 * skills and the plugin marketplace. The owner trusts their repos in Codex, so a project's layer DOES
 * load, and a hook or an MCP server there acts outside the gate. Skills are not here (below).
 *
 * BY PRESENCE, not by key: the house allowlists (`SAFE_PROJECT_KEYS`), an allowlist of Codex keys needs
 * a TOML parser (none here, and no new dependency), and a denylist lets `profiles.*` or
 * `model_providers` through. `AGENTS.md` and `AGENTS.override.md` are instructions, not permissions:
 * never refused.
 */
export const CODEX_PROJECT_FILES: readonly string[] = [
  '.codex/config.toml',
  '.codex/hooks.json',
  '.codex/rules',
  '.codex/agents',
  '.agents/plugins/marketplace.json',
]

// A project's SKILLS (`.agents/skills/`, `.codex/skills/`) are NOT in the list, on purpose (owner, 2026-12-18: he
// moves to Codex and wants his flow). Measured (G1c): `exec` loads them even in an untrusted project, the agent
// reads the `SKILL.md` through the shell (gated like any shell), and the MCP servers a skill declares in
// `agents/openai.yaml` were NEVER started nor contacted — neither `stdio` nor `streamable_http`. A skill is
// instructions, like `AGENTS.md`.

/** The verdict on what was found, `<folder>/<entry>` each. Pure. */
export function judgeCodexProjectFiles(found: readonly string[]): ProjectSettingsVerdict {
  if (found.length === 0) return OK
  return refused(`has Codex configuration of its own (${found.map(shownPath).join(', ')})`)
}

/**
 * Looks in `dir` and every folder above it UP TO THE REPOSITORY'S ROOT (the first with `.git`), which
 * is where Codex reads a project's layer from. Without a repository, `dir` alone: walking further would
 * reach `~/.codex`, the owner's own config, and refuse every project. A check that fails counts as found.
 */
export async function checkCodexProjectFiles(dir: string, fs: ProjectSettingsFs): Promise<ProjectSettingsVerdict> {
  const folders = selfAndAncestors(dir.replace(/\/+$/, ''))
  let upTo = 0
  for (const [i, folder] of folders.entries()) {
    // A check that fails counts as a repo root HERE: the walk then covers every folder up to it, never fewer.
    if (await fs.exists(`${folder === '/' ? '' : folder}/.git`).catch(() => true)) {
      upTo = i
      break
    }
  }
  const found: string[] = []
  for (const folder of folders.slice(0, upTo + 1)) {
    for (const entry of CODEX_PROJECT_FILES) {
      const path = `${folder === '/' ? '' : folder}/${entry}`
      if (await fs.exists(path).catch(() => true)) found.push(path)
    }
  }
  return judgeCodexProjectFiles(found)
}
