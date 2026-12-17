/**
 * `ask_owner` in RELEASE mode, with Codex (spec 2026-12-15-codex-como-motor, D5c; tasks D4b), through the
 * real engine and the fake codex. The test plays Codex's MCP client against `engine.mcp`, as
 * `engine-questions.test.ts` does for Claude (whose `hold` tests stay as they were).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NotificationMessage, Notifier, Timers } from '@factotum/core'
import { codexDriver } from './drivers/codex/index.ts'
import type { Driver } from './drivers/types.ts'
import { ANSWERS_PASSED, createEngine, type EngineDeps } from './engine.ts'
import { SiteLocks } from './locks.ts'
import { sessionPaths } from './paths.ts'
import { ANSWER_PREFIX, RELEASE_INSTRUCTION, RELEASED_TEXT, type ToolResult } from './questions/mcp.ts'
import { memoryRegistry } from './test-registry.ts'
import type { EventPage, McpReply, SessionEngine, SessionEvent } from './types.ts'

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

async function world(deps: EngineDeps = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'factotum-codex-q-')))
  const stateDir = join(home, 'state')
  const siteDir = join(home, 'site')
  await mkdir(stateDir, { recursive: true })
  await mkdir(siteDir, { recursive: true })
  const notices: NotificationMessage[] = []
  const notify: Notifier = { canReach: () => true, send: async (m) => void notices.push(m) }
  const engine = await createEngine(
    {
      driver: { name: 'codex' },
      titles: { enabled: false, model: 'haiku', effort: 'low' },
      stateDir,
      registry: memoryRegistry({ sites: [{ id: 'work', path: siteDir }] }),
      home: '/nonexistent-home-for-tests',
      factotumRoot: '/nonexistent-home-for-tests/.factotum',
      installRoot: undefined,
      catalog: [{ id: 'free', label: 'Free prompt', invoke: { kind: 'none' } }],
      log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      now: () => new Date(),
      timers,
      hookUrl: () => 'http://127.0.0.1:7778',
      notify,
    },
    { bin: FAKE_CODEX, driver: OPEN_GATE, ...deps },
  )
  return { engine, siteDir, notices, locks: new SiteLocks(sessionPaths(stateDir)) }
}

async function until(what: string, check: () => Promise<boolean> | boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`never happened: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

const page = async (engine: SessionEngine, id: string) => (await engine.read(id, 0)) as EventPage

async function lingering(engine: SessionEngine): Promise<string> {
  const result = await engine.launch({ siteId: 'work', entryId: 'free', text: 'linger', force: false })
  assert.equal(result.outcome, 'started')
  const id = result.outcome === 'started' ? result.sessionId : ''
  await until('the turn spoke', async () => (await page(engine, id)).events.some((e) => e.kind === 'message' && e.role === 'assistant'))
  return id
}

let rpc = 0
function ask(engine: SessionEngine, id: string): Promise<McpReply> {
  rpc += 1
  return engine.mcp(id, {
    jsonrpc: '2.0',
    id: rpc,
    method: 'tools/call',
    params: { name: 'ask_owner', arguments: { questions: [{ text: 'Which colour?', options: [{ label: 'red' }, { label: 'green' }] }] } },
  })
}

const resultOf = (reply: McpReply): ToolResult => (reply as { body: { result: ToolResult } }).body.result

function tokenOf(notices: NotificationMessage[], n: number): string {
  return notices.filter((x) => x.data?.['kind'] === 'questions')[n]?.data?.['questionsId'] as string
}

async function codexCalls(site: string): Promise<{ argv: string[]; stdin: string }[]> {
  return (await readFile(join(site, '.fake-codex.calls'), 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { argv: string[]; stdin: string })
}

const release = (site: string) => writeFile(join(site, '.fake-codex.go'), '')

const settledOutcomes = (events: readonly SessionEvent[]) =>
  events.flatMap((e) => (e.kind === 'questions' && e.phase === 'settled' ? [e.outcome] : []))

test('released: the call returns AT ONCE, not an error, telling the agent to end its turn', async () => {
  const { engine, siteDir } = await world()
  const id = await lingering(engine)
  const result = resultOf(await ask(engine, id))
  assert.equal(result.isError, undefined)
  assert.equal(result.content[0]?.text, RELEASED_TEXT)
  await release(siteDir)
  await engine.stop()
})

test('answered AFTER the turn ended: the batch survived the turn, and the answer resumes the thread', async () => {
  const { engine, siteDir, notices, locks } = await world()
  const id = await lingering(engine)
  await ask(engine, id)
  await until('noticed', () => tokenOf(notices, 0) !== undefined)
  await release(siteDir)
  await until('the turn ended', async () => (await locks.heldBy('work')) === undefined)
  // Still open after the process ended (Claude's would be cancelled here).
  assert.deepEqual(settledOutcomes((await page(engine, id)).events), [])

  const answer = await engine.answerQuestions(tokenOf(notices, 0), { answers: [{ question: 'q1', kind: 'chosen', options: ['o1'] }] })
  assert.equal(answer.kind, 'answered')
  await until('resumed', async () => (await codexCalls(siteDir)).length === 2)
  const [, resumed] = await codexCalls(siteDir)
  assert.equal(resumed!.argv[1], 'resume')
  assert.ok(resumed!.stdin.startsWith(ANSWER_PREFIX), resumed!.stdin)
  assert.match(resumed!.stdin, /"chosen":\["red"\]/)
  const events = (await page(engine, id)).events
  assert.deepEqual(settledOutcomes(events), ['answered'])
  // The log shows a line, not the JSON the agent got.
  assert.ok(events.some((e) => e.kind === 'message' && e.role === 'user' && e.text === ANSWERS_PASSED))
  await until('the answer turn ended', async () => (await locks.heldBy('work')) === undefined)
  await engine.stop()
})

test('answered WHILE the turn runs: queued, and two batches go as ONE reply when it ends', async () => {
  const { engine, siteDir, notices, locks } = await world()
  const id = await lingering(engine)
  await ask(engine, id)
  await ask(engine, id)
  await until('two notices', () => tokenOf(notices, 1) !== undefined)
  for (const n of [0, 1]) {
    await engine.answerQuestions(tokenOf(notices, n), { answers: [{ question: 'q1', kind: 'chosen', options: ['o2'] }] })
  }
  assert.equal((await codexCalls(siteDir)).length, 1, 'nothing resumes while the turn runs')
  await release(siteDir)
  await until('resumed once', async () => (await codexCalls(siteDir)).length === 2)
  await until('the answer turn ended', async () => (await locks.heldBy('work')) === undefined)
  const calls = await codexCalls(siteDir)
  assert.equal(calls.length, 2, 'ONE reply for both')
  assert.equal(calls[1]!.stdin.split(ANSWER_PREFIX).length - 1, 2)
  await engine.stop()
})

test('expired: written, and nothing resumes', async () => {
  const { engine, siteDir, notices, locks } = await world({ askTimeoutMs: 300 })
  const id = await lingering(engine)
  await ask(engine, id)
  await until('noticed', () => tokenOf(notices, 0) !== undefined)
  await release(siteDir)
  await until('expired', async () => settledOutcomes((await page(engine, id)).events).includes('expired'))
  await until('the turn ended', async () => (await locks.heldBy('work')) === undefined)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal((await codexCalls(siteDir)).length, 1)
  await engine.stop()
})

test('the owner writes in the chat with a batch open: the batch is cancelled, and a late answer resumes nothing', async () => {
  const { engine, siteDir, notices, locks } = await world()
  const id = await lingering(engine)
  await ask(engine, id)
  await until('noticed', () => tokenOf(notices, 0) !== undefined)
  await release(siteDir)
  await until('the turn ended', async () => (await locks.heldBy('work')) === undefined)
  assert.equal((await engine.reply(id, 'never mind, use blue')).outcome, 'started')
  await until('the chat turn ended', async () => (await locks.heldBy('work')) === undefined)
  assert.deepEqual(settledOutcomes((await page(engine, id)).events), ['cancelled'])
  const late = await engine.answerQuestions(tokenOf(notices, 0), { answers: [{ question: 'q1', kind: 'chosen', options: ['o1'] }] })
  assert.notEqual(late.kind, 'answered')
  assert.equal((await codexCalls(siteDir)).length, 2, 'the launch and the chat reply, nothing else')
  await engine.stop()
})

test('a cancel closes a released batch, and answers queued for it are dropped', async () => {
  const { engine, siteDir, notices } = await world()
  const id = await lingering(engine)
  await ask(engine, id)
  await until('noticed', () => tokenOf(notices, 0) !== undefined)
  await engine.cancel(id)
  assert.deepEqual(settledOutcomes((await page(engine, id)).events), ['cancelled'])
  assert.equal((await codexCalls(siteDir)).length, 1)
  await engine.stop()
})

test('Codex’s first turn is told how ask_owner works; the MCP instructions say it too', async () => {
  const { engine, siteDir, locks } = await world()
  const launched = await engine.launch({ siteId: 'work', entryId: 'free', text: 'x', force: false })
  assert.equal(launched.outcome, 'started')
  await until('ended', async () => (await locks.heldBy('work')) === undefined)
  const [first] = await codexCalls(siteDir)
  const instructions = first!.argv.find((arg) => arg.startsWith('developer_instructions='))
  assert.ok(instructions?.includes(JSON.stringify(RELEASE_INSTRUCTION).slice(1, -1)), instructions)
  const init = (await engine.mcp(launched.outcome === 'started' ? launched.sessionId : '', { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })) as {
    body: { result: { instructions: string } }
  }
  assert.ok(init.body.result.instructions.endsWith(RELEASE_INSTRUCTION))
  await engine.stop()
})
