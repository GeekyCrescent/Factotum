import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import type { Front, Project } from '../types.ts'
import {
  daysSince,
  frontsNote,
  isStale,
  matchesFilter,
  obsidianHref,
  rowText,
  sortProjects,
  splitDone,
  todayIso,
  touchedLabel,
  waitPill,
  waitingByPerson,
} from './model.ts'

const front = (over: Partial<Front> = {}): Front => ({
  id: 'general',
  label: 'General',
  done: [],
  now: null,
  waiting: [],
  groups: [],
  next: [],
  roadmap: [],
  undated: [],
  ...over,
})

const project = (over: Partial<Project> = {}): Project => ({
  slug: 'p',
  name: 'P',
  area: 'trabajo',
  domain: 'day-job',
  statusDate: '2026-12-06',
  retomo: null,
  blockedBy: null,
  formatted: true,
  fronts: [front({ now: { text: 'ahora', spec: null, children: [] } })],
  file: '01-projects/p/p',
  problem: null,
  ...over,
})

const TODAY = '2026-12-07'

test('todayIso is the device\'s local day', () => {
  assert.equal(todayIso(new Date(2026, 11, 7, 23, 59)), '2026-12-07')
  assert.equal(todayIso(new Date(2026, 0, 3, 0, 1)), '2026-01-03')
})

test('daysSince counts whole days, across a month', () => {
  assert.equal(daysSince('2026-12-07', TODAY), 0)
  assert.equal(daysSince('2026-11-30', TODAY), 7)
  assert.equal(daysSince('2026-12-08', TODAY), -1)
})

test('touchedLabel and the 14-day stale line (criteria 25, 26)', () => {
  assert.equal(touchedLabel(project({ statusDate: TODAY }), TODAY), 'hoy')
  assert.equal(touchedLabel(project({ statusDate: '2026-12-06' }), TODAY), 'ayer')
  assert.equal(touchedLabel(project({ statusDate: '2026-11-30' }), TODAY), 'hace 7 días')
  assert.equal(touchedLabel(project({ statusDate: '2026-11-23' }), TODAY), 'hace 14 días')
  assert.equal(isStale(project({ statusDate: '2026-11-23' }), TODAY), false)
  assert.equal(touchedLabel(project({ statusDate: '2026-11-22' }), TODAY), 'parado · 15 días')
  assert.equal(isStale(project({ statusDate: '2026-11-22' }), TODAY), true)
  assert.equal(touchedLabel(project({ statusDate: null }), TODAY), 'sin registrar')
  assert.equal(isStale(project({ statusDate: null }), TODAY), false)
  assert.equal(touchedLabel(project({ statusDate: '2026-12-09' }), TODAY), 'hoy')
})

test('sortProjects: most recent first, undated last, ties by name (criterion 25)', () => {
  const sorted = sortProjects([
    project({ slug: 'a', name: 'Zeta', statusDate: '2026-12-01' }),
    project({ slug: 'b', name: 'Beta', statusDate: null }),
    project({ slug: 'c', name: 'Alfa', statusDate: '2026-12-01' }),
    project({ slug: 'd', name: 'Delta', statusDate: '2026-12-06' }),
    project({ slug: 'e', name: 'Alfa2', statusDate: null }),
  ])
  assert.deepEqual(sorted.map((p) => p.slug), ['d', 'c', 'a', 'e', 'b'])
})

test('filters: Trabajo, Uni, Personal takes the rest (criterion 28)', () => {
  assert.equal(matchesFilter(project({ area: 'trabajo' }), 'trabajo'), true)
  assert.equal(matchesFilter(project({ area: 'uni' }), 'trabajo'), false)
  assert.equal(matchesFilter(project({ area: 'personal' }), 'personal'), true)
  assert.equal(matchesFilter(project({ area: 'uni' }), 'todas'), true)
  assert.equal(matchesFilter(project({ area: 'uni' }), 'espera'), true)
})

test('rowText: problem, unformatted, unregistered, empty, now, stale, waiting only (criteria 25–27)', () => {
  assert.deepEqual(rowText(project({ problem: 'pasa de 1 MiB' }), TODAY), { label: 'Problema', text: 'pasa de 1 MiB' })
  assert.deepEqual(rowText(project({ formatted: false, fronts: [], retomo: 'seguir' }), TODAY), { label: 'Dónde retomo', text: 'seguir' })
  assert.deepEqual(rowText(project({ formatted: false, fronts: [], retomo: null }), TODAY), { label: 'Estado', text: 'Sin registrar: el hub no dice dónde va.' })
  assert.deepEqual(rowText(project({ fronts: [] }), TODAY), { label: 'Estado', text: 'Línea del tiempo vacía.' })
  assert.deepEqual(rowText(project(), TODAY), { label: 'Ahora', text: 'ahora' })
  assert.deepEqual(rowText(project({ statusDate: '2026-10-01' }), TODAY), { label: 'Lo dejaste en', text: 'ahora' })
  assert.deepEqual(rowText(project({ fronts: [front()] }), TODAY), { label: 'Ahora', text: 'Nada tuyo: este frente espera a otros.' })
})

test('rowText carries a spec step\'s phase, the same text as the detail', () => {
  const p = project({ fronts: [front({ now: { text: 'Presentaciones', spec: 'listo · 0/25', children: [] } })] })
  assert.deepEqual(rowText(p, TODAY), { label: 'Ahora', text: 'Presentaciones · listo · 0/25' })
})

test('waitPill: the first wait in front order, +N across every front (criterion 25)', () => {
  const p = project({
    fronts: [
      front({ id: 'a', waiting: [] }),
      front({ id: 'b', waiting: [{ person: 'Lalo', what: 'desplegar en QA', spec: null, children: [] }, { person: 'Lalo', what: 'otra', spec: null, children: [] }] }),
      front({ id: 'c', waiting: [{ person: 'Jefe', what: 'OK', spec: null, children: [] }] }),
    ],
  })
  assert.equal(waitPill(p), 'Lalo: desplegar en QA · +2')
  assert.equal(waitPill(project()), null)
  const long = project({ fronts: [front({ waiting: [{ person: null, what: 'x'.repeat(80), spec: null, children: [] }] })] })
  assert.equal(waitPill(long), `Sin nombre: ${'x'.repeat(60)}…`)
})

test('frontsNote: the first front and «+N frentes» when there are more', () => {
  assert.equal(frontsNote(project()), null)
  assert.equal(frontsNote(project({ fronts: [front({ label: 'Cafetería' }), front(), front()] })), 'Cafetería · +2 frentes')
  assert.equal(frontsNote(project({ fronts: [front({ label: 'Cafetería' }), front()] })), 'Cafetería · +1 frente')
})

test('waitingByPerson: every wait of every project, the one who owes most first (criterion 28)', () => {
  const groups = waitingByPerson([
    project({ slug: 'k', name: 'Kizuna', fronts: [front({ label: 'Caf', waiting: [{ person: 'Lalo', what: 'a', spec: null, children: [] }, { person: null, what: 'b', spec: null, children: [] }] }), front({ label: 'Otro' })] }),
    project({ slug: 'm', name: 'Mi', fronts: [front({ waiting: [{ person: 'Lalo', what: 'c', spec: null, children: [] }] })] }),
  ])
  assert.deepEqual(groups.map((g) => [g.person, g.items.map((i) => `${i.slug}/${i.front}/${i.what}`)]), [
    ['Lalo', ['k/Caf/a', 'm/null/c']],
    ['Sin nombre', ['k/Caf/b']],
  ])
})

test('obsidianHref encodes the vault and the file (criterion 30)', () => {
  assert.equal(obsidianHref('Personal', '01-projects/matilde-kizuna/matilde-kizuna'), 'obsidian://open?vault=Personal&file=01-projects%2Fmatilde-kizuna%2Fmatilde-kizuna')
  assert.equal(obsidianHref('Mi Vault', 'a b/c'), 'obsidian://open?vault=Mi%20Vault&file=a%20b%2Fc')
})

test('splitDone: the last five in the open, the rest folded, order kept', () => {
  const done = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ date: `2026-12-0${n}`, text: `h${n}`, children: [] }))
  const { shown, earlier } = splitDone(done)
  assert.deepEqual(shown.map((d) => d.text), ['h3', 'h4', 'h5', 'h6', 'h7'])
  assert.deepEqual(earlier.map((d) => d.text), ['h1', 'h2'])
  assert.deepEqual(splitDone(done.slice(0, 2)).earlier, [])
})

test('no «—» in the screen\'s own copy (criterion 36)', async () => {
  const source = await readFile(new URL('./copy.ts', import.meta.url), 'utf8')
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  assert.equal(code.includes('—'), false)
})

test('shortDate drops the year only when it is this year', async () => {
  const { shortDate, frontById, itemLine } = await import('./model.ts')
  assert.equal(shortDate('2026-11-28', TODAY), '28 nov')
  assert.equal(shortDate('2025-01-03', TODAY), '3 ene 2025')
  const p = project({ fronts: [front({ id: 'a' }), front({ id: 'b' })] })
  assert.equal(frontById(p, 'b')?.id, 'b')
  assert.equal(frontById(p, 'zz')?.id, 'a')
  assert.equal(itemLine({ text: 'x', spec: null, children: [] }), 'x')
})
