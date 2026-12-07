import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clean, slugOf, splitFrontmatter, uniqueSlugs } from './text.ts'

test('splitFrontmatter reads key: value lines and drops outer quotes', () => {
  const { frontmatter, markdown } = splitFrontmatter('---\ntitle: "Matilde — Kizuna"\ntype: project\nestado: 2026-12-06\n---\n# Hub\n')
  assert.equal(frontmatter['title'], 'Matilde — Kizuna')
  assert.equal(frontmatter['type'], 'project')
  assert.equal(frontmatter['estado'], '2026-12-06')
  assert.equal(markdown, '# Hub\n')
})

test('splitFrontmatter normalises CRLF and keeps a multi-line value', () => {
  const { frontmatter, markdown } = splitFrontmatter("---\r\ntitle: 'A'\r\nrelated:\r\n  - x\r\n---\r\nbody")
  assert.equal(frontmatter['title'], 'A')
  assert.equal(frontmatter['related'], '- x')
  assert.equal(markdown, 'body')
})

test('splitFrontmatter without both fences has no frontmatter', () => {
  assert.equal(splitFrontmatter('# no fm').frontmatter['title'], undefined)
  assert.equal(splitFrontmatter('---\ntitle: x\n').markdown, '---\ntitle: x\n')
  assert.equal(splitFrontmatter('---\ntitle: x\n').found, false)
  assert.equal(splitFrontmatter('---\ntitle: x\n---\n').found, true)
})

test('clean takes the markdown out of a line (criterion 17)', () => {
  assert.equal(clean('[[specs/a/requirements|Presentaciones (6)]] y más'), 'Presentaciones (6) y más')
  assert.equal(clean('ver [[matilde-medico-app]] y [[specs/x/summary#Parte]]'), 'ver matilde-medico-app y summary')
  assert.equal(clean('**negrita** `código` ~~tachado~~'), 'negrita código tachado')
  assert.equal(clean('Lalo — algo   #espera  '), 'Lalo — algo')
  assert.equal(clean('[[#Referencia — Citas|referencia]]'), 'referencia')
  assert.equal(clean('el libro (*Systematic Trading* de Carver) y _otro_.'), 'el libro (Systematic Trading de Carver) y otro.')
  assert.equal(clean('2 * 3 * 4 y snake_case_name'), '2 * 3 * 4 y snake_case_name')
})

test('slugOf folds accents and falls back to general', () => {
  assert.equal(slugOf('App móvil (api/appmovil)'), 'app-movil-api-appmovil')
  assert.equal(slugOf('Cafetería'), 'cafeteria')
  assert.equal(slugOf('¿?'), 'general')
})

test('uniqueSlugs numbers repeats', () => {
  assert.deepEqual(uniqueSlugs(['Varios', 'varios', 'Otro']), ['varios', 'varios-2', 'otro'])
  assert.deepEqual(uniqueSlugs(['Ventas', 'Ventas', 'Ventas 2']), ['ventas', 'ventas-2', 'ventas-2-2'])
})

test('an unquoted YAML value loses its comment, a quoted one keeps its #', () => {
  const { frontmatter } = splitFrontmatter('---\nstatus: active # nota\ntitle: "A #1"\n---\n')
  assert.equal(frontmatter['status'], 'active')
  assert.equal(frontmatter['title'], 'A #1')
})

test('clean stays fast on an unclosed [[ flood', () => {
  const started = performance.now()
  clean('[['.repeat(40_000))
  assert.ok(performance.now() - started < 200)
})
