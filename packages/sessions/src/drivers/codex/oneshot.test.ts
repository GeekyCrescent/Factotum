import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RawOutcome } from '../oneshot-run.ts'
import type { OneShotInput } from '../types.ts'
import { codexOneShot, LIMIT_REASON, AUTH_REASON } from './oneshot.ts'

const FIXTURE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'oneshot-0.177.4-schema.jsonl'), 'utf8')

const SCHEMA: OneShotInput = {
  model: 'gpt-5.6-luna',
  effort: 'low',
  prompt: 'comprar leche',
  promptVia: 'stdin',
  output: { kind: 'schema', schema: '{"type":"object"}' },
}

const raw = (over: Partial<RawOutcome> = {}): RawOutcome => ({
  started: true,
  code: 0,
  stdout: '',
  truncated: false,
  stderr: '',
  spawnError: undefined,
  stdinError: undefined,
  timedOut: false,
  aborted: false,
  ...over,
})

const lines = (...items: unknown[]) => items.map((item) => JSON.stringify(item)).join('\n')
const answer = (text: string, usage = { input_tokens: 4127, cached_input_tokens: 3000, output_tokens: 20 }) =>
  lines(
    { type: 'thread.started', thread_id: 't' },
    { type: 'item.completed', item: { id: 'a', type: 'agent_message', text: 'thinking…', phase: 'commentary' } },
    { type: 'item.completed', item: { id: 'b', type: 'agent_message', text, phase: 'final_answer' } },
    { type: 'turn.completed', usage },
  )

test('the WHOLE argv of the minimal prompt (A8b), in order: a missing flag is tokens lost on every call', () => {
  const spec = codexOneShot(SCHEMA)
  assert.deepEqual(spec.args('/run/x'), [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--ephemeral',
    '--ignore-user-config',
    '-s',
    'read-only',
    '-c',
    'approval_policy="never"',
    '-m',
    'gpt-5.6-luna',
    '-c',
    'model_reasoning_effort="low"',
    '-c',
    'model_instructions_file="/run/x/instructions.md"',
    '--disable',
    'shell_tool',
    '--disable',
    'unified_exec',
    '--disable',
    'sleep_tool',
    '--disable',
    'apps',
    '--disable',
    'image_generation',
    '--disable',
    'goals',
    '--disable',
    'browser_use',
    '--disable',
    'computer_use',
    '--disable',
    'in_app_browser',
    '--disable',
    'view_image',
    '-c',
    'skills.include_instructions=false',
    '-c',
    'include_environment_context=false',
    '-c',
    'include_permissions_instructions=false',
    '-c',
    'include_apps_instructions=false',
    '-c',
    'web_search="disabled"',
    '--output-schema',
    '/run/x/schema.json',
    '-',
  ])
  assert.equal(spec.stdin, 'comprar leche', 'by stdin always, where ps cannot see it')
  assert.deepEqual(
    spec.files.map((f) => f.name),
    ['instructions.md', 'schema.json'],
  )
  assert.equal(spec.files.find((f) => f.name === 'schema.json')?.content, '{"type":"object"}')
})

test('text output (the titler): no schema file, no --output-schema; argv prompt still goes by stdin', () => {
  const spec = codexOneShot({ ...SCHEMA, promptVia: 'argv', output: { kind: 'text' }, effort: undefined })
  const args = spec.args('/d')
  assert.equal(args.includes('--output-schema'), false)
  assert.equal(args.some((a) => a.startsWith('model_reasoning_effort')), false)
  assert.deepEqual(spec.files.map((f) => f.name), ['instructions.md'])
  assert.equal(spec.stdin, 'comprar leche')
})

test('a system file (jobs’ master CV) becomes the instructions themselves: no instructions.md written', () => {
  const spec = codexOneShot({ ...SCHEMA, systemFile: '/state/prompts/master-abc.txt' })
  assert.ok(spec.args('/d').includes('model_instructions_file="/state/prompts/master-abc.txt"'))
  assert.deepEqual(spec.files.map((f) => f.name), ['schema.json'])
})

test('classify: the LAST final_answer, parsed as JSON for a schema; the usage of turn.completed; no cost', () => {
  const spec = codexOneShot(SCHEMA)
  const outcome = spec.classify!(raw({ stdout: answer('{"a":1}') }))
  assert.deepEqual(outcome, {
    ok: true,
    value: { a: 1 },
    usage: { inputTokens: 4127, cachedInputTokens: 3000, outputTokens: 20, ms: 0, model: 'gpt-5.6-luna' },
  })
  assert.equal('costUsd' in (outcome.ok ? outcome.usage : {}), false)
})

test('classify on the measured fixture (A8): the answer comes out as an object', () => {
  const outcome = codexOneShot(SCHEMA).classify!(raw({ stdout: FIXTURE }))
  assert.equal(outcome.ok, true)
  assert.deepEqual(outcome.ok ? Object.keys(outcome.value as object) : [], ['categoria', 'titulo'])
})

test('classify, text: the final answer as it came', () => {
  const outcome = codexOneShot({ ...SCHEMA, output: { kind: 'text' } }).classify!(raw({ stdout: answer('Arreglar el test') }))
  assert.equal(outcome.ok && outcome.value, 'Arreglar el test')
})

test('classify: failures in our words, never the CLI’s text or the answer', () => {
  const spec = codexOneShot(SCHEMA)
  const cases: [string, RawOutcome, string, RegExp][] = [
    ['not logged in (A1)', raw({ code: 1, stderr: 'Error: Not logged in. Run `codex login`' }), 'auth', new RegExp(AUTH_REASON)],
    ['a limit', raw({ code: 1, stdout: lines({ type: 'turn.failed', error: { message: "You've hit your usage limit. Try again later." } }) }), 'limit', new RegExp(LIMIT_REASON)],
    ['a rate limit', raw({ code: 1, stdout: lines({ type: 'error', message: 'Rate limit reached for requests' }) }), 'limit', /limit/],
    ['turn.failed', raw({ code: 1, stdout: lines({ type: 'turn.failed', error: { message: 'secret model detail' } }) }), 'failed', /^codex failed$/],
    ['not JSON', raw({ stdout: answer('not json') }), 'failed', /not JSON/],
    ['no answer', raw({ stdout: lines({ type: 'turn.completed', usage: {} }) }), 'failed', /no answer/],
    ['timed out', raw({ timedOut: true, code: null }), 'failed', /no answer within/],
    ['stopped', raw({ aborted: true, code: null }), 'failed', /^stopped$/],
    ['not installed', raw({ started: false, spawnError: Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' }) }), 'failed', /could not start/],
    ['truncated', raw({ truncated: true, stdout: answer('{}') }), 'failed', /truncated/],
  ]
  for (const [what, input, kind, reason] of cases) {
    const outcome = spec.classify!(input)
    assert.equal(outcome.ok, false, what)
    if (!outcome.ok) {
      assert.equal(outcome.kind, kind, what)
      assert.match(outcome.reason, reason, what)
      assert.doesNotMatch(outcome.reason, /secret|not json|leche/, what)
    }
  }
})

test('block I1: given a home of its own, the call runs with it (CODEX_HOME); without one, the env is untouched', () => {
  assert.deepEqual(codexOneShot(SCHEMA, { codexHome: '/own/home' }).env, { CODEX_HOME: '/own/home' })
  assert.equal(codexOneShot(SCHEMA).env, undefined)
})
