/**
 * What a Codex host can invoke, read from DISK (spec 2026-12-15-codex-como-motor, G1). Claude announces its
 * skills and agents in `system/init`; Codex announces nothing, so the «/» list of the phone is built here:
 *
 * - skills: the folders with a `SKILL.md` in `$CODEX_HOME/skills` and `~/.agents/skills` (Codex reads the
 *   same `SKILL.md` as Claude, measured; invoked as `$name`);
 * - agents: `~/.claude/agents/*.md` — Codex has no `--agent`, and factotum launches one as instructions
 *   (`agentInstructions`). Until the spec that ports the owner's setup, that folder is their source.
 *
 * Never throws: a folder that cannot be read is an empty list.
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isInvokableName } from '../../catalog.ts'

export interface CodexAnnounced {
  readonly skills: readonly string[]
  readonly agents: readonly string[]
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

export async function codexAnnounced(input: { readonly home: string; readonly codexHome: string }): Promise<CodexAnnounced> {
  const skillsIn = (dir: string) => names(dir, async (name) => ((await exists(join(dir, name, 'SKILL.md'))) ? name : undefined))
  const [codexSkills, agentSkills, agents] = await Promise.all([
    skillsIn(join(input.codexHome, 'skills')),
    skillsIn(join(input.home, '.agents', 'skills')),
    names(join(input.home, '.claude', 'agents'), async (file) => (file.endsWith('.md') ? file.slice(0, -3) : undefined)),
  ])
  return { skills: [...new Set([...codexSkills, ...agentSkills])], agents }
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
 * The owner's `/name` at the start of a message, as Codex's `$name` — ONLY for a name that is a skill on this
 * host: a path (`/tmp/x`) or any other slash stays as written. The log keeps what the owner typed. Pure.
 */
export function slashToSkill(text: string, skills: readonly string[]): string {
  const match = /^\/([A-Za-z0-9][A-Za-z0-9:._-]*)(?=\s|$)/.exec(text)
  if (match === null || !skills.includes(match[1]!)) return text
  return `$${text.slice(1)}`
}
