/**
 * Sessions on Codex through the engine (spec 2026-12-15-codex-como-motor, D3–D5), with a FAKE codex
 * (`test/fixtures/fake-codex.mjs`) that answers with the lines measured in tasks §M. Its `preflight`
 * is opened for the test: the real one refuses until the gate exists (block E).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DriverChoice, Timers } from '@factotum/core'
import { codexDriver, createCodexDriver, NOT_INSTALLED } from './drivers/codex/index.ts'
import type { Driver } from './drivers/types.ts'
import { createEngine } from './engine.ts'
import { SiteLocks } from './locks.ts'
import { sessionPaths } from './paths.ts'
import { SessionStore } from './store.ts'
import { memoryRegistry } from './test-registry.ts'
import type { CatalogEntry, EngineSetup, EventPage, LaunchResult, SessionEngine } from './types.ts'

const FAKE_CODEX = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'fake-codex.mjs')
const FAKE_CLAUDE = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'fake-claude.mjs')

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

const CATALOG: readonly CatalogEntry[] = [{ id: 'free', label: 'Free prompt', invoke: { kind: 'none' } }]
const CODEX: DriverChoice = { name: 'codex', models: { sonnet: 'gpt-6.1-sol' } }
const OPEN_GATE: Driver = { ...codexDriver, preflight: async () => ({ ok: true, gate: ['-c', 'hooks.test=1'] }) as const }

interface Options {
  readonly driver?: Driver
  readonly choice?: DriverChoice
  readonly bin?: string
  readonly site?: string
  readonly stateDir?: string
  readonly home?: string
}

async function world(options: Options = {}) {
  const stateDir = options.stateDir ?? (await mkdtemp(join(tmpdir(), 'factotum-codex-state-')))
  const site = options.site ?? (await mkdtemp(join(tmpdir(), 'factotum-codex-site-')))
  const infos: string[] = []
  const setup: EngineSetup = {
    driver: options.choice ?? CODEX,
    titles: { enabled: false, model: 'haiku', effort: 'low' },
    stateDir,
    registry: memoryRegistry({ sites: [{ id: 'work', path: site }] }),
    home: options.home ?? '/nonexistent-home-for-tests',
    factotumRoot: '/nonexistent-home-for-tests/.factotum',
    installRoot: undefined,
    catalog: CATALOG,
    models: [{ label: 'Sonnet', model: 'sonnet' }],
    log: { info: (m: string) => void infos.push(m), warn: () => undefined, error: () => undefined },
    now: () => new Date(),
    timers,
    hookUrl: () => 'http://127.0.0.1:7778',
    notify: { canReach: () => false, send: async () => undefined },
  }
  const engine = await createEngine(setup, {
    bin: options.bin ?? FAKE_CODEX,
    ...(options.driver === undefined ? {} : { driver: options.driver }),
  })
  stateDirOf.set(engine, stateDir)
  return { engine, site, stateDir, infos, store: new SessionStore(sessionPaths(stateDir), () => new Date()) }
}

function idOf(result: LaunchResult): string {
  assert.equal(result.outcome, 'started', `expected started, got ${JSON.stringify(result)}`)
  return result.outcome === 'started' ? result.sessionId : ''
}

/**
 * The turn OVER, not just its log: the state is written before `finalize` has finished its own meta writes,
 * and a test that writes the meta through a second store must wait for the lock to come back first.
 */
async function settled(engine: SessionEngine, id: string): Promise<EventPage> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const page = (await engine.read(id, 0)) as EventPage
    const meta = await new SessionStore(sessionPaths(stateDirOf.get(engine)!), () => new Date()).readMeta(id)
    if (page.state !== 'running' && meta?.state !== 'running' && meta?.agentPid === undefined) {
      const locks = new SiteLocks(sessionPaths(stateDirOf.get(engine)!))
      if ((await locks.heldBy('work')) === undefined) return page
    }
    if (Date.now() > deadline) throw new Error('never settled')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

const stateDirOf = new WeakMap<SessionEngine, string>()

async function calls(site: string): Promise<{ argv: string[]; stdin: string; env: Record<string, string> }[]> {
  return (await readFile(join(site, '.fake-codex.calls'), 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { argv: string[]; stdin: string; env: Record<string, string> })
}

test('a preflight that fails refuses the launch with its reason, and nothing is spawned (guardrail 4)', async () => {
  const noCodex = createCodexDriver({ bin: '/nonexistent/codex', node: process.execPath, bridge: '/nonexistent/bridge.js' })
  const { engine, site } = await world({ driver: noCodex })
  const result = await engine.launch({ siteId: 'work', entryId: 'free', text: 'hola', force: false })
  assert.deepEqual(result, { outcome: 'rejected', reason: NOT_INSTALLED })
  await assert.rejects(readFile(join(site, '.fake-codex.calls'), 'utf8'))
  await engine.stop()
})

test('launch → the thread id and driver land in meta.json and survive patchMeta; the reply resumes THAT thread', async () => {
  const { engine, site, store, infos } = await world({ driver: OPEN_GATE })
  const id = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: 'uno', force: false, model: 'sonnet' }))
  const first = await settled(engine, id)
  assert.equal(first.state, 'finished')
  assert.ok(first.events.some((e) => e.kind === 'message' && e.role === 'assistant' && e.text === 'echo: uno'))

  const meta = await store.readMeta(id)
  assert.equal(meta?.driver, 'codex')
  assert.match(meta?.threadId ?? '', /^[0-9a-f-]{36}$/)
  assert.deepEqual(meta?.threadUsage, { input: 100, cached: 50, output: 10 })
  // A later write keeps them (parseMeta lists them).
  await store.patchMeta(id, (m) => ({ ...m, title: 'x' }))
  assert.equal((await store.readMeta(id))?.threadId, meta?.threadId)

  assert.equal(idOf(await engine.reply(id, 'dos')), id)
  await settled(engine, id)
  const [launchCall, replyCall] = await calls(site)
  // The model RESOLVED for Codex, on both turns (A2); the env the hook bridge inherits (A3).
  for (const call of [launchCall!, replyCall!]) {
    assert.deepEqual(call.argv.slice(call.argv.indexOf('-m'), call.argv.indexOf('-m') + 2), ['-m', 'gpt-6.1-sol'])
    assert.deepEqual(call.env, { FACTOTUM_SESSION_ID: id, FACTOTUM_DAEMON_URL: 'http://127.0.0.1:7778' })
  }
  assert.deepEqual(replyCall!.argv.slice(0, 3), ['exec', 'resume', meta?.threadId])
  assert.equal(replyCall!.stdin, 'dos')
  // The turn's own usage, not the thread's total (A7b): 200 − 100.
  assert.deepEqual((await store.readMeta(id))?.threadUsage, { input: 200, cached: 100, output: 20 })
  assert.ok(infos.some((m) => m.includes(`session ${id} turn used 100 input (50 cached), 10 output tokens`)), infos.join('\n'))
  await engine.stop()
})

test('P1 (unanswered: read-only): a reply to a Claude session on a Codex host is other-driver, and the reverse too', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'factotum-codex-p1-'))
  const site = await mkdtemp(join(tmpdir(), 'factotum-codex-site-'))
  const claude = await world({ choice: { name: 'claude' }, bin: FAKE_CLAUDE, stateDir, site })
  const claudeId = idOf(await claude.engine.launch({ siteId: 'work', entryId: 'free', text: 'quick', force: false }))
  await settled(claude.engine, claudeId)
  await claude.engine.stop()

  const codex = await world({ driver: OPEN_GATE, stateDir, site })
  assert.deepEqual(await codex.engine.reply(claudeId, 'more'), { outcome: 'other-driver', driver: 'claude' })
  const codexId = idOf(await codex.engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false }))
  await settled(codex.engine, codexId)
  await codex.engine.stop()

  const back = await world({ choice: { name: 'claude' }, bin: FAKE_CLAUDE, stateDir, site })
  assert.deepEqual(await back.engine.reply(codexId, 'more'), { outcome: 'other-driver', driver: 'codex' })
  await back.engine.stop()
})

test('a Codex meta without its thread id cannot be resumed: refused, said, never `exec resume undefined`', async () => {
  const { engine, store } = await world({ driver: OPEN_GATE })
  const id = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false }))
  await settled(engine, id)
  await store.patchMeta(id, (m) => ({ ...m, threadId: undefined }))
  const result = await engine.reply(id, 'y')
  assert.equal(result.outcome, 'rejected')
  assert.match(result.outcome === 'rejected' ? result.reason : '', /never reported its Codex thread/)
  await engine.stop()
})

test('failures in the owner’s words: no login (§11), and turn.failed keeps Codex’s message', async () => {
  const { engine } = await world({ driver: OPEN_GATE })
  const noLogin = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: 'nologin', force: false }))
  const page = await settled(engine, noLogin)
  assert.equal(page.state, 'failed')
  const state = page.events.filter((e) => e.kind === 'state').at(-1)
  assert.match(state?.kind === 'state' ? (state.reason ?? '') : '', /Codex has no session on this host: run `codex login`/)

  const failed = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: 'fail', force: false }))
  const second = await settled(engine, failed)
  const last = second.events.filter((e) => e.kind === 'state').at(-1)
  assert.match(last?.kind === 'state' ? (last.reason ?? '') : '', /The model is not supported/)
  await engine.stop()
})

test('Codex not installed: the launch fails with the reason, not a raw ENOENT', async () => {
  const { engine } = await world({ driver: OPEN_GATE, bin: '/nonexistent/codex' })
  const id = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false }))
  const page = await settled(engine, id)
  const state = page.events.filter((e) => e.kind === 'state').at(-1)
  assert.match(state?.kind === 'state' ? (state.reason ?? '') : '', /Codex is not installed on this host/)
  await engine.stop()
})

test('a project with its own .codex/config.toml is refused on Codex, naming it, and nothing is spawned (crit. 11b)', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const site = await mkdtemp(join(tmpdir(), 'factotum-codex-site-'))
  await mkdir(join(site, '.codex'))
  await writeFile(join(site, '.codex', 'config.toml'), 'sandbox_mode = "read-only"\n')
  const { engine } = await world({ driver: OPEN_GATE, site })
  const result = await engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false })
  assert.equal(result.outcome, 'rejected')
  assert.match(result.outcome === 'rejected' ? result.reason : '', /\.codex\/config\.toml/)
  await assert.rejects(readFile(join(site, '.fake-codex.calls'), 'utf8'))
  await engine.stop()
})

test('a Codex preflight that says ok but hands NO gate flags is refused all the same (review of block E)', async () => {
  const bare: Driver = { ...codexDriver, preflight: async () => ({ ok: true }) as const }
  const { engine, site } = await world({ driver: bare })
  const result = await engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false })
  assert.equal(result.outcome, 'rejected')
  assert.match(result.outcome === 'rejected' ? result.reason : '', /without factotum’s gate/)
  await assert.rejects(readFile(join(site, '.fake-codex.calls'), 'utf8'))
  await engine.stop()
})

// --- Skills and agents with Codex (G1) ------------------------------------------------------------------

async function homeWithSkillAndAgent(): Promise<string> {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const home = await mkdtemp(join(tmpdir(), 'factotum-codex-home-'))
  await mkdir(join(home, '.codex', 'skills', 'create-spec'), { recursive: true })
  await writeFile(join(home, '.codex', 'skills', 'create-spec', 'SKILL.md'), '---\nname: create-spec\n---\nbody')
  await mkdir(join(home, '.claude', 'agents'), { recursive: true })
  await writeFile(join(home, '.claude', 'agents', 'code-reviewer.md'), '---\nname: code-reviewer\nmodel: sonnet\n---\nYou review code, carefully.')
  return home
}

test('G1: the «/» list on Codex is read from disk; /skill reaches Codex as $skill and the log keeps /skill', async () => {
  const saved = process.env['CODEX_HOME']
  delete process.env['CODEX_HOME']
  try {
    const home = await homeWithSkillAndAgent()
    const { engine, site } = await world({ driver: OPEN_GATE, home })
    const list = engine.announced?.()
    assert.deepEqual([list?.skills, list?.agents, list?.commands], [['create-spec'], ['code-reviewer'], []])
    const id = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: '/create-spec un brief', force: false }))
    const page = await settled(engine, id)
    assert.ok(page.events.some((e) => e.kind === 'message' && e.role === 'user' && e.text === '/create-spec un brief'))
    assert.equal((await calls(site))[0]?.stdin, '$create-spec un brief')
    await engine.stop()
  } finally {
    if (saved !== undefined) process.env['CODEX_HOME'] = saved
  }
})

test('I2: the «/» list is Codex’s own (skills/list), plugin names included; /brainstorming reaches it as $superpowers:brainstorming', async () => {
  const saved = process.env['CODEX_HOME']
  delete process.env['CODEX_HOME']
  process.env['FAKE_CODEX_SKILLS'] = JSON.stringify(['superpowers:brainstorming', 'create-spec'])
  try {
    const home = await homeWithSkillAndAgent()
    const { engine, site } = await world({ driver: OPEN_GATE, home })
    // The disk at once, Codex's own list in the background (the daemon does not wait on app-server).
    const deadline = Date.now() + 5_000
    while (engine.announced?.()?.skills.length !== 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(engine.announced?.()?.skills, ['superpowers:brainstorming', 'create-spec'])
    const id = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: '/brainstorming una idea', force: false }))
    const page = await settled(engine, id)
    assert.ok(page.events.some((e) => e.kind === 'message' && e.role === 'user' && e.text === '/brainstorming una idea'))
    assert.equal((await calls(site))[0]?.stdin, '$superpowers:brainstorming una idea')
    await engine.stop()
  } finally {
    delete process.env['FAKE_CODEX_SKILLS']
    if (saved !== undefined) process.env['CODEX_HOME'] = saved
  }
})

test('G1: an agent launches as its file’s instructions on its own model, kept for the reply; one with no file is refused', async () => {
  const saved = process.env['CODEX_HOME']
  delete process.env['CODEX_HOME']
  try {
    const home = await homeWithSkillAndAgent()
    const { engine, site, store } = await world({ driver: OPEN_GATE, home })
    const id = idOf(await engine.launch({ siteId: 'work', entryId: 'free', text: 'revisa esto', force: false, agent: 'code-reviewer' }))
    await settled(engine, id)
    const [first] = await calls(site)
    const instructions = first!.argv.find((arg) => arg.startsWith('developer_instructions='))
    assert.ok(instructions?.includes('You review code, carefully.'), instructions)
    assert.deepEqual(first!.argv.slice(first!.argv.indexOf('-m'), first!.argv.indexOf('-m') + 2), ['-m', 'gpt-6.1-sol'])
    assert.equal((await store.readMeta(id))?.model, 'sonnet')
    // A plugin's agent has no file: it is not in the Codex list, and the launch says so, never guesses.
    const plugin = await engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false, agent: 'ecc:planner' })
    assert.equal(plugin.outcome, 'rejected')
    assert.match(plugin.outcome === 'rejected' ? plugin.reason : '', /no agent "ecc:planner"/)
    await engine.stop()
  } finally {
    if (saved !== undefined) process.env['CODEX_HOME'] = saved
  }
})
