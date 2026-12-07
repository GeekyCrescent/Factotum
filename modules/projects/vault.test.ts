import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readProjects } from './vault.ts'

const fm = (fields: Record<string, string>): string => ['---', ...Object.entries(fields).map(([k, v]) => `${k}: ${v}`), '---', ''].join('\n')
const ACTIVE = { type: 'project', status: 'active' }

async function vault(hubs: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'factotum-projects-vault-')))
  const dir = join(root, '01-projects')
  await mkdir(dir)
  for (const [slug, text] of Object.entries(hubs)) {
    await mkdir(join(dir, slug), { recursive: true })
    await writeFile(join(dir, slug, `${slug}.md`), text)
  }
  return { root, dir, paths: { vaultReal: root, projectsReal: dir, projectsDir: '01-projects' } }
}

test('only active project hubs, sorted by folder (criterion 3)', async () => {
  const { dir, paths } = await vault({
    'b-proj': fm({ ...ACTIVE, title: '"Beta — cliente"', domain: 'day-job', estado: '2026-12-01' }),
    'a-proj': fm({ ...ACTIVE, domain: 'university' }),
    done: fm({ type: 'project', status: 'done' }),
    course: fm({ type: 'course', status: 'active' }),
    nofm: '# sin frontmatter\n',
  })
  await mkdir(join(dir, 'sin-hub'))
  await writeFile(join(dir, 'suelto.md'), 'x')
  const projects = await readProjects(paths)
  assert.deepEqual(projects.map((p) => [p.slug, p.name, p.area, p.statusDate]), [
    ['a-proj', 'a-proj', 'uni', null],
    ['b-proj', 'Beta', 'trabajo', '2026-12-01'],
  ])
  assert.equal(projects[1]?.file, '01-projects/b-proj/b-proj')
})

test('area: day-job, university, and everything else is personal', async () => {
  const { paths } = await vault({ s: fm({ ...ACTIVE, domain: 'self-study' }), l: fm({ ...ACTIVE, domain: 'life' }), n: fm(ACTIVE) })
  const projects = await readProjects(paths)
  assert.deepEqual(projects.map((p) => [p.slug, p.area, p.domain]), [['l', 'personal', 'life'], ['n', 'personal', null], ['s', 'personal', 'self-study']])
})

test('formatted hub: timeline, status block and the frontmatter date first (criterion 20)', async () => {
  const text = `${fm({ ...ACTIVE, estado: '2026-12-06' })}# K\n\n> [!info] Estado — 2026-12-05\n> **Dónde retomo:** seguir.\n> **Bloqueado por:** Lalo.\n\n## Línea del tiempo\n\n### A\n- [ ] [[specs/s/requirements|S]]\n`
  const { dir, paths } = await vault({ k: text })
  await mkdir(join(dir, 'k', 'specs', 's'), { recursive: true })
  await writeFile(join(dir, 'k', 'specs', 's', 'tasks.md'), '- [x] A1\n- [ ] A2\n')
  const [k] = await readProjects(paths)
  assert.equal(k?.formatted, true)
  assert.equal(k?.statusDate, '2026-12-06')
  assert.equal(k?.retomo, 'seguir.')
  assert.equal(k?.blockedBy, 'Lalo.')
  assert.equal(k?.fronts[0]?.now?.text, 'S')
  assert.equal(k?.fronts[0]?.now?.spec, 'en curso · 1/2')
  assert.equal(k?.problem, null)
})

test('unformatted hub falls back to the status block date', async () => {
  const { paths } = await vault({ u: `${fm({ ...ACTIVE, estado: '' })}> [!info] Estado — 2026-11-01\n> **Dónde retomo:** algo.\n` })
  const [u] = await readProjects(paths)
  assert.deepEqual([u?.formatted, u?.statusDate, u?.retomo, u?.fronts.length], [false, '2026-11-01', 'algo.', 0])
})

test('an unreadable hub is an entry with its problem, never a failure (criterion 4)', async (t) => {
  if (process.getuid?.() === 0) return t.skip('root reads anything')
  const { dir, paths } = await vault({ ok: fm(ACTIVE), locked: fm(ACTIVE) })
  await chmod(join(dir, 'locked', 'locked.md'), 0o000)
  const projects = await readProjects(paths)
  assert.deepEqual(projects.map((p) => [p.slug, p.problem]), [['locked', 'no se pudo leer (EACCES)'], ['ok', null]])
  await chmod(join(dir, 'locked', 'locked.md'), 0o644)
})

test('a hub over 1 MiB: its frontmatter decides, and it shows with its problem', async () => {
  const big = `${fm({ ...ACTIVE, title: 'Grande' })}## Línea del tiempo\n${'- [ ] x\n'.repeat(200_000)}`
  const bigDone = `${fm({ type: 'project', status: 'done' })}${'x'.repeat(1_100_000)}`
  const { paths } = await vault({ big, 'big-done': bigDone })
  const projects = await readProjects(paths)
  assert.deepEqual(projects.map((p) => [p.slug, p.name, p.problem, p.formatted]), [['big', 'Grande', 'pasa de 1 MiB', false]])
})

test('a binary hub has no readable frontmatter and is skipped', async () => {
  const { dir, paths } = await vault({ ok: fm(ACTIVE) })
  await mkdir(join(dir, 'bin'))
  await writeFile(join(dir, 'bin', 'bin.md'), Buffer.from([0, 1, 2, 255, 254, 0, 10]))
  assert.deepEqual((await readProjects(paths)).map((p) => p.slug), ['ok'])
})

test('a hub that links out of the vault is not read (criterion 8)', async () => {
  const { dir, paths } = await vault({ ok: fm(ACTIVE) })
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'factotum-projects-out-')))
  await writeFile(join(outside, 'x.md'), fm(ACTIVE))
  await mkdir(join(dir, 'link'))
  await symlink(join(outside, 'x.md'), join(dir, 'link', 'link.md'))
  assert.deepEqual((await readProjects(paths)).map((p) => p.slug), ['ok'])
})

test('an empty timeline is formatted with no fronts', async () => {
  const { paths } = await vault({ e: `${fm(ACTIVE)}## Línea del tiempo\n\n## Stack\n` })
  const [e] = await readProjects(paths)
  assert.deepEqual([e?.formatted, e?.fronts.length, e?.problem], [true, 0, null])
})

test('an unreadable projects folder throws: the route turns it into a 500', async () => {
  await assert.rejects(readProjects({ vaultReal: '/nope', projectsReal: '/nope/01-projects', projectsDir: '01-projects' }))
})

test('an exception while interpreting one hub shows it with its problem and keeps the rest', async () => {
  const { paths } = await vault({ a: fm({ ...ACTIVE, title: 'A' }), b: fm(ACTIVE) })
  const { interpret } = await import('./vault.ts')
  const warned: string[] = []
  const projects = await readProjects({ ...paths, warn: (m) => void warned.push(m) }, async (slug, text, p) => {
    if (slug === 'a') throw new Error('boom')
    return await interpret(slug, text, p)
  })
  assert.deepEqual(projects.map((p) => [p.slug, p.name, p.problem]), [['a', 'A', 'no se pudo interpretar'], ['b', 'b', null]])
  assert.deepEqual(warned, ['a: could not be interpreted (boom)'])
})

test('a domain named like an Object property is still personal', async () => {
  const { paths } = await vault({ c: fm({ ...ACTIVE, domain: 'constructor' }), t: fm({ ...ACTIVE, domain: 'toString' }) })
  assert.deepEqual((await readProjects(paths)).map((p) => p.area), ['personal', 'personal'])
})

test('a folder that is a link to a file, or a link loop, is not a project', async () => {
  const { root, dir, paths } = await vault({ ok: fm(ACTIVE) })
  await writeFile(join(root, 'file.md'), 'x')
  await symlink(join(root, 'file.md'), join(dir, 'filelink'))
  await symlink(join(dir, 'loop'), join(dir, 'loop'))
  assert.deepEqual((await readProjects(paths)).map((p) => p.slug), ['ok'])
})

test('only the timeline\'s spec links are read', async () => {
  const text = `${fm(ACTIVE)}Ver [[specs/fuera/requirements]].\n\n## Línea del tiempo\n- [ ] [[specs/dentro/requirements|D]]\n`
  const { dir, paths } = await vault({ k: text })
  for (const s of ['fuera', 'dentro']) {
    await mkdir(join(dir, 'k', 'specs', s), { recursive: true })
    await writeFile(join(dir, 'k', 'specs', s, 'requirements.md'), '# r')
  }
  const [k] = await readProjects(paths)
  assert.equal(k?.fronts[0]?.now?.spec, 'en escritura')
})
