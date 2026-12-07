/**
 * Small pure helpers on hub text (design D3). None of them throws on any string.
 *
 * `splitFrontmatter` is a COPY of the one in `packages/mockups/src/vault.ts`: a module may import
 * `@factotum/core` and nothing else (CLAUDE.md §1), so the two cannot share it.
 */

export interface Split {
  readonly found: boolean
  readonly frontmatter: Readonly<Record<string, string>>
  readonly markdown: string
}

/** Longest line any regex here looks at: past it, a hub line is cut, so no pattern can go quadratic. */
export const LINE_MAX = 4000

/** A quoted value loses its quotes; an unquoted one loses a YAML comment (`active # note`). */
const unquote = (value: string): string => {
  const quoted = /^(["'])(.*)\1$/.exec(value)
  return quoted === null ? value.replace(/\s+#.*$/, '') : (quoted[2] ?? '')
}

/** The `key: value` lines between a leading `---` and the next; without both fences, none. */
export function splitFrontmatter(raw: string): Split {
  const text = raw.replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  if (lines[0]?.trim() !== '---') return { found: false, frontmatter: {}, markdown: text }
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
  if (end === -1) return { found: false, frontmatter: {}, markdown: text }
  const frontmatter: Record<string, string> = {}
  let last: string | undefined
  for (const line of lines.slice(1, end)) {
    const match = /^([A-Za-z0-9_-]+):\s?(.*)$/.exec(line)
    if (match?.[1] !== undefined) {
      last = match[1]
      frontmatter[last] = unquote((match[2] ?? '').trim())
    } else if (last !== undefined && line.trim() !== '') {
      frontmatter[last] = `${frontmatter[last] ?? ''}\n${line.trim()}`.trim()
    }
  }
  return { found: true, frontmatter, markdown: lines.slice(end + 1).join('\n') }
}

/** A wikilink as the reader sees it: its alias, else the last segment of its target without the anchor. */
function linkText(inner: string): string {
  const bar = inner.indexOf('|')
  if (bar !== -1) return inner.slice(bar + 1)
  const target = inner.split('#')[0] ?? ''
  return target === '' ? inner.replace(/^#/, '') : (target.split('/').pop() ?? target)
}

/** The markdown taken out of one line (criterion 17), `#espera` included. */
export function clean(line: string): string {
  return line
    .slice(0, LINE_MAX)
    .replace(/\[\[([^\][]*)\]\]/g, (_, inner: string) => linkText(inner))
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/(^|[\s(])[*_](\S(?:[^*_\n]*\S)?)[*_](?=$|[\s).,;:])/g, '$1$2')
    .replace(/(^|\s)#espera\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A label as a URL-safe id: no accents, `[a-z0-9-]`, `general` when nothing is left. */
export function slugOf(label: string): string {
  const slug = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return slug === '' ? 'general' : slug
}

/** One slug per label, repeats numbered `-2`, `-3`… in order. */
export function uniqueSlugs(labels: readonly string[]): readonly string[] {
  const used = new Set<string>()
  return labels.map((label) => {
    const base = slugOf(label)
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)
    return id
  })
}
