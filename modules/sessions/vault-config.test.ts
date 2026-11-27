import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { interpretVaultConfig, isDirectoryOnDisk } from './vault-config.ts'

const existing = (dirs: readonly string[]) => ({
  isDirectory: async (path: string) => dirs.includes(path),
  realpath: async (path: string) => path,
})

test('absent is off, with nothing to warn about (crit. 21)', async () => {
  assert.deepEqual(await interpretVaultConfig(undefined, existing([])), { kind: 'off' })
})

test('an absolute path to a directory on this host is on, without a trailing slash', async () => {
  assert.deepEqual(await interpretVaultConfig('/Users/ferro/Vault', existing(['/Users/ferro/Vault'])), { kind: 'on', root: '/Users/ferro/Vault', realRoot: '/Users/ferro/Vault' })
  assert.deepEqual(await interpretVaultConfig('/Users/ferro/Vault/', existing(['/Users/ferro/Vault'])), { kind: 'on', root: '/Users/ferro/Vault', realRoot: '/Users/ferro/Vault' })
})

test('every invalid shape is invalid, and the reason never repeats the value (crit. 21)', async () => {
  const secretish = 'SECRET-LOOKING-VALUE'
  const cases: readonly [unknown, RegExp][] = [
    [42, /must be a string/],
    [{ root: '/x' }, /must be a string/],
    ['', /must be a string/],
    [`relative/${secretish}`, /absolute/],
    [`~/${secretish}`, /absolute/],
    [`/Users/${secretish}/../etc`, /\.\./],
    [`/Users/${secretish}\0`, /NUL/],
    [`/Users/${secretish}`, /does not exist/],
  ]
  for (const [raw, reason] of cases) {
    const result = await interpretVaultConfig(raw, existing([]))
    assert.equal(result.kind, 'invalid', String(raw))
    if (result.kind !== 'invalid') continue
    assert.match(result.reason, reason)
    assert.match(result.reason, /^sessions\.vault/)
    assert.ok(!result.reason.includes(secretish), `the value leaked: ${result.reason}`)
  }
})

test('a check that throws is "does not exist", never a throw', async () => {
  const result = await interpretVaultConfig('/x', {
    isDirectory: async () => {
      throw new Error('EACCES')
    },
    realpath: async (path) => path,
  })
  assert.equal(result.kind, 'invalid')
})

test('isDirectoryOnDisk: a directory yes, a file no, a missing path no', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vault-config-'))
  try {
    await writeFile(join(dir, 'file.md'), 'x')
    assert.equal(await isDirectoryOnDisk(dir), true)
    assert.equal(await isDirectoryOnDisk(join(dir, 'file.md')), false)
    assert.equal(await isDirectoryOnDisk(join(dir, 'missing')), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the resolved root is kept next to the configured one; a realpath that fails falls back to the root', async () => {
  const linked = await interpretVaultConfig('/vault', { isDirectory: async () => true, realpath: async () => '/private/vault' })
  assert.deepEqual(linked, { kind: 'on', root: '/vault', realRoot: '/private/vault' })
  const failing = await interpretVaultConfig('/vault', {
    isDirectory: async () => true,
    realpath: async () => {
      throw new Error('ELOOP')
    },
  })
  assert.deepEqual(failing, { kind: 'on', root: '/vault', realRoot: '/vault' })
})
