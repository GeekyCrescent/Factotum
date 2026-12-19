/**
 * What a Codex host can invoke, read from DISK (spec 2026-12-15-codex-como-motor, G1). Claude announces its
 * skills and agents in `system/init`; Codex announces nothing, so the «/» list of the phone is built here:
 *
 * - skills: CODEX'S OWN LIST (`app-server` → `skills/list`, block I2), by the name Codex invokes them with: a
 *   plugin's carries its plugin (`superpowers:brainstorming`, which Codex takes from the plugin's manifest; measured
 *   2026-12-19 that `$brainstorming` does NOT load it). When Codex does not answer, the folders with a `SKILL.md`
 *   in `$CODEX_HOME/skills` and `~/.agents/skills`, as before, and the reason goes to the log;
 * - agents: `~/.claude/agents/*.md` — Codex has no `--agent`, and factotum launches one as instructions
 *   (`agentInstructions`). Until the spec that ports the owner's setup, that folder is their source.
 *
 * Never throws: a folder that cannot be read is an empty list.
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isInvokableName } from '../../catalog.ts'
import { askAppServer, type AppServerOptions } from './app-server.ts'

export interface CodexAnnounced {
  readonly skills: readonly string[]
  readonly agents: readonly string[]
  /** Codex was asked and did not answer: why, and the skills came from disk. */
  readonly fallback?: string
}

export type SkillsListResult = { readonly ok: true; readonly skills: readonly string[] } | { readonly ok: false; readonly reason: string }

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

/** `skills/list`'s answer: the ENABLED skills, by name, once each; a name that is not one is left out. Pure. */
export function parseSkillsList(response: unknown): SkillsListResult {
  const record = recordOf(response)
  const error = recordOf(record?.error)
  if (error !== undefined) return { ok: false, reason: `codex app-server refused skills/list: ${String(error.message)}` }
  const data = recordOf(record?.result)?.data
  if (!Array.isArray(data)) return { ok: false, reason: 'codex app-server answered skills/list without data' }
  const names = data.flatMap((entry) => {
    const skills = recordOf(entry)?.skills
    return Array.isArray(skills) ? skills.map(recordOf) : []
  })
  const enabled = names.flatMap((skill) => (skill?.enabled !== false && typeof skill?.name === 'string' && isInvokableName(skill.name) ? [skill.name] : []))
  return { ok: true, skills: [...new Set(enabled)] }
}

/** Codex's own skills list, with the owner's `CODEX_HOME` (it is their skills). Never throws. */
export function askSkillsList(opts: AppServerOptions): Promise<SkillsListResult> {
  return askAppServer({ method: 'skills/list', params: { cwds: [opts.cwd] } }, opts, parseSkillsList, (reason) => ({ ok: false, reason }))
}

async function names(dir: string, keep: (name: string) => Promise<string | undefined>): Promise<string[]> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  const kept = await Promise.all(entries.sort().map(keep))
  return kept.filter((name): name is string => name !== undefined && isInvokableName(name))
}

const exists = async (path: string): Promise<boolean> => (await stat(path).catch(() => undefined)) !== undefined

async function skillsOnDisk(input: { readonly home: string; readonly codexHome: string }): Promise<string[]> {
  const skillsIn = (dir: string) => names(dir, async (name) => ((await exists(join(dir, name, 'SKILL.md'))) ? name : undefined))
  const [codexSkills, agentSkills] = await Promise.all([skillsIn(join(input.codexHome, 'skills')), skillsIn(join(input.home, '.agents', 'skills'))])
  return [...new Set([...codexSkills, ...agentSkills])]
}

export async function codexAnnounced(input: {
  readonly home: string
  readonly codexHome: string
  /** Codex's own list (`askSkillsList`); absent, the disk. */
  readonly listed?: () => Promise<SkillsListResult>
}): Promise<CodexAnnounced> {
  const [listed, agents] = await Promise.all([
    input.listed?.(),
    names(join(input.home, '.claude', 'agents'), async (file) => (file.endsWith('.md') ? file.slice(0, -3) : undefined)),
  ])
  if (listed?.ok === true) return { skills: listed.skills, agents }
  const skills = await skillsOnDisk(input)
  return listed === undefined ? { skills, agents } : { skills, agents, fallback: listed.reason }
}

/** An agent's file: its body as instructions, and its `model` when it names one (not `inherit`). Pure. */
export function parseAgent(text: string): { readonly instructions: string; readonly model: string | undefined } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (match === null) return { instructions: text.trim(), model: undefined }
  const model = /^model:\s*["']?([^"'\s]+)["']?\s*$/m.exec(match[1] ?? '')?.[1]
  return { instructions: (match[2] ?? '').trim(), model: model === undefined || model === 'inherit' ? undefined : model }
}

/**
 * The agent `name` as Codex instructions: the project's `.claude/agents/<name>.md` first, then the owner's.
 * A plugin's agent (`plugin:name`) has no file factotum can read: `undefined`, said by the caller.
 */
export async function agentInstructions(
  name: string,
  where: { readonly site: string; readonly home: string },
): Promise<ReturnType<typeof parseAgent> | undefined> {
  if (!isInvokableName(name) || name.includes(':')) return undefined
  for (const dir of [join(where.site, '.claude', 'agents'), join(where.home, '.claude', 'agents')]) {
    const text = await readFile(join(dir, `${name}.md`), 'utf8').catch(() => undefined)
    if (text !== undefined) return parseAgent(text)
  }
  return undefined
}

/**
 * The skill `/name` means: itself when it is one; else the ONE plugin skill named `<plugin>:name` (I2: the owner
 * types `/brainstorming`, Codex knows `superpowers:brainstorming`). Two plugins with that name: none. Pure.
 */
function skillNamed(name: string, skills: readonly string[]): string | undefined {
  if (skills.includes(name)) return name
  const plugins = skills.filter((skill) => skill.endsWith(`:${name}`))
  return plugins.length === 1 ? plugins[0] : undefined
}

/**
 * The owner's `/name` at the start of a message, as Codex's `$name` — ONLY for a name that is a skill on this
 * host, by the name Codex gives it: a path (`/tmp/x`) or any other slash stays as written. The log keeps what
 * the owner typed. Pure.
 */
export function slashToSkill(text: string, skills: readonly string[]): string {
  const match = /^\/([A-Za-z0-9][A-Za-z0-9:._-]*)(?=\s|$)/.exec(text)
  const skill = match === null ? undefined : skillNamed(match[1]!, skills)
  if (skill === undefined) return text
  return `$${skill}${text.slice(match![0].length)}`
}
