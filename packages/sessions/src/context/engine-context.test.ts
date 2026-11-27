/**
 * The hub wiring in the engine, with the fake CLI (spec 2026-11-27-cableado-de-contexto, design §9):
 * the first turn carries `context.md`, a resume does not; no vault, no pointers; an unreadable vault,
 * one warning per engine (crit. 8, 10).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Timers } from '@factotum/core'
import { createEngine } from '../engine.ts'
import { SiteLocks } from '../locks.ts'
import { sessionPaths } from '../paths.ts'
import { memoryRegistry } from '../test-registry.ts'
import type { EngineSetup, SessionEngine } from '../types.ts'

const FAKE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'fake-claude.mjs')

const timers: Timers = {
  setInterval: (fn, ms) => {
    const handle = setInterval(fn, ms)
    handle.unref()
    return { [Symbol.dispose]: () => clearInterval(handle) }
  },
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms)
    handle.unref()
    return { [Symbol.dispose]: () => clearTimeout(handle) }
  },
}

interface ContextWorld {
  readonly engine: SessionEngine
  readonly stateDir: string
  readonly siteDir: string
  readonly vaultDir: string
  readonly warnings: string[]
}

type VaultShape = 'none' | 'with-hub' | 'unreadable'

/** A home with a `site/` folder, a vault and, for `with-hub`, the site's hub in it. */
async function contextWorld(shape: VaultShape): Promise<ContextWorld> {
  const home = await mkdtemp(join(tmpdir(), 'factotum-context-'))
  const stateDir = join(home, 'state')
  const siteDir = join(home, 'site')
  const vaultDir = join(home, 'vault')
  await mkdir(stateDir, { recursive: true })
  await mkdir(siteDir, { recursive: true })
  await mkdir(vaultDir, { recursive: true })
  if (shape === 'with-hub') {
    await mkdir(join(vaultDir, '01-projects', 'site'), { recursive: true })
    await writeFile(
      join(vaultDir, '01-projects', 'site', 'site.md'),
      '---\nwork-dir: ~/site\n---\n> [!info] Estado — 2026-11-27\n> **Dónde retomo:** wire the engine.\n',
    )
  }
  // `unreadable`: the vault exists, its `01-projects` does not — the listing fails.

  const warnings: string[] = []
  const setup: EngineSetup = {
    titles: { enabled: false, model: 'haiku', effort: 'low' },
    stateDir,
    registry: memoryRegistry({ sites: [{ id: 'work', path: siteDir }], sharedPaths: [] }),
    home,
    factotumRoot: join(home, '.factotum'),
    installRoot: undefined,
    catalog: [{ id: 'free', label: 'Free prompt', invoke: { kind: 'none' } }],
    log: { info: () => undefined, warn: (m: string) => void warnings.push(m), error: () => undefined },
    now: () => new Date(),
    timers,
    hookUrl: () => 'http://127.0.0.1:7778',
    notify: { canReach: () => false, send: async () => undefined },
    ...(shape === 'none' ? {} : { vault: { root: vaultDir } }),
  }
  const engine = await createEngine(setup, { bin: FAKE })
  return { engine, stateDir, siteDir, vaultDir, warnings }
}

/** Waits until the session is no longer running AND the project's lock is back. */
async function turnOver(world: ContextWorld, id: string): Promise<void> {
  const locks = new SiteLocks(sessionPaths(world.stateDir))
  const deadline = Date.now() + 15_000
  for (;;) {
    const page = await world.engine.read(id, 0)
    const running = 'state' in page && page.state === 'running'
    if (!running && (await locks.heldBy('work')) === undefined) return
    if (Date.now() > deadline) throw new Error(`the turn of ${id} never ended`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function launched(world: ContextWorld): Promise<string> {
  const result = await world.engine.launch({ siteId: 'work', entryId: 'free', text: 'quick', force: false })
  assert.equal(result.outcome, 'started', JSON.stringify(result))
  const id = result.outcome === 'started' ? result.sessionId : ''
  await turnOver(world, id)
  return id
}

async function argvOf(world: ContextWorld, id: string): Promise<string[][]> {
  const text = await readFile(join(sessionPaths(world.stateDir).sessionDir(id), 'argv.log'), 'utf8')
  return text.trim().split('\n').map((line) => JSON.parse(line) as string[])
}

const exists = async (path: string): Promise<boolean> => (await stat(path).catch(() => undefined)) !== undefined

test('the first turn carries the hub pointers; the resume does not (crit. 8)', async () => {
  const world = await contextWorld('with-hub')
  const id = await launched(world)
  const contextFile = sessionPaths(world.stateDir).contextFile(id)
  const text = await readFile(contextFile, 'utf8')
  assert.ok(text.includes(`Hub: ${join(world.vaultDir, '01-projects', 'site', 'site.md')}`), text)
  assert.ok(text.includes('State (2026-11-27) — where to resume: wire the engine.'), text)
  assert.ok(Buffer.byteLength(text, 'utf8') <= 1024)

  const reply = await world.engine.reply(id, 'quick')
  assert.equal(reply.outcome, 'started', JSON.stringify(reply))
  await turnOver(world, id)

  const [first, second] = await argvOf(world, id)
  assert.equal(first?.[first.indexOf('--append-system-prompt-file') + 1], contextFile)
  assert.equal(second?.includes('--append-system-prompt-file'), false, 'the CLI keeps the first system prompt')
  assert.deepEqual(world.warnings.filter((w) => w.includes('vault')), [])
  await world.engine.stop()
})

test('without sessions.vault: no context.md, no flag, no warning (crit. 10)', async () => {
  const world = await contextWorld('none')
  const id = await launched(world)
  assert.equal(await exists(sessionPaths(world.stateDir).contextFile(id)), false)
  const [first] = await argvOf(world, id)
  assert.equal(first?.includes('--append-system-prompt-file'), false)
  assert.deepEqual(world.warnings.filter((w) => w.includes('vault')), [])
  await world.engine.stop()
})

test('an unreadable vault: sessions start without pointers and the engine warns ONCE (crit. 10, 25)', async () => {
  const world = await contextWorld('unreadable')
  const first = await launched(world)
  const second = await launched(world)
  for (const id of [first, second]) {
    const [argv] = await argvOf(world, id)
    assert.equal(argv?.includes('--append-system-prompt-file'), false)
  }
  const vaultWarnings = world.warnings.filter((w) => w.includes('vault'))
  assert.equal(vaultWarnings.length, 1, JSON.stringify(world.warnings))
  assert.ok(!vaultWarnings[0]!.includes(world.vaultDir), 'the path is not in the warning')
  await world.engine.stop()
})
