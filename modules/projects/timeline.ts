/**
 * «## Línea del tiempo» of a hub, read into fronts (design D3; the contract's «El formato del hub»).
 *
 * PURE AND TOTAL: no string makes it throw, and no line of the section is dropped in silence — what
 * does not follow the format is shown as it is, as a step (criterion 16). Only blank lines and
 * `%%` comments are skipped.
 *
 * It reads no file: a spec step's phase comes from `resolveSpec`, which the reader fills beforehand.
 * Lines are collected into working records and frozen into the read-only types at the end.
 */

import type { Done, Front, Group, Item, Waiting } from './types.ts'
import { clean, LINE_MAX, uniqueSlugs } from './text.ts'

export type ResolveSpec = (rawLine: string) => string | null

const SECTION = /^## Línea del tiempo\s*$/
const FENCE = /^\s*(```|~~~)/
const TASK = /^[-*+] \[( |x|X)\]\s+(.*)$/
const INDENTED = /^\s+(?:[-*+]|\d+[.)])\s+(?:\[( |x|X)\]\s+)?(.*)$/
const DATED = /^(\d{4}-\d{2}-\d{2})\s+(.*)$/
const WAITING = /(^|\s)#espera\b/
const UNDATED = /^sin fecha:\s*/i
const ROADMAP = /^hoja de ruta\b/i
const GENERAL = 'General'

interface Child {
  readonly children: string[]
}
type WorkItem = Child & { readonly text: string; readonly spec: string | null }
type WorkDone = Child & { readonly date: string | null; readonly text: string }
type WorkWaiting = Child & { readonly person: string | null; readonly what: string; readonly spec: string | null }
interface WorkGroup {
  readonly label: string
  readonly items: WorkItem[]
}
interface WorkFront {
  readonly label: string
  readonly done: WorkDone[]
  now: WorkItem | null
  readonly waiting: WorkWaiting[]
  readonly groups: WorkGroup[]
  readonly next: WorkItem[]
  readonly roadmap: WorkItem[]
  readonly undated: WorkItem[]
}
type Zone = { readonly kind: 'main' } | { readonly kind: 'roadmap' } | { readonly kind: 'group'; readonly group: WorkGroup }

interface State {
  readonly fronts: WorkFront[]
  front: WorkFront | null
  zone: Zone
  last: Child | null
}

/** The lines of the section, without its heading; `null` when the hub has none. Fences are respected. */
export function sectionLines(markdown: string): readonly string[] | null {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n').map((line) => line.slice(0, LINE_MAX))
  let inCode = false
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (FENCE.test(line)) inCode = !inCode
    else if (!inCode && start === -1 && SECTION.test(line)) start = i + 1
    else if (!inCode && start !== -1 && /^## /.test(line)) return lines.slice(start, i)
  }
  return start === -1 ? null : lines.slice(start)
}

function newFront(label: string): WorkFront {
  return { label, done: [], now: null, waiting: [], groups: [], next: [], roadmap: [], undated: [] }
}

function frontOf(state: State): WorkFront {
  if (state.front !== null) return state.front
  const front = newFront(GENERAL)
  state.fronts.push(front)
  state.front = front
  return front
}

function safeSpec(resolveSpec: ResolveSpec, raw: string): string | null {
  try {
    return resolveSpec(raw)
  } catch {
    return null
  }
}

function heading(state: State, line: string): boolean {
  const h3 = /^### (.+)$/.exec(line)
  if (h3 !== null) {
    const front = newFront(clean(h3[1] ?? '') || GENERAL)
    state.fronts.push(front)
    state.front = front
    state.zone = { kind: 'main' }
    state.last = null
    return true
  }
  const h4 = /^#### (.+)$/.exec(line)
  if (h4 === null) return false
  const label = clean(h4[1] ?? '')
  const front = frontOf(state)
  if (ROADMAP.test(label)) {
    state.zone = { kind: 'roadmap' }
  } else {
    const group: WorkGroup = { label, items: [] }
    front.groups.push(group)
    state.zone = { kind: 'group', group }
  }
  state.last = null
  return true
}

function addOpen(state: State, raw: string, resolveSpec: ResolveSpec): Child {
  const front = frontOf(state)
  const spec = safeSpec(resolveSpec, raw)
  if (state.zone.kind !== 'roadmap' && WAITING.test(raw)) {
    const text = clean(raw)
    const at = text.indexOf(' — ')
    const waiting: WorkWaiting = at === -1 ? { person: null, what: text, spec, children: [] } : { person: text.slice(0, at), what: text.slice(at + 3), spec, children: [] }
    front.waiting.push(waiting)
    return waiting
  }
  const text = clean(raw)
  if (state.zone.kind === 'roadmap') {
    const isUndated = UNDATED.test(text)
    const item: WorkItem = { text: isUndated ? text.replace(UNDATED, '') : text, spec, children: [] }
    ;(isUndated ? front.undated : front.roadmap).push(item)
    return item
  }
  const item: WorkItem = { text, spec, children: [] }
  if (state.zone.kind === 'group') state.zone.group.items.push(item)
  else if (front.now === null) front.now = item
  else front.next.push(item)
  return item
}

function addTask(state: State, mark: string, raw: string, resolveSpec: ResolveSpec): void {
  // An empty box is what Obsidian leaves after Enter: a blank line, not a blank NOW (review, MEDIUM).
  if (clean(raw) === '') return
  if (mark.toLowerCase() !== 'x') {
    state.last = addOpen(state, raw, resolveSpec)
    return
  }
  const dated = DATED.exec(raw)
  const done: WorkDone = dated === null ? { date: null, text: clean(raw), children: [] } : { date: dated[1] ?? null, text: clean(dated[2] ?? ''), children: [] }
  frontOf(state).done.push(done)
  state.last = done
}

/** A line that is not the format: a step, as it is (criterion 16). */
function addLoose(state: State, text: string): void {
  const item: WorkItem = { text: clean(text), spec: null, children: [] }
  if (item.text === '') return
  frontOf(state).next.push(item)
  state.last = item
}

function addLine(state: State, line: string, resolveSpec: ResolveSpec): void {
  if (heading(state, line)) return
  const task = TASK.exec(line)
  if (task !== null) return addTask(state, task[1] ?? ' ', task[2] ?? '', resolveSpec)
  const indented = INDENTED.exec(line)
  if (indented !== null) {
    const text = `${(indented[1] ?? '').toLowerCase() === 'x' ? '✓ ' : ''}${clean(indented[2] ?? '')}`
    if (state.last === null) return addLoose(state, indented[2] ?? '')
    state.last.children.push(text)
    return
  }
  addLoose(state, line.replace(/^[-*+]\s+/, ''))
}

const freezeItem = (item: WorkItem): Item => ({ text: item.text, spec: item.spec, children: [...item.children] })

function freeze(front: WorkFront, id: string): Front {
  return {
    id,
    label: front.label,
    done: front.done.map((d): Done => ({ date: d.date, text: d.text, children: [...d.children] })),
    now: front.now === null ? null : freezeItem(front.now),
    waiting: front.waiting.map((w): Waiting => ({ person: w.person, what: w.what, spec: w.spec, children: [...w.children] })),
    groups: front.groups.filter((g) => g.items.length > 0).map((g): Group => ({ label: g.label, items: g.items.map(freezeItem) })),
    next: front.next.map(freezeItem),
    roadmap: front.roadmap.map(freezeItem),
    undated: front.undated.map(freezeItem),
  }
}

export function parseTimeline(markdown: string, resolveSpec: ResolveSpec): readonly Front[] | null {
  const lines = sectionLines(markdown)
  if (lines === null) return null
  const state: State = { fronts: [], front: null, zone: { kind: 'main' }, last: null }
  // A `%%` that never closes hides nothing: only matched pairs are comments (nothing dropped in silence).
  const marks = lines.flatMap((line, i) => (line.trim() === '%%' ? [i] : []))
  const lastPaired = marks.length % 2 === 0 ? Infinity : (marks[marks.length - 1] ?? Infinity)
  let inComment = false
  let inCode = false
  lines.forEach((line, i) => {
    if (line.trim() === '%%' && i !== lastPaired) {
      inComment = !inComment
      return
    }
    if (FENCE.test(line)) {
      inCode = !inCode
      return
    }
    if (inComment || line.trim() === '' || /^\s*%%.*%%\s*$/.test(line)) return
    // Inside a code block nothing is format: each line is shown as it is.
    if (inCode) addLoose(state, line)
    else addLine(state, line, resolveSpec)
  })
  const ids = uniqueSlugs(state.fronts.map((f) => f.label))
  return state.fronts.map((front, i) => freeze(front, ids[i] ?? 'general'))
}
