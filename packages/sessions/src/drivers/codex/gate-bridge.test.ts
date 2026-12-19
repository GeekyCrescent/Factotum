import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BRIDGE = join(dirname(fileURLToPath(import.meta.url)), 'gate-bridge.ts')
const PAYLOAD = { session_id: 'codex-thread', tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch' }, tool_use_id: 'exec-1' }

interface Run {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

function run(mode: string, env: Record<string, string | undefined>, stdin = JSON.stringify(PAYLOAD)): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BRIDGE, mode], { env: { PATH: process.env['PATH'], ...env } as NodeJS.ProcessEnv })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()))
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(stdin)
  })
}

/** A daemon double: records what reached it and answers `reply`. */
async function daemon(reply: (req: IncomingMessage, body: unknown, res: ServerResponse) => void) {
  const seen: { path: string | undefined; body: unknown }[] = []
  const server = createServer((req, res) => {
    let text = ''
    req.on('data', (c: Buffer) => (text += c.toString()))
    req.on('end', () => {
      const body = JSON.parse(text) as unknown
      seen.push({ path: req.url, body })
      reply(req, body, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
const decision = (permissionDecision: string, reason: string) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason: reason },
})

test('pre, allow: exit 0 and NOTHING on stdout (Codex refuses an explicit allow, A5); the payload wrapped for the gate', async () => {
  const d = await daemon((_req, _body, res) => json(res, 200, decision('allow', 'writes where it belongs')))
  const result = await run('pre', { FACTOTUM_DAEMON_URL: `${d.url}/`, FACTOTUM_SESSION_ID: 'sid-1' })
  await d.close()
  assert.deepEqual(result, { code: 0, stdout: '', stderr: '' })
  assert.deepEqual(d.seen, [{ path: '/modules/sessions/hooks/pre-tool-use', body: { driver: 'codex', sessionId: 'sid-1', raw: PAYLOAD } }])
})

test('pre, deny: exit 0 with ONE whole JSON deny, its reason never empty', async () => {
  for (const reason of ['writes outside work: /etc/x', '']) {
    const d = await daemon((_req, _body, res) => json(res, 200, decision('deny', reason)))
    const result = await run('pre', { FACTOTUM_DAEMON_URL: d.url, FACTOTUM_SESSION_ID: 'sid-1' })
    await d.close()
    assert.equal(result.code, 0)
    const parsed = JSON.parse(result.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }
    assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny')
    assert.ok(parsed.hookSpecificOutput.permissionDecisionReason.length > 0)
  }
})

test('pre, every failure is exit 2 with a reason on stderr and nothing on stdout', async () => {
  const cases: { what: string; env: Record<string, string>; reply?: (res: ServerResponse) => void; stdin?: string }[] = [
    { what: 'no daemon', env: { FACTOTUM_DAEMON_URL: 'http://127.0.0.1:9', FACTOTUM_SESSION_ID: 's' } },
    { what: 'no env', env: {} },
    { what: 'a 503', env: {}, reply: (res) => json(res, 503, { error: {} }) },
    { what: 'neither allow nor deny', env: {}, reply: (res) => json(res, 200, decision('ask', 'x')) },
    { what: 'not JSON', env: {}, reply: (res) => (res.writeHead(200), res.end('<html>')) },
    { what: 'a payload that is not JSON', env: {}, reply: (res) => json(res, 200, decision('allow', 'x')), stdin: '{nope' },
  ]
  for (const c of cases) {
    const d = c.reply === undefined ? undefined : await daemon((_req, _body, res) => c.reply!(res))
    const env = d === undefined ? c.env : { FACTOTUM_DAEMON_URL: d.url, FACTOTUM_SESSION_ID: 's' }
    const result = await run('pre', env, c.stdin)
    await d?.close()
    assert.equal(result.code, 2, c.what)
    assert.equal(result.stdout, '', c.what)
    assert.ok(result.stderr.trim().length > 0, `${c.what}: stderr must say why (exit 2 without it is let through, A5)`)
  }
})

test('stop: the daemon’s «send it back» becomes decision:block; a pass writes nothing', async () => {
  const back = await daemon((_req, _body, res) => json(res, 200, { decision: 'block', reason: 'write the hub too' }))
  const blocked = await run('stop', { FACTOTUM_DAEMON_URL: back.url, FACTOTUM_SESSION_ID: 's' })
  await back.close()
  assert.deepEqual(blocked, { code: 0, stdout: JSON.stringify({ decision: 'block', reason: 'write the hub too' }), stderr: '' })
  assert.equal(back.seen[0]?.path, '/modules/sessions/hooks/stop')

  const pass = await daemon((_req, _body, res) => json(res, 200, {}))
  assert.deepEqual(await run('stop', { FACTOTUM_DAEMON_URL: pass.url, FACTOTUM_SESSION_ID: 's' }), { code: 0, stdout: '', stderr: '' })
  await pass.close()
})

test('stop: ANY failure lets the turn end — exit 0, nothing written (the opposite of pre)', async () => {
  assert.deepEqual(await run('stop', { FACTOTUM_DAEMON_URL: 'http://127.0.0.1:9', FACTOTUM_SESSION_ID: 's' }), { code: 0, stdout: '', stderr: '' })
  assert.deepEqual(await run('stop', {}), { code: 0, stdout: '', stderr: '' })
  const broken = await daemon((_req, _body, res) => json(res, 500, {}))
  assert.deepEqual(await run('stop', { FACTOTUM_DAEMON_URL: broken.url, FACTOTUM_SESSION_ID: 's' }), { code: 0, stdout: '', stderr: '' })
  await broken.close()
})

test('an unknown mode is exit 2 with its reason', async () => {
  const result = await run('later', {})
  assert.equal(result.code, 2)
  assert.match(result.stderr, /pre or stop/)
})
