import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StreamTranslator } from '../../parse.ts'
import { hookSettings, serializeSettings } from '../../permissions/settings.ts'
import { buildArgs } from '../../run.ts'
import { codexDriver } from '../codex/index.ts'
import { driverFor } from '../index.ts'
import type { OneShotInput, SessionArgsInput } from '../types.ts'
import { claudeDriver } from './index.ts'
import { claudeOneShotArgs } from './oneshot.ts'

const SESSION: SessionArgsInput = {
  sessionId: 'sid-1',
  invoke: { kind: 'command', name: 'create-spec' },
  input: 'a brief',
  settingsPath: '/s.json',
  mcpConfigPath: '/m.json',
  contextPath: undefined,
  resume: false,
  model: 'fable',
  hookUrl: 'http://127.0.0.1:7877',
  contextText: undefined,
  threadId: undefined,
  effort: undefined,
  gate: [],
}

test('driverFor: claude is the Claude driver, codex the Codex one (block D)', () => {
  assert.equal(driverFor({ name: 'claude' }), claudeDriver)
  assert.equal(driverFor({ name: 'codex' }), codexDriver)
})

test('the Claude driver is today’s CLI: claude, buildArgs, no env, no stdin', () => {
  assert.equal(claudeDriver.name, 'claude')
  assert.equal(claudeDriver.bin, 'claude')
  for (const resume of [false, true]) {
    const launch = claudeDriver.session({ ...SESSION, resume })
    assert.deepEqual(launch.args, buildArgs({ ...SESSION, resume }))
    assert.deepEqual(launch.env, {})
    assert.equal(launch.stdin, undefined)
  }
})

test('its translator is StreamTranslator, line for line, and never reports a thread', () => {
  const lines: unknown[] = [
    { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'done' },
    { type: 'system', subtype: 'init' },
  ]
  const reference = new StreamTranslator()
  const translator = claudeDriver.translator()
  for (const line of lines) {
    assert.deepEqual(translator.push(line), reference.translate(line))
    assert.equal(translator.threadId(), undefined)
  }
  // A NEW translator per process: state does not leak from one to the next.
  assert.notEqual(claudeDriver.translator(), translator)
})

test('its gate file is the --settings of permissions/settings.ts, byte for byte', () => {
  const hookUrl = 'http://127.0.0.1:7877'
  assert.equal(claudeDriver.gateFiles({ hookUrl }).settings, serializeSettings(hookSettings(hookUrl)))
})

const STDIN_SCHEMA: OneShotInput = {
  model: 'haiku',
  effort: 'low',
  prompt: 'the owner’s words',
  promptVia: 'stdin',
  output: { kind: 'schema', schema: '{"type":"object"}' },
}

test('a one-shot by stdin: no prompt in argv, no files, the prompt is the stdin', () => {
  const spec = claudeDriver.oneShot(STDIN_SCHEMA)
  assert.deepEqual(spec.files, [])
  assert.equal(spec.stdin, 'the owner’s words')
  assert.deepEqual(spec.args('/anywhere'), claudeOneShotArgs(STDIN_SCHEMA))
  assert.equal(spec.args('/anywhere').includes('the owner’s words'), false, 'ps must not see the prompt')
})

test('a one-shot by argv with text output (the titler): prompt after -p, stdin closed', () => {
  const spec = claudeDriver.oneShot({ ...STDIN_SCHEMA, promptVia: 'argv', output: { kind: 'text' } })
  assert.equal(spec.stdin, undefined)
  const args = spec.args('/anywhere')
  assert.deepEqual(args.slice(0, 2), ['-p', 'the owner’s words'])
  assert.deepEqual(args.slice(-2), ['--output-format', 'text'])
  assert.equal(args.includes('--json-schema'), false)
})

test('a one-shot with a system file and no effort (jobs): the file before the output, no --effort', () => {
  const args = claudeOneShotArgs({ ...STDIN_SCHEMA, effort: undefined, systemFile: '/state/prompts/master.txt' })
  assert.equal(args.includes('--effort'), false)
  const file = args.indexOf('--append-system-prompt-file')
  assert.equal(args[file + 1], '/state/prompts/master.txt')
  assert.ok(file < args.indexOf('--output-format'))
})

test('the ask window with Claude is today’s, number for number: 3600 s, and the daemon waits 3570 s (E5b)', async () => {
  const { ASK_TIMEOUT_SECONDS, HOOK_TIMEOUT_SECONDS } = await import('../../permissions/settings.ts')
  assert.equal(claudeDriver.hookWindowSeconds, 3600)
  assert.equal(claudeDriver.hookWindowSeconds, HOOK_TIMEOUT_SECONDS)
  assert.equal(claudeDriver.hookWindowSeconds - claudeDriver.askMarginSeconds, ASK_TIMEOUT_SECONDS)
  assert.equal(ASK_TIMEOUT_SECONDS, 3570)
  assert.equal(claudeDriver.asks, 'hold')
})

test('Codex’s window: the same W, a 60 s margin, and its bridge between the two (D5, table)', () => {
  assert.equal(codexDriver.hookWindowSeconds, 3600)
  assert.equal(codexDriver.hookWindowSeconds - codexDriver.askMarginSeconds, 3540)
  assert.equal(codexDriver.asks, 'release')
})
