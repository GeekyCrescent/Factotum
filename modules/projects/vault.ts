/**
 * The only part of the module that reads hubs (design D5). READ ONLY: nothing here opens a file for
 * writing (criterion 7).
 *
 * NOTHING ONE HUB DOES TAKES THE LIST DOWN (criterion 4). A hub that cannot be opened, or is too big,
 * shows with its problem in words; an unexpected exception while interpreting one does the same.
 * Only the projects folder itself failing throws, and the route turns that into a 500.
 */

import { createReadStream } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseEstado } from './estado.ts'
import { CASE_INSENSITIVE, inside } from './paths.ts'
import { readSpecPhase, specTarget, type SpecPaths } from './spec-phase.ts'
import { splitFrontmatter } from './text.ts'
import { parseTimeline } from './timeline.ts'
import type { Area, Project } from './types.ts'

export const HUB_MAX_BYTES = 1024 * 1024
const HEAD_BYTES = 64 * 1024
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const AREAS: Readonly<Record<string, Area>> = { 'day-job': 'trabajo', university: 'uni' }

export interface VaultPaths {
  readonly vaultReal: string
  readonly projectsReal: string
  readonly projectsDir: string
}

/** What turns one hub's text into a project; a seam for the test of criterion 4's last rule. */
export type Interpret = (slug: string, text: string, paths: SpecPaths & { readonly file: string }) => Promise<Project | null>

const codeOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : 'error'

function base(slug: string, file: string, fields: Readonly<Record<string, string>>): Project {
  const title = fields['title'] ?? ''
  const domain = fields['domain'] || null
  return {
    slug,
    name: title.split(' — ')[0]?.trim() || slug,
    area: (domain !== null && AREAS[domain]) || 'personal',
    domain,
    statusDate: ISO_DAY.test(fields['estado'] ?? '') ? (fields['estado'] ?? null) : null,
    retomo: null,
    blockedBy: null,
    formatted: false,
    fronts: [],
    file,
    problem: null,
  }
}

const isActiveProject = (fields: Readonly<Record<string, string>>): boolean => fields['type'] === 'project' && fields['status'] === 'active'

/** Every spec step's phase, read up front so the parser stays pure. */
async function phases(markdown: string, paths: SpecPaths): Promise<ReadonlyMap<string, string | null>> {
  const targets = [...new Set(markdown.split('\n').map(specTarget).filter((t): t is string => t !== null))]
  const read = await Promise.all(targets.map(async (t) => [t, await readSpecPhase(paths, t)] as const))
  return new Map(read)
}

export const interpret: Interpret = async (slug, text, paths) => {
  const { found, frontmatter, markdown } = splitFrontmatter(text)
  if (!found || !isActiveProject(frontmatter)) return null
  const project = base(slug, paths.file, frontmatter)
  const estado = parseEstado(markdown)
  const known = await phases(markdown, paths)
  const fronts = parseTimeline(markdown, (raw) => {
    const target = specTarget(raw)
    return target === null ? null : (known.get(target) ?? null)
  })
  return {
    ...project,
    statusDate: project.statusDate ?? estado.date,
    retomo: estado.retomo,
    blockedBy: estado.blocked,
    formatted: fronts !== null,
    fronts: fronts ?? [],
  }
}

async function head(path: string): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of createReadStream(path, { end: HEAD_BYTES - 1 })) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

/** A hub too big to read whole: its frontmatter decides whether it shows, with its problem. */
async function oversized(slug: string, path: string, file: string): Promise<Project | null> {
  const { found, frontmatter } = splitFrontmatter(await head(path))
  if (!found || !isActiveProject(frontmatter)) return null
  return { ...base(slug, file, frontmatter), problem: 'pasa de 1 MiB' }
}

async function readOne(slug: string, paths: VaultPaths, run: Interpret): Promise<Project | null> {
  const file = `${paths.projectsDir}/${slug}/${slug}`
  const unread = (problem: string): Project => ({ ...base(slug, file, {}), problem })
  let hub: string
  try {
    hub = await realpath(join(paths.projectsReal, slug, `${slug}.md`))
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null
    return unread(`no se pudo leer (${codeOf(error)})`)
  }
  if (!inside(paths.vaultReal, hub, CASE_INSENSITIVE)) return null
  try {
    const info = await stat(hub)
    if (!info.isFile()) return null
    if (info.size > HUB_MAX_BYTES) return await oversized(slug, hub, file)
    const text = await readFile(hub, 'utf8')
    const projectReal = join(paths.projectsReal, slug)
    try {
      return await run(slug, text, { vaultReal: paths.vaultReal, projectReal, projectsDir: paths.projectsDir, file })
    } catch {
      const { frontmatter } = splitFrontmatter(text)
      return { ...base(slug, file, frontmatter), problem: 'no se pudo interpretar' }
    }
  } catch (error) {
    return unread(`no se pudo leer (${codeOf(error)})`)
  }
}

export async function readProjects(paths: VaultPaths, run: Interpret = interpret): Promise<readonly Project[]> {
  const entries = await readdir(paths.projectsReal, { withFileTypes: true })
  const slugs = entries
    .filter((e) => e.isDirectory() || e.isSymbolicLink())
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b))
  const read = await Promise.all(slugs.map((slug) => readOne(slug, paths, run)))
  return read.filter((p): p is Project => p !== null)
}
