import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { claudeDriver } from './drivers/claude/index.ts'
import type { Driver, SessionArgsInput } from './drivers/types.ts'
import { buildArgs, runAgent, spawnPlan, type RunOptions } from './run.ts'
import type { EventInput } from './types.ts'

const SESSION: SessionArgsInput = {
  sessionId: 'sid-1',
  invoke: { kind: 'none' },
  input: 'hello',
  settingsPath: '/state/settings.json',
  mcpConfigPath: '/state/mcp.json',
  contextPath: '/state/context.md',
  resume: false,
  model: 'opus[1m]',
  hookUrl: 'http://127.0.0.1:7877',
  contextText: undefined,
  threadId: undefined,
  effort: undefined,
  gate: [],
}

const quiet = async (): Promise<void> => {}

function options(overrides: Partial<RunOptions> = {}): RunOptions {
  return { driver: claudeDriver, session: SESSION, cwd: '/repo', onEvent: quiet, ...overrides }
}

test('with Claude the spawn is the one of before: claude, buildArgs, stdin ignored, its own group, NO env', () => {
  const plan = spawnPlan(options())
  assert.equal(plan.bin, 'claude')
  assert.deepEqual(plan.args, buildArgs(SESSION))
  assert.deepEqual(plan.options, { cwd: '/repo', stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  assert.equal('env' in plan.options, false, 'without an env key the child inherits process.env, as before')
  assert.equal(plan.stdin, undefined)
})

test('with Claude, a resume is buildArgs of a resume, and the test seam still wins over driver.bin', () => {
  const resume = { ...SESSION, resume: true }
  const plan = spawnPlan(options({ session: resume, bin: '/fake/claude' }))
  assert.equal(plan.bin, '/fake/claude')
  assert.deepEqual(plan.args, buildArgs(resume))
})

/** A driver whose CLI is `node -e`: it prints its stdin and one env var back as stream lines. */
function echoDriver(): Driver {
  const script = [
    "let input = ''",
    "process.stdin.on('data', (c) => (input += c))",
    "process.stdin.on('end', () => {",
    "  console.log(JSON.stringify({ thread: 'th-1' }))",
    "  console.log(JSON.stringify({ text: input + '|' + process.env.FACTOTUM_PROBE }))",
    "  console.log(JSON.stringify({ thread: 'th-2' }))",
    '})',
  ].join('\n')
  return {
    ...claudeDriver,
    bin: process.execPath,
    session: (input) => ({ args: ['-e', script], env: { FACTOTUM_PROBE: 'from-env' }, stdin: input.input }),
    translator: () => {
      let thread: string | undefined
      return {
        push: (line) => {
          const record = line as { thread?: string; text?: string }
          if (record.thread !== undefined) thread ??= record.thread
          return record.text === undefined ? [] : [{ kind: 'message', role: 'assistant', text: record.text }]
        },
        threadId: () => thread,
      }
    },
  }
}

test('a driver with env and stdin: stdin is written and closed, env is merged over process.env', () => {
  const plan = spawnPlan(options({ driver: echoDriver() }))
  assert.deepEqual(plan.options.stdio, ['pipe', 'pipe', 'pipe'])
  const env = plan.options.env as NodeJS.ProcessEnv
  assert.equal(env.FACTOTUM_PROBE, 'from-env')
  assert.equal(env.PATH, process.env.PATH)
  assert.equal(plan.stdin, 'hello')
})

test('over a real process: the turn reads stdin and env, and onThread fires ONCE with the first id', async () => {
  const events: EventInput[] = []
  const threads: string[] = []
  const agent = runAgent(
    options({
      driver: echoDriver(),
      cwd: tmpdir(),
      onEvent: async (event) => void events.push(event),
      onThread: (id) => threads.push(id),
    }),
  )
  const exit = await agent.done
  assert.equal(exit.code, 0, exit.stderr)
  assert.deepEqual(events, [{ kind: 'message', role: 'assistant', text: 'hello|from-env' }])
  assert.deepEqual(threads, ['th-1'])
})

test('an onThread that throws costs nothing: the turn still ends with its events', async () => {
  const events: EventInput[] = []
  const agent = runAgent(
    options({
      driver: echoDriver(),
      cwd: tmpdir(),
      onEvent: async (event) => void events.push(event),
      onThread: () => {
        throw new Error('meta write failed')
      },
    }),
  )
  assert.equal((await agent.done).code, 0)
  assert.equal(events.length, 1)
})
