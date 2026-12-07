/**
 * The status block of a hub (design D3; «Where each project stands» in the vault manual):
 *
 *   > [!info] Estado — 2026-12-06
 *   > **Lo último:** …
 *   > **Dónde retomo:** …
 *   > **Bloqueado por:** nada | …
 *
 * Pure and total. Hubs half-way through conversion carry older, longer blocks: the FIRST
 * «Dónde retomo» and the FIRST «Bloqueado por» are taken, and nothing is invented.
 */

import { clean } from './text.ts'

export interface Estado {
  readonly date: string | null
  readonly retomo: string | null
  readonly blocked: string | null
}

const HEADER = /^>\s*\[![\w-]+(?:\|[^\]]*)?\]\s*Estado\s+—\s*(.*)$/
const LABEL = /^\*\*([^*]+?):\*\*\s*(.*)$/
const RETOMO = /^Dónde retomo$/i
const BLOCKED = /^Bloqueado por(?:\s+(.*))?$/i
const NOTHING = /^nada\.?$/i
/** Whole: the screen clamps it, the text is never cut here (review, MEDIUM). */
function cut(text: string): string | null {
  const line = clean(text)
  return line === '' ? null : line
}

/** The lines of the first state callout, without their `>`; `null` when there is none. */
function calloutOf(lines: readonly string[]): { header: string; body: readonly string[] } | null {
  const at = lines.findIndex((line) => HEADER.test(line))
  if (at === -1) return null
  const body: string[] = []
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith('>')) break
    body.push(line.replace(/^>\s?/, ''))
  }
  return { header: HEADER.exec(lines[at] ?? '')?.[1] ?? '', body }
}

/** The text of the first line whose label matches, with the lines that continue it. */
function field(body: readonly string[], label: RegExp): string | null {
  for (let i = 0; i < body.length; i++) {
    const match = LABEL.exec(body[i] ?? '')
    const name = match?.[1]?.trim()
    if (match === null || name === undefined) continue
    const labelled = label.exec(name)
    if (labelled === null) continue
    const prefix = labelled[1]?.trim() ?? ''
    const parts = [prefix === '' ? (match[2] ?? '') : `${prefix}: ${match[2] ?? ''}`]
    for (const next of body.slice(i + 1)) {
      if (next.trim() === '' || LABEL.test(next)) break
      parts.push(next.replace(/^\s*(?:[-*+]|\d+\.)\s+/, ''))
    }
    return cut(parts.join(' '))
  }
  return null
}

export function parseEstado(markdown: string): Estado {
  const callout = calloutOf(markdown.replace(/\r\n/g, '\n').split('\n'))
  if (callout === null) return { date: null, retomo: null, blocked: null }
  const date = /^(\d{4}-\d{2}-\d{2})\b/.exec(callout.header.trim())?.[1] ?? null
  const blocked = field(callout.body, BLOCKED)
  return {
    date,
    retomo: field(callout.body, RETOMO),
    blocked: blocked === null || NOTHING.test(blocked) ? null : blocked,
  }
}
