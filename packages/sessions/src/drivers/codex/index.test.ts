import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { codexDriver, createCodexDriver, describeCodexExit, NOT_INSTALLED, ONESHOT_HOME, TRUST_HOME } from './index.ts'

const hasCodex = (() => {
  try {
    execFileSync('codex', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test('for real: factotum’s own hooks, with the real bridge, come back TRUSTED, and the turn carries them (0 tokens)', { skip: !hasCodex && 'codex is not installed' }, async () => {
  const ready = await codexDriver.preflight({ cwd: tmpdir(), stateDir: mkdtempSync(join(tmpdir(), 'fx-sessions-state-')) })
  assert.equal(ready.ok, true, JSON.stringify(ready))
  const gate = ready.ok ? (ready.gate ?? []) : []
  assert.ok(gate.some((flag) => flag.startsWith('hooks={PreToolUse=') && flag.includes('onFailure="block"')), gate.join(' '))
  assert.ok(gate.some((flag) => flag.startsWith('hooks.state={') && flag.includes('pre_tool_use:0:0') && flag.includes('stop:0:0')), gate.join(' '))
})

test('no codex: preflight refuses with the reason, never throws', async () => {
  const none = createCodexDriver({ bin: '/nonexistent/codex', node: process.execPath, bridge: '/x.js' })
  assert.deepEqual(await none.preflight({ cwd: tmpdir(), stateDir: tmpdir() }), { ok: false, reason: NOT_INSTALLED })
})

test('describeCodexExit: not installed, no login, and nothing for the rest', () => {
  const exit = (stderr: string) => ({ code: 1, signal: null, stderr, usage: undefined })
  assert.equal(describeCodexExit(exit('spawn codex ENOENT')), NOT_INSTALLED)
  assert.match(describeCodexExit(exit('Error: Not logged in. Run `codex login`')) ?? '', /codex login/)
  assert.equal(describeCodexExit(exit('something else')), undefined)
})

test('the trust home lives in the sessions module’s folder, fixed, not in tmp; a home that cannot be made stops the turn', { skip: !hasCodex && 'codex is not installed' }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'fx-sessions-state-'))
  assert.equal((await codexDriver.preflight({ cwd: tmpdir(), stateDir })).ok, true)
  assert.equal(statSync(join(stateDir, TRUST_HOME)).isDirectory(), true)

  const blocked = join(stateDir, 'a-file')
  writeFileSync(blocked, 'x')
  const refused = await codexDriver.preflight({ cwd: tmpdir(), stateDir: blocked })
  assert.match(refused.ok ? '' : refused.reason, /gate could not be checked/)
})

test('a one-shot call keeps its home in its own folder (`<run>/codex-home`); with no folder it refuses, never the owner’s', async () => {
  const run = mkdtempSync(join(tmpdir(), 'fx-run-'))
  const input = { model: 'm', effort: undefined, prompt: 'p', promptVia: 'stdin' as const, output: { kind: 'text' as const } }
  const spec = codexDriver.oneShot(input, { cwd: run })
  assert.deepEqual(spec.env, { CODEX_HOME: join(run, ONESHOT_HOME) })
  assert.throws(() => codexDriver.oneShot(input), /needs its folder/)
})
