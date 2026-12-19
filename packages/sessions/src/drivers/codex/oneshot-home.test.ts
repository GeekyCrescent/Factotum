import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { createOneShotHome } from './oneshot-home.ts'

async function ownerHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'fx-owner-codex-'))
  await writeFile(join(dir, 'auth.json'), '{"synthetic":true}', { mode: 0o600 })
  await writeFile(join(dir, 'AGENTS.md'), 'the owner rules, which a one-shot call must not load')
  return dir
}

test('a home of its own: only the login, linked to the owner’s; never the owner’s AGENTS.md (block I1)', async () => {
  // Arrange
  const owner = await ownerHome()
  const parent = await mkdtemp(join(tmpdir(), 'fx-oneshot-parent-'))
  const home = createOneShotHome({ parent, ownerCodexHome: () => owner })

  // Act
  const result = home()

  // Assert
  assert.equal(result.ok, true, JSON.stringify(result))
  if (!result.ok) return
  assert.notEqual(result.path, owner)
  assert.equal(await readlink(join(result.path, 'auth.json')), join(owner, 'auth.json'))
  await assert.rejects(stat(join(result.path, 'AGENTS.md')))
  assert.equal((await stat(result.path)).mode & 0o777, 0o700)
})

test('the same folder on every call; made again when something removed it', async () => {
  const owner = await ownerHome()
  const parent = await mkdtemp(join(tmpdir(), 'fx-oneshot-parent-'))
  const home = createOneShotHome({ parent, ownerCodexHome: () => owner })
  const first = home()
  assert.equal(first.ok && home().ok && (home() as { path: string }).path === first.path, true)

  await rm(first.ok ? first.path : '', { recursive: true, force: true })
  const again = home()

  assert.equal(again.ok, true)
  assert.equal(again.ok ? await readlink(join(again.path, 'auth.json')) : '', join(owner, 'auth.json'))
})

test('the link follows the owner’s CODEX_HOME when it changes, and a removed link is put back', async () => {
  const ownerA = await ownerHome()
  const ownerB = await ownerHome()
  let owner = ownerA
  const parent = await mkdtemp(join(tmpdir(), 'fx-oneshot-parent-'))
  const home = createOneShotHome({ parent, ownerCodexHome: () => owner })
  const first = home()
  assert.equal(first.ok, true)
  if (!first.ok) return

  owner = ownerB
  assert.equal(await readlink(join((home() as { path: string }).path, 'auth.json')), join(ownerB, 'auth.json'))

  await rm(join(first.path, 'auth.json'))
  assert.equal(await readlink(join((home() as { path: string }).path, 'auth.json')), join(ownerB, 'auth.json'))
})

test('a folder that cannot be made is a reason, not a throw — and never the owner’s home instead', async () => {
  const owner = await ownerHome()
  const home = createOneShotHome({ parent: '/dev/null/not-a-folder', ownerCodexHome: () => owner })
  const result = home()
  assert.equal(result.ok, false)
  assert.match(result.ok ? '' : result.reason, /one-shot/)
})

test('a REAL auth.json in the home is never deleted: it may hold the only refreshed token (security review)', async () => {
  const owner = await ownerHome()
  const parent = await mkdtemp(join(tmpdir(), 'fx-oneshot-parent-'))
  const home = createOneShotHome({ parent, ownerCodexHome: () => owner })
  const first = home()
  assert.equal(first.ok, true)
  if (!first.ok) return
  await rm(join(first.path, 'auth.json'))
  await writeFile(join(first.path, 'auth.json'), '{"refreshed":true}')

  const again = home()

  assert.equal(again.ok, false)
  assert.match(again.ok ? '' : again.reason, /is a file, not the link/)
  assert.equal(await readFile(join(first.path, 'auth.json'), 'utf8'), '{"refreshed":true}')
  // And it keeps failing with THAT folder: no new one quietly leaves the token behind.
  const third = home()
  assert.match(third.ok ? '' : third.reason, new RegExp(first.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('a relative owner home is made absolute: the link points at a real file', async () => {
  const owner = await ownerHome()
  const parent = await mkdtemp(join(tmpdir(), 'fx-oneshot-parent-'))
  const relativeOwner = relative(process.cwd(), owner)
  const result = createOneShotHome({ parent, ownerCodexHome: () => relativeOwner })()
  assert.equal(result.ok ? await readlink(join(result.path, 'auth.json')) : '', join(owner, 'auth.json'))
})

test('a folder that is no longer private is not reused: a new one is made', async () => {
  const owner = await ownerHome()
  const parent = await mkdtemp(join(tmpdir(), 'fx-oneshot-parent-'))
  const home = createOneShotHome({ parent, ownerCodexHome: () => owner })
  const first = home()
  if (!first.ok) return assert.fail(first.reason)
  await chmod(first.path, 0o755)
  const again = home()
  assert.equal(again.ok && again.path !== first.path, true)
})
