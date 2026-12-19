import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTimeline } from './timeline.ts'

const none = (): null => null
const hub = (...lines: string[]): string => ['# Hub', '', '> [!info] Estado — 2026-12-06', '', '## Línea del tiempo', '', ...lines, '', '## Stack', '- [ ] no es de la línea'].join('\n')

test('no section: null (criterion 9)', () => {
  assert.equal(parseTimeline('# Hub\n\n## Próximos pasos\n- [ ] algo', none), null)
})

test('an empty section is formatted with no fronts', () => {
  assert.deepEqual(parseTimeline(hub(), none), [])
})

test('without ### there is one front «General» (criterion 10)', () => {
  const fronts = parseTimeline(hub('- [ ] uno', '- [ ] dos'), none)
  assert.equal(fronts?.length, 1)
  assert.equal(fronts?.[0]?.label, 'General')
  assert.equal(fronts?.[0]?.id, 'general')
  assert.equal(fronts?.[0]?.now?.text, 'uno')
  assert.deepEqual(fronts?.[0]?.next.map((i) => i.text), ['dos'])
})

test('#### before any ### also falls into «General»', () => {
  const fronts = parseTimeline(hub('#### Hoja de ruta', '- [ ] luego'), none)
  assert.equal(fronts?.[0]?.label, 'General')
  assert.equal(fronts?.[0]?.now, null)
  assert.deepEqual(fronts?.[0]?.roadmap.map((i) => i.text), ['luego'])
})

test('one front per ###, in order, with unique ids; lines before the first ### go to «General»', () => {
  const fronts = parseTimeline(hub('- [ ] suelto', '### Cafetería', '- [ ] a', '### Varios', '- [ ] b', '### varios', '- [ ] c'), none)
  assert.deepEqual(fronts?.map((f) => [f.id, f.label]), [['general', 'General'], ['cafeteria', 'Cafetería'], ['varios', 'Varios'], ['varios-2', 'varios']])
})

test('done items keep their date; a done item without one is kept with null (criterion 11)', () => {
  const [front] = parseTimeline(hub('- [x] 2026-11-28 Lotes 1 a 4 en master (#2836)', '- [X] sin fecha', '- [ ] ahora'), none) ?? []
  assert.deepEqual(front?.done.map((d) => [d.date, d.text]), [['2026-11-28', 'Lotes 1 a 4 en master (#2836)'], [null, 'sin fecha']])
})

test('NOW is the first open item that is not #espera (criterion 12)', () => {
  const [front] = parseTimeline(hub('- [ ] Lalo — desplegar #espera', '- [ ] contestar', '- [ ] otra'), none) ?? []
  assert.equal(front?.now?.text, 'contestar')
  assert.deepEqual(front?.next.map((i) => i.text), ['otra'])
  assert.equal(front?.waiting.length, 1)
})

test('when every open item before the roadmap waits, there is no NOW', () => {
  const [front] = parseTimeline(hub('- [ ] Ana — QA #espera', '#### Hoja de ruta', '- [ ] luego'), none) ?? []
  assert.equal(front?.now, null)
})

test('waiting: person before « — », #espera anywhere and hidden (criterion 13)', () => {
  const [front] = parseTimeline(hub('- [ ] #espera Lalo — ¿quién timbra? — P1', '- [ ] algo sin persona #espera'), none) ?? []
  assert.deepEqual(front?.waiting.map((w) => [w.person, w.what]), [['Lalo', '¿quién timbra? — P1'], [null, 'algo sin persona']])
})

test('#### Hoja de ruta, and «Sin fecha:» apart without the prefix (criterion 14)', () => {
  const [front] = parseTimeline(hub('- [ ] ahora', '#### Hoja de ruta', '- [ ] Cobros', '- [ ] Sin fecha: mejoras de mesas', '- [ ] Inventario'), none) ?? []
  assert.deepEqual(front?.roadmap.map((i) => i.text), ['Cobros', 'Inventario'])
  assert.deepEqual(front?.undated.map((i) => i.text), ['mejoras de mesas'])
})

test('another #### is a conditioned group that never gives the NOW (criterion 15)', () => {
  const [front] = parseTimeline(hub('#### Cuando Lalo despliegue en QA', '- [ ] probar en tabletas', '- [ ] Lalo — algo #espera'), none) ?? []
  assert.equal(front?.now, null)
  assert.deepEqual(front?.groups.map((g) => [g.label, g.items.map((i) => i.text)]), [['Cuando Lalo despliegue en QA', ['probar en tabletas']]])
  assert.equal(front?.waiting.length, 1)
})

test('a group with no items is not shown', () => {
  const [front] = parseTimeline(hub('### A', '#### Cuando algo', '#### Hoja de ruta', '- [ ] x'), none) ?? []
  assert.deepEqual(front?.groups, [])
})

test('nothing is dropped: indented lines are children of the line before, prose is a step (criterion 16)', () => {
  const [front] = parseTimeline(
    hub(
      'Un párrafo suelto.',
      '- [x] 2026-12-01 hito',
      '  - detalle del hito',
      '- [ ] Lalo — QA #espera',
      '    - [x] secreto puesto',
      '- [ ] ahora',
      '  1. paso uno',
      '- viñeta sin casilla',
      '%% comentario %%',
      '#### Hoja de ruta',
      '- [ ] etapa',
      '  - sub etapa',
    ),
    none,
  ) ?? []
  assert.deepEqual(front?.done[0]?.children, ['detalle del hito'])
  assert.deepEqual(front?.waiting[0]?.children, ['✓ secreto puesto'])
  assert.deepEqual(front?.now?.children, ['paso uno'])
  assert.deepEqual(front?.next.map((i) => i.text), ['Un párrafo suelto.', 'viñeta sin casilla'])
  assert.deepEqual(front?.roadmap[0]?.children, ['sub etapa'])
})

test('an indented line right after a heading has nothing to hang from and becomes a step', () => {
  const [front] = parseTimeline(hub('### A', '  - huérfana'), none) ?? []
  assert.deepEqual(front?.next.map((i) => i.text), ['huérfana'])
})

test('the section ends at the next ## outside a code block (criterion 18)', () => {
  const [front] = parseTimeline(hub('- [ ] ahora', '```', '## no corta', '```', '- [ ] sigue'), none) ?? []
  assert.deepEqual(front?.next.map((i) => i.text), ['## no corta', 'sigue'])
})

test('a ## Línea del tiempo inside a code block is not the section', () => {
  assert.equal(parseTimeline('```\n## Línea del tiempo\n- [ ] x\n```\n', none), null)
})

test('multi-line %% comments are skipped', () => {
  const [front] = parseTimeline(hub('%%', '- [ ] oculto', '%%', '- [ ] visible'), none) ?? []
  assert.equal(front?.now?.text, 'visible')
  assert.equal(front?.next.length, 0)
})

test('spec steps get their phase from the resolver, open items only', () => {
  const resolve = (raw: string): string | null => (raw.includes('[[specs/') ? 'en curso · 2/9' : null)
  const [front] = parseTimeline(hub('- [x] 2026-12-01 [[specs/a/summary|A]] cerrado', '- [ ] [[specs/b/requirements|B]]', '- [ ] Ana — revisar [[specs/c/tasks|C]] #espera'), resolve) ?? []
  assert.equal(front?.now?.text, 'B')
  assert.equal(front?.now?.spec, 'en curso · 2/9')
  assert.equal(front?.waiting[0]?.spec, 'en curso · 2/9')
  assert.equal(front?.done[0]?.text, 'A cerrado')
})

test('a resolver that throws costs only the phase', () => {
  const [front] = parseTimeline(hub('- [ ] [[specs/b/requirements|B]]'), () => {
    throw new Error('boom')
  }) ?? []
  assert.equal(front?.now?.spec, null)
})

test('CRLF hubs parse the same', () => {
  const [front] = parseTimeline(hub('- [ ] uno').replace(/\n/g, '\r\n'), none) ?? []
  assert.equal(front?.now?.text, 'uno')
})

test('the real kizuna shape: NOW, waits, a group and a roadmap in one front', () => {
  const [front] = parseTimeline(
    hub(
      '### Cafetería',
      '- [x] 2026-11-25 Diagnóstico v2 → [[specs/cafeteria/diagnostico|diagnóstico]]',
      '- [ ] Mandarle a Lalo el mensaje de lo nuevo',
      '- [ ] Lalo — desplegar en QA lo de master. Detalle en [[specs/cafeteria/pendientes|pendientes]] #espera',
      '- [ ] Contestar las preguntas',
      '#### Cuando Lalo despliegue en QA',
      '- [ ] Confirmar las comandas',
      '#### Hoja de ruta',
      '- [ ] Cobros',
    ),
    none,
  ) ?? []
  assert.equal(front?.now?.text, 'Mandarle a Lalo el mensaje de lo nuevo')
  assert.equal(front?.waiting[0]?.what, 'desplegar en QA lo de master. Detalle en pendientes')
  assert.deepEqual(front?.next.map((i) => i.text), ['Contestar las preguntas'])
  assert.equal(front?.groups[0]?.items[0]?.text, 'Confirmar las comandas')
  assert.equal(front?.roadmap[0]?.text, 'Cobros')
})

test('an empty box is a blank line, not a blank NOW', () => {
  const [front] = parseTimeline(hub('- [ ] ', '- [x] ', '- [ ] real'), none) ?? []
  assert.equal(front?.now?.text, 'real')
  assert.equal(front?.done.length, 0)
})

test('a %% that never closes hides nothing', () => {
  const [front] = parseTimeline(hub('- [ ] uno', '%%', '- [ ] dos'), none) ?? []
  assert.deepEqual([front?.now?.text, ...(front?.next.map((i) => i.text) ?? [])], ['uno', '%%', 'dos'])
})

test('inside a code block within the section nothing is format', () => {
  const [front] = parseTimeline(hub('- [ ] ahora', '```', '### no es frente', '- [ ] no es tarea', '```'), none) ?? []
  assert.equal(parseTimeline(hub('- [ ] ahora', '```', '### no es frente', '```'), none)?.length, 1)
  assert.deepEqual(front?.next.map((i) => i.text), ['### no es frente', '- [ ] no es tarea'])
})

test('a pathological line stays fast (no quadratic regex)', () => {
  const started = performance.now()
  parseTimeline(hub(`- [ ] ${'[['.repeat(40_000)}`, `- [ ] ${'summary.md '.repeat(20_000)}`), none)
  assert.ok(performance.now() - started < 500, `took ${Math.round(performance.now() - started)} ms`)
})
