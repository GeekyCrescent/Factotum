import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { ModuleContext, ModuleRequest, Timers } from '@factotum/core'
import { projectsConfigSchema, type ProjectsConfig } from './config.ts'
import { createProjectsModule, projectsModule } from './server.ts'
import type { ProjectsView } from './types.ts'

const timers: Timers = {
  setInterval: () => ({ [Symbol.dispose]: () => undefined }),
  setTimeout: () => ({ [Symbol.dispose]: () => undefined }),
}

function ctxOf(raw: unknown, errors: string[] = [], warns: string[] = []): ModuleContext<ProjectsConfig> {
  return {
    config: projectsConfigSchema.parse(raw),
    stateDir: tmpdir(),
    env: 'dev',
    log: { info: () => undefined, warn: (m: string) => void warns.push(m), error: (m: string) => void errors.push(m) },
    now: () => new Date('2026-12-07T00:00:00Z'),
    timers,
    notify: { canReach: () => false, send: async () => undefined },
    peers: {
      list: () => [],
      json: async () => ({ ok: false, status: undefined, reason: 'unreachable', body: undefined }) as const,
      upload: async () => ({ ok: false, status: undefined, reason: 'unreachable', body: undefined }) as const,
    },
  }
}

const req: ModuleRequest = { method: 'GET', path: '/projects', params: {}, query: {}, body: undefined }

async function home() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'factotum-projects-home-')))
  const vault = join(root, 'Notes', 'Personal')
  await mkdir(join(vault, '01-projects', 'p'), { recursive: true })
  await writeFile(join(vault, '01-projects', 'p', 'p.md'), '---\ntype: project\nstatus: active\n---\n## Línea del tiempo\n- [ ] ahora\n')
  return { root, vault }
}

test('the module is projects, with its drawer entry (criterion 24)', () => {
  assert.equal(projectsModule.id, 'projects')
  assert.deepEqual(projectsModule.nav, { label: 'Proyectos', icon: 'folder-simple', order: 4 })
})

test('before start the route answers 503 starting', async () => {
  const module = createProjectsModule()
  const response = await module.routes!(ctxOf({}))['GET /projects']!(req)
  assert.equal(response.status, 503)
  assert.equal(response.headers?.['cache-control'], 'no-store')
})

test('start without vault switches the module off with the key and the remedy (criterion 2)', async () => {
  const errors: string[] = []
  await assert.rejects(async () => await createProjectsModule().start!(ctxOf({}, errors)), /modules\.projects\.vault/)
  assert.match(errors[0] ?? '', /modules\.projects\.vault.*~\//)
})

test('start with a vault that has no projects folder, or a ~other path, is off too', async () => {
  const { root, vault } = await home()
  const module = createProjectsModule({ home: root })
  await assert.rejects(async () => await module.start!(ctxOf({ vault, projectsDir: 'nope' })), /no folder nope/)
  await assert.rejects(async () => await module.start!(ctxOf({ vault: '~bob/x' })), /absolute or start with ~\//)
  await assert.rejects(async () => await module.start!(ctxOf({ vault: join(root, 'missing') })), /could not be opened/)
})

test('a projectsDir that starts with a dot is refused by the schema, before start (criterion 8)', () => {
  assert.equal(projectsConfigSchema.safeParse({ projectsDir: '..' }).success, false)
  assert.equal(projectsConfigSchema.safeParse({ projectsDir: '.' }).success, false)
  assert.equal(projectsConfigSchema.safeParse({ projectsDir: 'a/b' }).success, false)
  assert.equal(projectsConfigSchema.safeParse({}).success, true)
})

test('GET /projects reads the vault on every request, with no-store (criterion 5)', async () => {
  const { root, vault } = await home()
  const module = createProjectsModule({ home: root })
  const ctx = ctxOf({ vault: `~/${vault.slice(root.length + 1)}` })
  const running = await module.start!(ctx)
  const route = module.routes!(ctx)['GET /projects']!
  const first = await route(req)
  assert.equal(first.status, 200)
  assert.equal(first.headers?.['cache-control'], 'no-store')
  const view = first.body as ProjectsView
  assert.equal(view.obsidianVault, basename(vault))
  assert.equal(view.projects[0]?.fronts[0]?.now?.text, 'ahora')

  await writeFile(join(vault, '01-projects', 'p', 'p.md'), '---\ntype: project\nstatus: active\n---\n## Línea del tiempo\n- [ ] otra cosa\n')
  const second = (await route(req)).body as ProjectsView
  assert.equal(second.projects[0]?.fronts[0]?.now?.text, 'otra cosa')
  running?.stop?.()
  assert.equal((await route(req)).status, 503)
})

test('obsidianVault from the config wins', async () => {
  const { root, vault } = await home()
  const module = createProjectsModule({ home: root })
  const ctx = ctxOf({ vault, obsidianVault: 'Personal' })
  await module.start!(ctx)
  assert.equal(((await module.routes!(ctx)['GET /projects']!(req)).body as ProjectsView).obsidianVault, 'Personal')
})

test('a projects folder that disappears is a 500 with words, not a crash', async () => {
  const { root, vault } = await home()
  const module = createProjectsModule({ home: root })
  const warns: string[] = []
  const ctx = ctxOf({ vault }, [], warns)
  await module.start!(ctx)
  await rm(join(vault, '01-projects'), { recursive: true })
  const response = await module.routes!(ctx)['GET /projects']!(req)
  assert.equal(response.status, 500)
  assert.deepEqual(response.body, { error: { code: 'module-error', message: 'no se pudo leer la carpeta de proyectos' } })
  assert.match(warns[0] ?? '', /projects folder could not be read/)
})
