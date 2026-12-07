import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { countTasks, isSpecWriting, phaseOf, readSpecPhase, specTarget } from './spec-phase.ts'

test('specTarget: the first link into specs/, without alias, anchor, file or .md (criterion 23)', () => {
  assert.equal(specTarget('- [ ] [[specs/cafeteria/2026-12-03-presentaciones/requirements|Presentaciones (6)]]'), 'specs/cafeteria/2026-12-03-presentaciones')
  assert.equal(specTarget('ver [[matilde-medico-app]] y [[specs/x/summary.md#Parte]]'), 'specs/x')
  assert.equal(specTarget('[[01-projects/p/specs/y/tasks]]'), '01-projects/p/specs/y')
  assert.equal(specTarget('[[specs/cafeteria/2026-12-01-lote6|Lote 6]]'), 'specs/cafeteria/2026-12-01-lote6')
  assert.equal(specTarget('[[specs/a/brief]]'), 'specs/a')
  assert.equal(specTarget('sin enlaces'), null)
  assert.equal(specTarget('[[otra-nota]]'), null)
})

test('isSpecWriting: writing or closing the spec does not count (criterion 22)', () => {
  // This spec's own Z2, and the house's usual one.
  assert.equal(isSpecWriting('Z2. Escribir summary.md con /close-spec.'), true)
  assert.equal(isSpecWriting('Z3. Escribir `summary.md` con `/close-spec`.'), true)
  assert.equal(isSpecWriting('**Z4.** Correr /close-spec'), true)
  assert.equal(isSpecWriting('Escribir el spec de inventario'), true)
  assert.equal(isSpecWriting('B2. Reescribir el design.md con §6'), true)
  assert.equal(isSpecWriting('Actualizar tasks.md con lo medido'), true)
})

test('isSpecWriting: real work that only mentions a command counts', () => {
  // kizuna/specs/cafeteria/2026-12-03-factura-global-configurable/tasks.md A2 and A5.
  assert.equal(isSpecWriting('A2. Medido (2026-12-03, `/validate-spec`): solo `baja()` escribe `principal`; `separar()` la'), false)
  assert.equal(isSpecWriting('A5. Medido (2026-12-03, `/validate-spec`): el alcance `cafeteria_quiosco` no incluye'), false)
  // factotum/specs/2026-09-30-titulos-con-ia C1, jarvis/specs/taller-de-prompt D1.
  assert.equal(isSpecWriting('C1. `titler/prompt.ts` + test: la envoltura empieza por `<task>`; con `/create-spec algo`, el'), false)
  assert.equal(isSpecWriting('D1. Escribir el `mejorador` de `create-spec` en `agents.json`: qué compone un brief útil, y'), false)
  assert.equal(isSpecWriting('B1. Escribir `sql/NNNN_caf.sql` (design §3), idempotente'), false)
  assert.equal(isSpecWriting('Z1. Verificar todos los criterios de aceptación de requirements.md §4.'), false)
})

test('countTasks counts every box at any indent, except the ones that write the spec', () => {
  const text = ['- [x] A1. uno', '  - [ ] A2. dos', '- [X] A3. tres', '- [ ] Z2. Escribir summary.md con /close-spec.', '- texto', '* [ ] B1. cuatro'].join('\n')
  assert.deepEqual(countTasks(text), { done: 2, total: 4 })
})

test('phaseOf: the contract table plus the pilot rule (criterion 21)', () => {
  assert.equal(phaseOf(null, false), 'en escritura')
  assert.equal(phaseOf(null, true), 'cerrado')
  assert.equal(phaseOf({ done: 0, total: 12 }, false), 'listo · 0/12')
  assert.equal(phaseOf({ done: 4, total: 12 }, false), 'en curso · 4/12')
  assert.equal(phaseOf({ done: 12, total: 12 }, false), 'en curso · 12/12')
  assert.equal(phaseOf({ done: 0, total: 39 }, true), 'cerrado')
  assert.equal(phaseOf({ done: 39, total: 39 }, true), 'cerrado')
  assert.equal(phaseOf({ done: 30, total: 39 }, true), 'cerrado · 9 sueltas')
  assert.equal(phaseOf({ done: 0, total: 0 }, false), 'en escritura')
  assert.equal(phaseOf({ done: 0, total: 0 }, true), 'cerrado')
})

async function vault() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'factotum-projects-spec-')))
  const project = join(root, '01-projects', 'p')
  await mkdir(join(project, 'specs', 'a'), { recursive: true })
  await writeFile(join(project, 'specs', 'a', 'requirements.md'), '# r')
  await writeFile(join(project, 'specs', 'a', 'tasks.md'), '- [x] A1. uno\n- [ ] A2. dos\n- [ ] Z2. Escribir summary.md con /close-spec.\n')
  await mkdir(join(project, 'specs', 'closed'), { recursive: true })
  await writeFile(join(project, 'specs', 'closed', 'summary.md'), '# s')
  await writeFile(join(project, 'specs', 'closed', 'tasks.md'), '- [ ] A1\n')
  await mkdir(join(project, 'specs', 'empty'), { recursive: true })
  return { root, project, paths: { vaultReal: root, projectReal: project, projectsDir: '01-projects' } }
}

test('readSpecPhase reads the folder, relative to the project or to the vault', async () => {
  const { paths } = await vault()
  assert.equal(await readSpecPhase(paths, 'specs/a'), 'en curso · 1/2')
  assert.equal(await readSpecPhase(paths, '01-projects/p/specs/a'), 'en curso · 1/2')
  assert.equal(await readSpecPhase(paths, 'specs/closed'), 'cerrado')
})

test('readSpecPhase: a folder with none of the three files, a missing one, or another root has no phase', async () => {
  const { paths } = await vault()
  assert.equal(await readSpecPhase(paths, 'specs/empty'), null)
  assert.equal(await readSpecPhase(paths, 'specs/nope'), null)
  assert.equal(await readSpecPhase(paths, 'otra/specs/a'), null)
})

test('readSpecPhase never leaves the vault: .. and a symlink out (criterion 8)', async () => {
  const { root, project, paths } = await vault()
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'factotum-projects-out-')))
  await mkdir(join(outside, 'specs', 'x'), { recursive: true })
  await writeFile(join(outside, 'specs', 'x', 'tasks.md'), '- [x] A1\n')
  await symlink(join(outside, 'specs', 'x'), join(project, 'specs', 'link'))
  assert.equal(await readSpecPhase(paths, 'specs/link'), null)
  assert.equal(await readSpecPhase(paths, `specs/../../../../${outside.slice(1)}/specs/x`), null)
  assert.ok(root !== outside)
})

test('readSpecPhase: an unreadable tasks.md costs only the phase', async () => {
  const { project, paths } = await vault()
  await chmod(join(project, 'specs', 'a', 'tasks.md'), 0o000)
  assert.equal(await readSpecPhase(paths, 'specs/a'), process.getuid?.() === 0 ? 'en curso · 1/2' : null)
  await chmod(join(project, 'specs', 'a', 'tasks.md'), 0o644)
})

test('readSpecPhase: a tasks.md that links out of the vault, or is over 1 MiB, has no phase', async () => {
  const { project, paths } = await vault()
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'factotum-projects-out-')))
  await writeFile(join(outside, 'tasks.md'), '- [x] A1\n')
  await mkdir(join(project, 'specs', 'b'), { recursive: true })
  await symlink(join(outside, 'tasks.md'), join(project, 'specs', 'b', 'tasks.md'))
  assert.equal(await readSpecPhase(paths, 'specs/b'), null)
  await mkdir(join(project, 'specs', 'big'), { recursive: true })
  await writeFile(join(project, 'specs', 'big', 'tasks.md'), '- [ ] x\n'.repeat(200_000))
  assert.equal(await readSpecPhase(paths, 'specs/big'), null)
})

test('specTarget and isSpecWriting stay fast on pathological lines', () => {
  const started = performance.now()
  specTarget(`[[specs/${'/'.repeat(40_000)}]] ${'[['.repeat(40_000)}`)
  isSpecWriting(`Z1. ${'summary.md '.repeat(40_000)}`)
  assert.ok(performance.now() - started < 300)
})
