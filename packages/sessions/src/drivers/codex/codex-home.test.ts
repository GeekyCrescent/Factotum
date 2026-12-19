import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureCodexHome, HOME_ROTATE_MS, PREVIOUS_SUFFIX } from './codex-home.ts'

const DAY = HOME_ROTATE_MS

async function ownerAuth(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'fx-owner-codex-'))
  await writeFile(join(dir, 'auth.json'), '{"synthetic":true}', { mode: 0o600 })
  await writeFile(join(dir, 'AGENTS.md'), 'the owner rules, which a one-shot call must not load')
  return join(dir, 'auth.json')
}

async function stateDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'fx-module-state-'))
}

test('a fixed home inside the module’s folder: private, only the login linked, never the owner’s AGENTS.md (I1)', async () => {
  // Arrange
  const auth = await ownerAuth()
  const dir = join(await stateDir(), 'run', 'codex-home')

  // Act
  const result = ensureCodexHome({ dir, ownerAuth: auth, now: () => 0 })

  // Assert
  assert.deepEqual(result, { ok: true, path: dir })
  assert.equal(await readlink(join(dir, 'auth.json')), auth)
  await assert.rejects(stat(join(dir, 'AGENTS.md')))
  assert.equal((await stat(dir)).mode & 0o777, 0o700)
})

test('the same folder on every use, across restarts: nothing piles up', async () => {
  const auth = await ownerAuth()
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, ownerAuth: auth, now: () => 0 })
  await writeFile(join(dir, 'models_cache.json'), 'kept between uses')

  const again = ensureCodexHome({ dir, ownerAuth: auth, now: () => DAY - 1 })

  assert.deepEqual(again, { ok: true, path: dir })
  assert.equal(await readFile(join(dir, 'models_cache.json'), 'utf8'), 'kept between uses')
})

test('REGULAR CLEANING: after a day the home starts clean; the old one waits a day as .prev, then goes', async () => {
  const auth = await ownerAuth()
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, ownerAuth: auth, now: () => 0 })
  await writeFile(join(dir, 'logs_2.sqlite'), 'day one')

  // A day later: rotated. Codex's files of day one are in .prev, the home is fresh, the login linked again.
  assert.equal(ensureCodexHome({ dir, ownerAuth: auth, now: () => DAY }).ok, true)
  await assert.rejects(stat(join(dir, 'logs_2.sqlite')))
  assert.equal(await readFile(join(`${dir}${PREVIOUS_SUFFIX}`, 'logs_2.sqlite'), 'utf8'), 'day one')
  assert.equal(await readlink(join(dir, 'auth.json')), auth)

  // Another day: day one is gone for good, day two is the .prev. Never more than two folders.
  await writeFile(join(dir, 'logs_2.sqlite'), 'day two')
  assert.equal(ensureCodexHome({ dir, ownerAuth: auth, now: () => 2 * DAY }).ok, true)
  assert.equal(await readFile(join(`${dir}${PREVIOUS_SUFFIX}`, 'logs_2.sqlite'), 'utf8'), 'day two')
})

test('a home with no owner login (the gate’s trust home) rotates the same way and links nothing', async () => {
  const dir = join(await stateDir(), 'codex-trust-home')
  assert.equal(ensureCodexHome({ dir, now: () => 0 }).ok, true)
  await assert.rejects(stat(join(dir, 'auth.json')))
  assert.equal(ensureCodexHome({ dir, now: () => DAY }).ok, true)
  assert.equal((await stat(`${dir}${PREVIOUS_SUFFIX}`)).isDirectory(), true)
})

test('the link follows the owner’s login when it moves, and a removed link is put back', async () => {
  const authA = await ownerAuth()
  const authB = await ownerAuth()
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, ownerAuth: authA, now: () => 0 })
  ensureCodexHome({ dir, ownerAuth: authB, now: () => 1 })
  assert.equal(await readlink(join(dir, 'auth.json')), authB)
  await rm(join(dir, 'auth.json'))
  ensureCodexHome({ dir, ownerAuth: authB, now: () => 2 })
  assert.equal(await readlink(join(dir, 'auth.json')), authB)
})

test('a REAL auth.json is never deleted, nor rotated away: it may hold the only refreshed login (security review)', async () => {
  const auth = await ownerAuth()
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, ownerAuth: auth, now: () => 0 })
  await rm(join(dir, 'auth.json'))
  await writeFile(join(dir, 'auth.json'), '{"refreshed":true}')

  // Not now, and not a day later: every use fails with the path, and the file stays.
  for (const now of [1, DAY, 3 * DAY]) {
    const result = ensureCodexHome({ dir, ownerAuth: auth, now: () => now })
    assert.match(result.ok ? '' : result.reason, /is a file, not the link/)
  }
  assert.equal(await readFile(join(dir, 'auth.json'), 'utf8'), '{"refreshed":true}')
})

test('a .prev holding a real auth.json is never deleted either: the rotation stops and says why', async () => {
  const auth = await ownerAuth()
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, ownerAuth: auth, now: () => 0 })
  ensureCodexHome({ dir, ownerAuth: auth, now: () => DAY })
  await rm(join(`${dir}${PREVIOUS_SUFFIX}`, 'auth.json'))
  await writeFile(join(`${dir}${PREVIOUS_SUFFIX}`, 'auth.json'), '{"refreshed":true}')

  const result = ensureCodexHome({ dir, ownerAuth: auth, now: () => 2 * DAY })

  assert.match(result.ok ? '' : result.reason, /is a file, not the link/)
  assert.equal(await readFile(join(`${dir}${PREVIOUS_SUFFIX}`, 'auth.json'), 'utf8'), '{"refreshed":true}')
})

test('a home that is no longer private is refused, not used', async () => {
  const auth = await ownerAuth()
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, ownerAuth: auth, now: () => 0 })
  await chmod(dir, 0o755)
  const result = ensureCodexHome({ dir, ownerAuth: auth, now: () => 1 })
  assert.match(result.ok ? '' : result.reason, /not private/)
})

test('a folder that cannot be made is a reason, not a throw', async () => {
  const blocker = join(await stateDir(), 'a-file')
  await writeFile(blocker, 'x')
  const result = ensureCodexHome({ dir: join(blocker, 'codex-home'), now: () => 0 })
  assert.equal(result.ok, false)
  assert.match(result.ok ? '' : result.reason, /codex home/)
})

test('a home made before the marker existed (no .factotum-home) is rotated on first use, not trusted', async () => {
  const dir = join(await stateDir(), 'codex-home')
  await mkdir(dir, { mode: 0o700 })
  await writeFile(join(dir, 'logs_2.sqlite'), 'old')
  assert.equal(ensureCodexHome({ dir, now: () => 0 }).ok, true)
  await assert.rejects(stat(join(dir, 'logs_2.sqlite')))
})

// --- The security review of the rotation (2026-12-19) ------------------------------------------------------

test('CRITICAL: a home that is a SYMLINK (to ~/.codex, say) is refused; the real auth.json behind it survives', async () => {
  const auth = await ownerAuth()
  const owner = join(auth, '..')
  const dir = join(await stateDir(), 'codex-home')
  await symlink(owner, dir)

  for (const now of [0, DAY, 3 * DAY]) {
    const result = ensureCodexHome({ dir, ownerAuth: auth, now: () => now })
    assert.match(result.ok ? '' : result.reason, /not a folder of its own/)
  }

  assert.equal(await readFile(auth, 'utf8'), '{"synthetic":true}')
  assert.equal((await lstat(auth)).isFile(), true)
})

test('the owner’s own CODEX_HOME is never used as a home', async () => {
  const auth = await ownerAuth()
  const owner = join(auth, '..')
  await chmod(owner, 0o700)
  const result = ensureCodexHome({ dir: owner, ownerAuth: auth, now: () => 0 })
  assert.match(result.ok ? '' : result.reason, /owner's own CODEX_HOME/)
  assert.equal(await readFile(auth, 'utf8'), '{"synthetic":true}')
})

test('a marker in the future (a clock set back) counts as old: the home is cleaned, not kept for ever', async () => {
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, now: () => 10 * DAY })
  await writeFile(join(dir, 'logs_2.sqlite'), 'grows')
  assert.equal(ensureCodexHome({ dir, now: () => DAY }).ok, true)
  await assert.rejects(stat(join(dir, 'logs_2.sqlite')))
})

test('a .prev that has been one for less than a day is NOT deleted: the rotation waits (a call may use it)', async () => {
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, now: () => 0 })
  ensureCodexHome({ dir, now: () => DAY })
  await writeFile(join(`${dir}${PREVIOUS_SUFFIX}`, 'in-use'), 'a call from day one')
  // The new home's marker is lost: it would rotate at once, but its .prev is only an hour old.
  await rm(join(dir, '.factotum-home'))
  await writeFile(join(dir, 'logs_2.sqlite'), 'today')

  assert.equal(ensureCodexHome({ dir, now: () => DAY + 3_600_000 }).ok, true)

  assert.equal(await readFile(join(`${dir}${PREVIOUS_SUFFIX}`, 'in-use'), 'utf8'), 'a call from day one')
  assert.equal(await readFile(join(dir, 'logs_2.sqlite'), 'utf8'), 'today')
})

test('the message about a real auth.json says what to do', async () => {
  const auth = await ownerAuth()
  const dir = join(await stateDir(), 'codex-home')
  ensureCodexHome({ dir, ownerAuth: auth, now: () => 0 })
  await rm(join(dir, 'auth.json'))
  await writeFile(join(dir, 'auth.json'), '{"refreshed":true}')
  const result = ensureCodexHome({ dir, ownerAuth: auth, now: () => 1 })
  assert.match(result.ok ? '' : result.reason, /copy it over that one by hand, then delete it/)
})
