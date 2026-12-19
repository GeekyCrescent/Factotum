/**
 * A spec step's progress, read from its folder (design D4; the contract's «Specs como pasos»).
 *
 * The hub gives the ORDER, the spec folder the PROGRESS. The spec's own `status:` is not read: it says
 * `active` even on closed ones. Writing the spec is not progress on the spec (criterion 22), so the
 * boxes that write or close it are left out of the count.
 *
 * READ ONLY, and never outside the vault: the target is resolved to its real path and must stay
 * inside (criterion 8). Any failure costs the phase, never the project.
 */

import { readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { CASE_INSENSITIVE, inside } from './paths.ts'
import { LINE_MAX } from './text.ts'

const LINK = /\[\[([^\][]+)\]\]/g
const SPEC_FILE = /\/(requirements|design|tasks|summary|brief)(\.md)?$/
const BOX = /^\s*[-*+] \[( |x|X)\]\s*(.*)$/
const ID = /^\*{0,2}([A-Z]?)\d+[a-z]?\.\*{0,2}\s*/
const CLOSING = /\/(create|close)-spec\b/
const SUMMARY_CLOSE = /summary\.md.*\/close-spec\b/
const WRITING = /^(escribir|redactar|reescribir|actualizar)\b[^.]*(?<![-\w])(spec|summary\.md|requirements\.md|design\.md|tasks\.md)(?![\w-])/i
const TASKS_MAX_BYTES = 1024 * 1024

export interface SpecPaths {
  readonly vaultReal: string
  readonly projectReal: string
  readonly projectsDir: string
}

export interface Count {
  readonly done: number
  readonly total: number
}

/** The folder of the first link into `specs/`, as written; `null` when the line links to none. */
export function specTarget(raw: string): string | null {
  for (const match of raw.slice(0, LINE_MAX).matchAll(LINK)) {
    const target = (match[1] ?? '').split('|')[0]?.split('#')[0]?.trim() ?? ''
    if (!/(^|\/)specs\//.test(target)) continue
    let folder = target.replace(/\.md$/, '').replace(SPEC_FILE, '')
    while (folder.endsWith('/')) folder = folder.slice(0, -1)
    return folder
  }
  return null
}

/** A box that writes or closes the spec rather than doing its work (criterion 22, S9). */
export function isSpecWriting(raw: string): boolean {
  const text = raw.slice(0, LINE_MAX)
  const id = ID.exec(text)
  const isClosingBlock = id?.[1] === 'Z'
  if ((isClosingBlock && CLOSING.test(text)) || SUMMARY_CLOSE.test(text)) return true
  return WRITING.test(text.replace(ID, '').replace(/`/g, ''))
}

export function countTasks(text: string): Count {
  let done = 0
  let total = 0
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const box = BOX.exec(line)
    if (box === null || isSpecWriting(box[2] ?? '')) continue
    total++
    if ((box[1] ?? ' ').toLowerCase() === 'x') done++
  }
  return { done, total }
}

/** The contract's table, plus the pilot's rule: a summary with nothing ticked is simply closed. */
export function phaseOf(tasks: Count | null, hasSummary: boolean): string {
  if (tasks === null) return hasSummary ? 'cerrado' : 'en escritura'
  const { done, total } = tasks
  // A tasks.md with nothing to count is still being written.
  if (total === 0) return hasSummary ? 'cerrado' : 'en escritura'
  if (hasSummary) return done > 0 && done < total ? `cerrado · ${total - done} sueltas` : 'cerrado'
  if (done === 0) return `listo · 0/${total}`
  return `en curso · ${done}/${total}`
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** The real folder of a target, if it is a folder inside the vault; else `null`. */
async function folderOf(paths: SpecPaths, target: string): Promise<string | null> {
  const base = target.startsWith('specs/') ? paths.projectReal : target.startsWith(`${paths.projectsDir}/`) ? paths.vaultReal : null
  if (base === null) return null
  try {
    const folder = await realpath(join(base, target))
    if (!inside(paths.vaultReal, folder, CASE_INSENSITIVE) || !(await stat(folder)).isDirectory()) return null
    return folder
  } catch {
    return null
  }
}

export async function readSpecPhase(paths: SpecPaths, target: string): Promise<string | null> {
  const folder = await folderOf(paths, target)
  if (folder === null) return null
  const [hasRequirements, hasTasks, hasSummary] = await Promise.all(['requirements.md', 'tasks.md', 'summary.md'].map((name) => isFile(join(folder, name))))
  if (!hasRequirements && !hasTasks && !hasSummary) return null
  if (!hasTasks) return phaseOf(null, hasSummary === true)
  try {
    // The file too, by its real path: a `tasks.md` that is a link out of the vault is not read.
    const file = await realpath(join(folder, 'tasks.md'))
    if (!inside(paths.vaultReal, file, CASE_INSENSITIVE) || (await stat(file)).size > TASKS_MAX_BYTES) return null
    return phaseOf(countTasks(await readFile(file, 'utf8')), hasSummary === true)
  } catch {
    return null
  }
}
