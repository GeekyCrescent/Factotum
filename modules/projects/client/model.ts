/**
 * Every decision of the screen, pure (design D7), so `node --test` can reach it: the `.tsx` files
 * only draw what these return. Dates are compared as days, in UTC, so a change of clock never moves one.
 */

import type { Done, Front, Item, Project } from '../types.ts'
import { COPY, FILTERS } from './copy.ts'

export type FilterId = (typeof FILTERS)[number]['id']

export const STALE_AFTER_DAYS = 14
export const DONE_SHOWN = 5
const PILL_MAX = 60
const MS_PER_DAY = 86_400_000

const pad = (n: number): string => String(n).padStart(2, '0')

/** The device's own day, `YYYY-MM-DD`. */
export function todayIso(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const dayNumber = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) / MS_PER_DAY
}

export function daysSince(iso: string, today: string): number {
  return Math.round(dayNumber(today) - dayNumber(iso))
}

export function isStale(project: Project, today: string): boolean {
  return project.statusDate !== null && daysSince(project.statusDate, today) > STALE_AFTER_DAYS
}

export function touchedLabel(project: Project, today: string): string {
  if (project.statusDate === null) return COPY.unregistered
  const n = daysSince(project.statusDate, today)
  if (n > STALE_AFTER_DAYS) return COPY.stale(n)
  if (n <= 0) return COPY.today
  if (n === 1) return COPY.yesterday
  return COPY.daysAgo(n)
}

/** Most recently touched first; those with no date last; ties by name. */
export function sortProjects(projects: readonly Project[]): readonly Project[] {
  return [...projects].sort((a, b) => {
    if (a.statusDate !== b.statusDate) {
      if (a.statusDate === null) return 1
      if (b.statusDate === null) return -1
      return b.statusDate.localeCompare(a.statusDate)
    }
    return a.name.localeCompare(b.name)
  })
}

export function matchesFilter(project: Project, filter: FilterId): boolean {
  return filter === 'todas' || filter === 'espera' || project.area === filter
}

/** An open step as one line: its text and, for a spec step, its phase. */
export function itemLine(item: Item): string {
  return item.spec === null ? item.text : `${item.text} · ${item.spec}`
}

export interface RowText {
  readonly label: string
  readonly text: string
}

/** What a row says under its name (criteria 25–27). The NOW is the same text as in the detail. */
export function rowText(project: Project, today: string): RowText {
  if (project.problem !== null) return { label: COPY.problem, text: project.problem }
  if (!project.formatted) {
    return project.retomo === null ? { label: COPY.state, text: COPY.unregisteredRow } : { label: COPY.retomo, text: project.retomo }
  }
  const first = project.fronts[0]
  if (first === undefined) return { label: COPY.state, text: COPY.emptyTimeline }
  const label = isStale(project, today) ? COPY.staleNow : COPY.now
  return { label, text: first.now === null ? COPY.waitingOnly : itemLine(first.now) }
}

const shorten = (text: string): string => (text.length > PILL_MAX ? `${text.slice(0, PILL_MAX).trimEnd()}…` : text)

/** «Lalo: desplegar en QA · +4»: the first wait in front order, and how many more across all fronts. */
export function waitPill(project: Project): string | null {
  const all = project.fronts.flatMap((f) => f.waiting)
  const first = all[0]
  if (first === undefined) return null
  const more = all.length > 1 ? ` · +${all.length - 1}` : ''
  return `${first.person ?? COPY.noName}: ${shorten(first.what)}${more}`
}

export function frontsNote(project: Project): string | null {
  const first = project.fronts[0]
  if (first === undefined || project.fronts.length < 2) return null
  return `${first.label} · ${COPY.moreFronts(project.fronts.length - 1)}`
}

export interface WaitEntry {
  readonly what: string
  readonly front: string | null
  readonly slug: string
  readonly project: string
}

export interface WaitGroup {
  readonly person: string
  readonly items: readonly WaitEntry[]
}

/** Every wait of every project, grouped by person, the one who owes most first (criterion 28). */
export function waitingByPerson(projects: readonly Project[]): readonly WaitGroup[] {
  const groups = new Map<string, WaitEntry[]>()
  for (const p of projects) {
    for (const f of p.fronts) {
      for (const w of f.waiting) {
        const person = w.person ?? COPY.noName
        // The front only says something when there is more than one.
        const front = p.fronts.length > 1 ? f.label : null
        groups.set(person, [...(groups.get(person) ?? []), { what: w.what, front, slug: p.slug, project: p.name }])
      }
    }
  }
  return [...groups.entries()].map(([person, items]) => ({ person, items })).sort((a, b) => b.items.length - a.items.length)
}

export function obsidianHref(vault: string, file: string): string {
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(file)}`
}

/** The last `DONE_SHOWN` milestones in the open, the older ones folded; the hub's order is kept. */
export function splitDone(done: readonly Done[]): { readonly shown: readonly Done[]; readonly earlier: readonly Done[] } {
  const cut = Math.max(0, done.length - DONE_SHOWN)
  return { shown: done.slice(cut), earlier: done.slice(0, cut) }
}

export function frontById(project: Project, id: string | undefined): Front | undefined {
  return project.fronts.find((f) => f.id === id) ?? project.fronts[0]
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const

/** «28 nov»; with another year, «28 nov 2025». */
export function shortDate(iso: string, today: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const month = MONTHS[(m ?? 1) - 1] ?? ''
  return y === Number(today.slice(0, 4)) ? `${d} ${month}` : `${d} ${month} ${y}`
}
