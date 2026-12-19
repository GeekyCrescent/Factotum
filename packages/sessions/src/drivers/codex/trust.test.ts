import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { allTrusted, askHooksList, createTrust, parseHooksList, stateFlags, type HookTrust, type TrustResult } from './trust.ts'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'app-server-hooks-list-0.177.4.jsonl')
const GATE = [
  '-c',
  'hooks={PreToolUse=[{matcher="*", hooks=[{type="command", command="node /x/gate-bridge.mjs pre", timeout=3570, onFailure="block"}]}], Stop=[{hooks=[{type="command", command="node /x/gate-bridge.mjs stop", timeout=15}]}]}',
]

function answer(): unknown {
  return readFileSync(FIXTURE, 'utf8')
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as { id?: unknown })
    .find((m) => m.id === 2)
}

test('parseHooksList: the session-flag hooks of the real answer, with key, hash and status', () => {
  const parsed = parseHooksList(answer())
  assert.equal(parsed.ok, true)
  const hooks = parsed.ok ? parsed.hooks : []
  assert.deepEqual(
    hooks.map((h) => [h.key, h.trustStatus]),
    [
      ['/<session-flags>/config.toml:pre_tool_use:0:0', 'untrusted'],
      ['/<session-flags>/config.toml:stop:0:0', 'untrusted'],
    ],
  )
  assert.match(hooks[0]!.currentHash, /^sha256:[0-9a-f]{64}$/)
})

test('parseHooksList: an error, no data or a hook without its fields is a reason; the owner’s own hooks are not ours', () => {
  assert.equal(parseHooksList({ error: { message: 'nope' } }).ok, false)
  assert.equal(parseHooksList({ result: {} }).ok, false)
  assert.equal(parseHooksList({ result: { data: [{ hooks: [{ source: 'sessionFlags', key: 'k' }] }] } }).ok, false)
  assert.deepEqual(parseHooksList({ result: { data: [{ hooks: [{ source: 'user', key: 'k', currentHash: 'h', trustStatus: 'trusted' }] }] } }), { ok: true, hooks: [] })
})

test('stateFlags: one inline table, keys and hashes quoted (the dotted form is refused, A3)', () => {
  const hooks: HookTrust[] = [
    { key: '/<session-flags>/config.toml:pre_tool_use:0:0', currentHash: 'sha256:aa', trustStatus: 'untrusted' },
    { key: '/<session-flags>/config.toml:stop:0:0', currentHash: 'sha256:bb', trustStatus: 'untrusted' },
  ]
  assert.deepEqual(stateFlags(hooks), [
    '-c',
    'hooks.state={"/<session-flags>/config.toml:pre_tool_use:0:0"={trusted_hash="sha256:aa"}, "/<session-flags>/config.toml:stop:0:0"={trusted_hash="sha256:bb"}}',
  ])
})

test('allTrusted: every one trusted and the count right; else the reason names the hook', () => {
  const ok = { key: 'a', currentHash: 'h', trustStatus: 'trusted' }
  assert.deepEqual(allTrusted([ok, { ...ok, key: 'b' }], 2), { ok: true })
  assert.match((allTrusted([ok, { ...ok, key: 'b', trustStatus: 'modified' }], 2) as { reason: string }).reason, /b \(modified\)/)
  assert.match((allTrusted([ok], 2) as { reason: string }).reason, /1 of factotum's 2/)
})

test('createTrust: hashes once per version and definition, then checked WITH the state on every call', async () => {
  const asked: (readonly string[])[] = []
  const hooks = (status: string): TrustResult => ({ ok: true, hooks: [{ key: 'k', currentHash: 'sha256:1', trustStatus: status }] })
  const homes = new Set<string>()
  const trust = createTrust(async (flags, codexHome) => {
    asked.push(flags)
    homes.add(codexHome)
    return hooks(flags.some((f) => f.startsWith('hooks.state=')) ? 'trusted' : 'untrusted')
  })
  const first = await trust('0.177.4', GATE, 1, '/home')
  assert.deepEqual(first, { ok: true, flags: ['-c', 'hooks.state={"k"={trusted_hash="sha256:1"}}'] })
  await trust('0.177.4', GATE, 1, '/home')
  assert.equal(asked.filter((f) => !f.some((x) => x.startsWith('hooks.state='))).length, 1, 'the hash is cached')
  assert.equal(asked.length, 3, 'the check runs every time')
  await trust('0.178.0', GATE, 1, '/home')
  assert.equal(asked.length, 5, 'a new version hashes again')
  assert.deepEqual([...homes], ['/home'], 'every question goes with the home it was given')
})

test('createTrust: a check that does not come back trusted is refused, and forgets the cache', async () => {
  const trust = createTrust(async () => ({ ok: true, hooks: [{ key: 'k', currentHash: 'h', trustStatus: 'modified' }] }))
  const result = await trust('v', GATE, 1, '/home')
  assert.equal(result.ok, false)
  const down = createTrust(async () => ({ ok: false, reason: 'codex app-server could not start: ENOENT' }))
  assert.deepEqual(await down('v', GATE, 1, '/home'), { ok: false, reason: 'codex app-server could not start: ENOENT' })
})

const hasCodex = (() => {
  try {
    execFileSync('codex', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

test('for real, with codex: untrusted without state, TRUSTED with the flags createTrust builds (0 tokens)', { skip: !hasCodex && 'codex is not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factotum-trust-'))
  const ask = (flags: readonly string[]) => askHooksList(flags, { bin: 'codex', cwd: dir, codexHome: mkdtempSync(join(dir, 'home-')), timeoutMs: 20_000 })
  const plain = await ask(GATE)
  assert.equal(plain.ok && plain.hooks.every((h) => h.trustStatus === 'untrusted'), true, JSON.stringify(plain))
  const trusted = await createTrust(ask)('real', GATE, 2, dir)
  assert.equal(trusted.ok, true, JSON.stringify(trusted))
})

test('askHooksList: a binary that is not there is a reason, never a throw', async () => {
  const result = await askHooksList(GATE, { bin: '/nonexistent/codex', cwd: tmpdir(), codexHome: tmpdir(), timeoutMs: 5_000 })
  assert.equal(result.ok, false)
})
