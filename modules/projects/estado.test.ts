import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEstado } from './estado.ts'

const block = (...lines: string[]): string => ['# Hub', '', 'Intro.', '', ...lines, '', '## Otra'].join('\n')

test('the three lines of a status block (criterion 19)', () => {
  const e = parseEstado(
    block(
      '> [!info] Estado — 2026-12-06',
      '> **Lo último:** algo.',
      '> **Dónde retomo:** mandar el mensaje a Lalo.',
      '> **Bloqueado por:** nada propio. QA espera que Lalo despliegue.',
    ),
  )
  assert.deepEqual(e, { date: '2026-12-06', retomo: 'mandar el mensaje a Lalo.', blocked: 'nada propio. QA espera que Lalo despliegue.' })
})

test('«nada» alone is no block; with or without the dot', () => {
  assert.equal(parseEstado(block('> [!success] Estado — 2026-12-01', '> **Bloqueado por:** nada.')).blocked, null)
  assert.equal(parseEstado(block('> [!success] Estado — 2026-12-01', '> **Bloqueado por:** Nada')).blocked, null)
  assert.equal(parseEstado(block('> [!info] Estado — 2026-12-01', '> **Bloqueado por:** nada registrado en el hub.')).blocked, 'nada registrado en el hub.')
})

test('the block label may carry words before the colon, and they are kept', () => {
  const e = parseEstado(block('> [!danger] Estado — 2026-11-20', '> **Bloqueado por TRES candados:** que aprueben el backend.'))
  assert.equal(e.blocked, 'TRES candados: que aprueben el backend.')
})

test('«sin registrar», with or without more words, has no date', () => {
  assert.equal(parseEstado(block('> [!question] Estado — sin registrar', '> Nada en el hub.')).date, null)
  const e = parseEstado(block('> [!question] Estado — sin registrar, y las dos fechas ya pasaron', '> **Dónde retomo:** ver si sigue.'))
  assert.equal(e.date, null)
  assert.equal(e.retomo, 'ver si sigue.')
})

test('the FIRST «Dónde retomo» wins, continuation lines and bullets are joined', () => {
  const e = parseEstado(
    block(
      '> [!warning] Estado — 2026-12-01',
      '> **2026-12-01: El tablero vive en la Mac.**',
      '> **Dónde retomo:** las dos tareas del tablero.',
      '> - Medir en el teléfono.',
      '> - Probar desde la Mac.',
      '>',
      '> **Dónde retomo:** otra cosa vieja.',
    ),
  )
  assert.equal(e.retomo, 'las dos tareas del tablero. Medir en el teléfono. Probar desde la Mac.')
})

test('a long retomo is kept whole: the screen clamps it', () => {
  const e = parseEstado(block('> [!info] Estado — 2026-12-01', `> **Dónde retomo:** ${'a'.repeat(400)}`))
  assert.equal(e.retomo?.length, 400)
})

test('«Bloqueado porque…» is not the block label', () => {
  assert.equal(parseEstado(block('> [!info] Estado — 2026-12-01', '> **Bloqueado porque falta:** x')).blocked, null)
})

test('no status block at all', () => {
  assert.deepEqual(parseEstado('# Hub\n\nNada.'), { date: null, retomo: null, blocked: null })
})

test('a block that is not the state callout is ignored; the first state callout counts', () => {
  const e = parseEstado(['> [!note] Otra cosa', '> **Dónde retomo:** no', '', '> [!info|wide] Estado — 2026-10-01', '> **Dónde retomo:** sí'].join('\n'))
  assert.equal(e.date, '2026-10-01')
  assert.equal(e.retomo, 'sí')
})

test('a date with words after it keeps the date', () => {
  assert.equal(parseEstado(block('> [!info] Estado — 2026-12-04 (piloto)')).date, '2026-12-04')
})
