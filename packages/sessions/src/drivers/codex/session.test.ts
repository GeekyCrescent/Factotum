import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SessionArgsInput } from '../types.ts'
import { codexSession, MCP_TOOL_TIMEOUT_SECONDS, tomlString } from './session.ts'

const FIRST: SessionArgsInput = {
  sessionId: '01a27e00-0000-7000-8000-000000000001',
  invoke: { kind: 'none' },
  input: 'arregla el test "x"',
  settingsPath: '/state/s/settings.json',
  mcpConfigPath: '/state/s/mcp.json',
  contextPath: '/state/s/context.md',
  contextText: 'Hub: /vault/p.md\nDónde retomo: "D1"',
  resume: false,
  model: 'gpt-6.1-sol',
  effort: undefined,
  gate: [],
  threadId: undefined,
  hookUrl: 'http://127.0.0.1:7877/',
}
const GATE = ['-c', 'hooks={PreToolUse=[]}', '-c', 'hooks.state={}']
const THREAD = '01a27be1-7efe-7be1-9ae3-9a4b5d8a0aec'

test('first turn: the whole argv, in order, with the prompt on stdin', () => {
  const launch = codexSession(FIRST, GATE)
  assert.deepEqual(launch.args, [
    'exec',
    '--json',
    '-m',
    'gpt-6.1-sol',
    '-s',
    'danger-full-access',
    '-c',
    'approval_policy="never"',
    ...GATE,
    '-c',
    `mcp_servers.factotum={url="http://127.0.0.1:7877/modules/sessions/mcp/${FIRST.sessionId}", tool_timeout_sec=${MCP_TOOL_TIMEOUT_SECONDS}}`,
    '-c',
    `developer_instructions=${tomlString(FIRST.contextText!)}`,
    '-',
  ])
  assert.equal(launch.stdin, 'arregla el test "x"')
  assert.equal(launch.args.includes('arregla el test "x"'), false, 'ps never sees the prompt')
})

test('env: the session id and the daemon’s base, which the hook bridge inherits (A3)', () => {
  assert.deepEqual(codexSession(FIRST, GATE).env, { FACTOTUM_SESSION_ID: FIRST.sessionId, FACTOTUM_DAEMON_URL: 'http://127.0.0.1:7877' })
})

test('resume: exec resume <thread>, the sandbox by -c and NOT -s (A7b), no developer_instructions, model again', () => {
  const launch = codexSession({ ...FIRST, resume: true, threadId: THREAD }, GATE)
  assert.deepEqual(launch.args.slice(0, 5), ['exec', 'resume', THREAD, '--json', '-m'])
  assert.equal(launch.args.includes('-s'), false)
  assert.ok(launch.args.includes('sandbox_mode="danger-full-access"'))
  assert.ok(launch.args.includes('approval_policy="never"'))
  assert.equal(launch.args.some((arg) => arg.startsWith('developer_instructions=')), false, 'it stays in the thread (A3)')
  assert.equal(launch.args.at(-1), '-')
  for (const flag of GATE) assert.ok(launch.args.includes(flag), 'the gate on EVERY turn')
})

test('the model and the effort go on every turn (A2: the thread does not keep them); absent, neither flag', () => {
  for (const resume of [false, true]) {
    const input = { ...FIRST, resume, threadId: resume ? THREAD : undefined, effort: 'high' }
    const args = codexSession(input, GATE).args
    assert.deepEqual(args.slice(args.indexOf('-m'), args.indexOf('-m') + 2), ['-m', 'gpt-6.1-sol'])
    assert.ok(args.includes('model_reasoning_effort="high"'))
    const bare = codexSession({ ...input, model: undefined, effort: undefined }, GATE).args
    assert.equal(bare.includes('-m'), false)
    assert.equal(bare.some((arg) => arg.startsWith('model_reasoning_effort')), false)
  }
})

test('no hub text: no developer_instructions; a resume without its thread id is a programming error', () => {
  assert.equal(codexSession({ ...FIRST, contextText: undefined }, GATE).args.some((a) => a.startsWith('developer_instructions')), false)
  assert.throws(() => codexSession({ ...FIRST, resume: true, threadId: undefined }, GATE), /thread/)
})

test('a catalog command is a skill with Codex: `$name` on the FIRST turn only (G1)', () => {
  const command = { ...FIRST, invoke: { kind: 'command' as const, name: 'create-spec' }, input: 'un brief' }
  assert.equal(codexSession(command, GATE).stdin, '$create-spec un brief')
  assert.equal(codexSession({ ...command, input: '' }, GATE).stdin, '$create-spec')
  assert.equal(codexSession({ ...command, resume: true, threadId: THREAD }, GATE).stdin, 'un brief')
  // A subagent's text goes as written: its instructions are not in the prompt.
  assert.equal(codexSession({ ...FIRST, invoke: { kind: 'subagent', name: 'code-reviewer' }, input: 'x' }, GATE).stdin, 'x')
})

test('tomlString: a TOML basic string that survives quotes, backslashes, newlines and control characters', () => {
  assert.equal(tomlString('a "b" \\ c\nd\te\u0001'), '"a \\"b\\" \\\\ c\\nd\\te\\u0001"')
})
