import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { codexDriver, createCodexDriver, describeCodexExit, NOT_INSTALLED } from './index.ts'

const hasCodex = (() => {
  try {
    execFileSync('codex', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test('for real: factotum’s own hooks, with the real bridge, come back TRUSTED, and the turn carries them (0 tokens)', { skip: !hasCodex && 'codex is not installed' }, async () => {
  const ready = await codexDriver.preflight({ cwd: tmpdir() })
  assert.equal(ready.ok, true, JSON.stringify(ready))
  const gate = ready.ok ? (ready.gate ?? []) : []
  assert.ok(gate.some((flag) => flag.startsWith('hooks={PreToolUse=') && flag.includes('onFailure="block"')), gate.join(' '))
  assert.ok(gate.some((flag) => flag.startsWith('hooks.state={') && flag.includes('pre_tool_use:0:0') && flag.includes('stop:0:0')), gate.join(' '))
})

test('no codex: preflight refuses with the reason, never throws', async () => {
  const none = createCodexDriver({ bin: '/nonexistent/codex', node: process.execPath, bridge: '/x.js' })
  assert.deepEqual(await none.preflight({ cwd: tmpdir() }), { ok: false, reason: NOT_INSTALLED })
})

test('describeCodexExit: not installed, no login, and nothing for the rest', () => {
  const exit = (stderr: string) => ({ code: 1, signal: null, stderr, usage: undefined })
  assert.equal(describeCodexExit(exit('spawn codex ENOENT')), NOT_INSTALLED)
  assert.match(describeCodexExit(exit('Error: Not logged in. Run `codex login`')) ?? '', /codex login/)
  assert.equal(describeCodexExit(exit('something else')), undefined)
})
