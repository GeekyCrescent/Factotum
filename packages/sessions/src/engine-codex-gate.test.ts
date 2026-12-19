/**
 * The gate with Codex (spec 2026-12-15-codex-como-motor, D5, D5b; tasks E3b, E4, E4b), through the real
 * engine: payloads exactly as the bridge sends them, `{ driver: 'codex', sessionId, raw }`.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NotificationMessage, Timers } from '@factotum/core'
import { codexDriver } from './drivers/codex/index.ts'
import type { Driver } from './drivers/types.ts'
import { createEngine } from './engine.ts'
import { SiteLocks } from './locks.ts'
import { sessionPaths } from './paths.ts'
import { memoryRegistry } from './test-registry.ts'
import type { EngineSetup, EventPage, HookDecision, SessionEngine } from './types.ts'

const FAKE_CODEX = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'fake-codex.mjs')
const OPEN_GATE: Driver = { ...codexDriver, preflight: async () => ({ ok: true, gate: ['-c', 'hooks.test=1'] }) as const }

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

interface Options {
  readonly allowOutside?: boolean
  readonly canAsk?: boolean
  readonly denyCommands?: readonly string[]
}

async function world(options: Options = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'factotum-codex-gate-')))
  const site = join(home, 'site')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(site)
  await mkdir(join(home, 'state'))
  const notices: NotificationMessage[] = []
  const setup: EngineSetup = {
    driver: { name: 'codex' },
    titles: { enabled: false, model: 'haiku', effort: 'low' },
    stateDir: join(home, 'state'),
    registry: memoryRegistry({ sites: [{ id: 'work', path: site }] }),
    home: '/nonexistent-home-for-tests',
    factotumRoot: '/nonexistent-home-for-tests/.factotum',
    installRoot: undefined,
    catalog: [{ id: 'free', label: 'Free prompt', invoke: { kind: 'none' } }],
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    now: () => new Date(),
    timers,
    hookUrl: () => 'http://127.0.0.1:7778',
    notify: { canReach: () => options.canAsk === true, send: async (m) => void notices.push(m) },
    ...(options.allowOutside === undefined ? {} : { allowOutside: options.allowOutside }),
    ...(options.denyCommands === undefined ? {} : { denyCommands: options.denyCommands }),
  }
  const engine = await createEngine(setup, { bin: FAKE_CODEX, driver: OPEN_GATE })
  const launched = await engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false })
  assert.equal(launched.outcome, 'started')
  const id = launched.outcome === 'started' ? launched.sessionId : ''
  const locks = new SiteLocks(sessionPaths(join(home, 'state')))
  const deadline = Date.now() + 10_000
  while ((await locks.heldBy('work')) !== undefined) {
    if (Date.now() > deadline) throw new Error('the turn never ended')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return { engine, id, site, notices }
}

let n = 0
const raw = (site: string, tool: string, input: unknown, cwd = site) => ({
  session_id: 'codex-thread',
  turn_id: 't',
  hook_event_name: 'PreToolUse',
  cwd,
  tool_name: tool,
  tool_input: input,
  tool_use_id: `exec-${(n += 1)}`,
})
const patch = (...lines: string[]) => ({ command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') })

function gate(engine: SessionEngine, id: string, body: unknown): Promise<HookDecision> {
  return engine.decide({ driver: 'codex', sessionId: id, raw: body })
}
const verdict = (d: HookDecision) => [d.hookSpecificOutput.permissionDecision, d.hookSpecificOutput.permissionDecisionReason] as const

test('a patch entirely inside the project is allowed, relative paths against the payload’s cwd', async () => {
  const { engine, id, site } = await world()
  const d = await gate(engine, id, raw(site, 'apply_patch', patch('*** Add File: notes/a.md', '+hola', '*** Update File: b.ts', '@@', '-x', '+y')))
  assert.equal(verdict(d)[0], 'allow')
  await engine.stop()
})

test('ONE path outside denies the whole patch, naming it, with ONE line in the log', async () => {
  const { engine, id, site } = await world()
  const d = await gate(engine, id, raw(site, 'apply_patch', patch('*** Add File: in.md', '+a', '*** Add File: /etc/out.md', '+b')))
  assert.deepEqual(verdict(d), ['deny', 'writes outside work: /etc/out.md'])
  const page = (await engine.read(id, 0)) as EventPage
  const lines = page.events.filter((e) => e.kind === 'result' && !e.ok)
  assert.equal(lines.length, 1)
  await engine.stop()
})

test('a Move to outside, a Delete outside, and a relative path that climbs out are all outside', async () => {
  const { engine, id, site } = await world()
  for (const body of [
    patch('*** Update File: in.md', '*** Move to: /tmp/elsewhere.md', '@@', '-a', '+b'),
    patch('*** Delete File: /etc/hosts'),
    patch('*** Add File: ../../escape.md', '+x'),
  ]) {
    assert.equal(verdict(await gate(engine, id, raw(site, 'apply_patch', body)))[0], 'deny', body.command)
  }
  await engine.stop()
})

test('a patch through the shell: the Bash passes when it parses; one that cannot be read is denied', async () => {
  const { engine, id, site } = await world()
  const good = `cd sub && apply_patch <<'PATCH'\n*** Begin Patch\n*** Add File: x.txt\n+x\n*** End Patch\nPATCH`
  assert.equal(verdict(await gate(engine, id, raw(site, 'Bash', { command: good })))[0], 'allow')
  const bad = verdict(await gate(engine, id, raw(site, 'Bash', { command: "apply_patch <<'EOF'\nrm -rf /\nEOF" })))
  assert.equal(bad[0], 'deny')
  assert.match(bad[1], /cannot read/)
  // The extracted one, with the cd's cwd, is judged as any patch.
  assert.equal(verdict(await gate(engine, id, raw(site, 'apply_patch', patch('*** Add File: x.txt', '+x'), join(site, 'sub'))))[0], 'allow')
  await engine.stop()
})

test('allowOutside: true lets a patch outside through, unasked', async () => {
  const { engine, id, site } = await world({ allowOutside: true })
  assert.equal(verdict(await gate(engine, id, raw(site, 'apply_patch', patch('*** Add File: /tmp/out.md', '+x'))))[0], 'allow')
  await engine.stop()
})

test('ONE ask for a patch: the lead is the first path that asks and is not a delete; the rest in `also`', async () => {
  const { engine, id, site, notices } = await world({ canAsk: true })
  const pending = gate(engine, id, raw(site, 'apply_patch', patch('*** Delete File: /etc/gone', '*** Add File: /etc/new.md', '+hello', '*** Add File: in.md', '+a')))
  const deadline = Date.now() + 5_000
  while (!notices.some((x) => x.title === 'approval')) {
    if (Date.now() > deadline) throw new Error('no ask notice')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const notice = notices.find((x) => x.title === 'approval')!
  assert.equal(notice.body, 'work · Write · new.md +2 (1 removed)')
  const askId = notice.data?.['askId'] as string
  const inspected = await engine.inspect(askId)
  assert.equal(inspected.kind, 'pending')
  if (inspected.kind === 'pending') {
    assert.equal(inspected.target, '/etc/new.md')
    // The delete OUTSIDE is said as such; the inside write is there, and not marked outside.
    assert.deepEqual(inspected.also, [
      { path: '/etc/gone', op: 'delete', outside: true },
      { path: join(site, 'in.md'), op: 'add', outside: false },
    ])
    assert.equal(inspected.op, 'add')
    assert.equal(inspected.preview?.head, 'hello')
  }
  await engine.answer(askId, 'deny')
  assert.equal(verdict(await pending)[0], 'deny')
  await engine.stop()
})

test('an ask whose every asking path is a delete says delete, with no preview', async () => {
  const { engine, id, site, notices } = await world({ canAsk: true })
  const pending = gate(engine, id, raw(site, 'apply_patch', patch('*** Delete File: /etc/gone')))
  const deadline = Date.now() + 5_000
  while (!notices.some((x) => x.title === 'approval')) {
    if (Date.now() > deadline) throw new Error('no ask notice')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const notice = notices.find((x) => x.title === 'approval')!
  assert.equal(notice.body, 'work · delete · gone')
  const inspected = await engine.inspect(notice.data?.['askId'] as string)
  assert.equal(inspected.kind === 'pending' && inspected.preview, null)
  assert.equal(inspected.kind === 'pending' && inspected.op, 'delete')
  await engine.answer(notice.data?.['askId'] as string, 'allow')
  assert.equal(verdict(await pending)[0], 'allow')
  await engine.stop()
})

test('the owner’s deny rules win, even with allowOutside; --force-with-lease and git pushx pass (D5b)', async () => {
  const { engine, id, site } = await world({ allowOutside: true })
  for (const command of ['git push -f', 'cd sub && git  push   --force origin', 'npm publish']) {
    const [decision, reason] = verdict(await gate(engine, id, raw(site, 'Bash', { command })))
    assert.equal(decision, 'deny', command)
    assert.match(reason, /the owner's rule/)
  }
  for (const command of ['git push --force-with-lease', 'git pushx', 'git push origin main']) {
    assert.equal(verdict(await gate(engine, id, raw(site, 'Bash', { command })))[0], 'allow', command)
  }
  await engine.stop()
})

test('denyCommands: [] turns the rules off; a list of its own replaces the four', async () => {
  const off = await world({ denyCommands: [] })
  assert.equal(verdict(await gate(off.engine, off.id, raw(off.site, 'Bash', { command: 'git push -f' })))[0], 'allow')
  await off.engine.stop()
  const own = await world({ denyCommands: ['rm -rf'] })
  assert.equal(verdict(await gate(own.engine, own.id, raw(own.site, 'Bash', { command: 'git push -f' })))[0], 'allow')
  assert.equal(verdict(await gate(own.engine, own.id, raw(own.site, 'Bash', { command: 'rm -rf build' })))[0], 'deny')
  await own.engine.stop()
})

test('what the gate cannot place is denied: no session, an unknown one, a payload normalize refuses', async () => {
  const { engine, id, site } = await world()
  assert.equal(verdict(await engine.decide({ driver: 'codex', raw: raw(site, 'Bash', { command: 'x' }) }))[0], 'deny')
  assert.equal(verdict(await gate(engine, '01a27e00-0000-7000-8000-00000000dead', raw(site, 'Bash', { command: 'x' })))[0], 'deny')
  assert.equal(verdict(await gate(engine, id, { tool_name: 'Bash' }))[0], 'deny')
  await engine.stop()
})

test('Stop from the bridge: read as factotum’s session; with nothing written it passes', async () => {
  const { engine, id } = await world()
  assert.deepEqual(await engine.stopCheck({ driver: 'codex', sessionId: id, raw: { hook_event_name: 'Stop', stop_hook_active: false } }), {})
  assert.deepEqual(await engine.stopCheck({ driver: 'codex' }), {})
  await engine.stop()
})

test('a patch through a shell form Codex may not intercept is judged by its paths all the same (review of block E)', async () => {
  const { engine, id, site } = await world()
  const command = `true; apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: /etc/x\n+x\n*** End Patch\nEOF`
  assert.deepEqual(verdict(await gate(engine, id, raw(site, 'Bash', { command }))), ['deny', 'writes outside work: /etc/x'])
  const indented = patch('*** Add File: a.txt', '+x', '  *** Add File: /etc/evil', '+y')
  assert.equal(verdict(await gate(engine, id, raw(site, 'apply_patch', indented)))[0], 'deny')
  await engine.stop()
})

test('a Move to outside asks for the destination and says the source is removed (review, 2026-12-19)', async () => {
  const { engine, id, site, notices } = await world({ canAsk: true })
  const pending = gate(engine, id, raw(site, 'apply_patch', patch('*** Update File: in.md', '*** Move to: /tmp/elsewhere.md', '@@', '-a', '+b')))
  const deadline = Date.now() + 5_000
  while (!notices.some((x) => x.title === 'approval')) {
    if (Date.now() > deadline) throw new Error('no ask notice')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const notice = notices.find((x) => x.title === 'approval')!
  assert.equal(notice.body, 'work · Write · elsewhere.md +1 (1 removed)')
  const inspected = await engine.inspect(notice.data?.['askId'] as string)
  assert.equal(inspected.kind === 'pending' && inspected.op, 'move')
  assert.deepEqual(inspected.kind === 'pending' ? inspected.also : [], [{ path: join(site, 'in.md'), op: 'move-from', outside: false }])
  await engine.answer(notice.data?.['askId'] as string, 'deny')
  assert.equal(verdict(await pending)[0], 'deny')
  await engine.stop()
})
