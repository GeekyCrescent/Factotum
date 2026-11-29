import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureLog } from '../test-support.ts'
import { loadFcmAccount, parsePhoneConfig } from './phone-config.ts'

const KEY = '-----BEGIN PRIVATE KEY-----\nSECRETLINE\n-----END PRIVATE KEY-----\n'
const ACCOUNT = { type: 'service_account', project_id: 'demo', client_email: 'sender@demo.iam.gserviceaccount.com', private_key: KEY }

async function dir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), 'tasks-phone-config-'))
  t.after(() => rm(made, { recursive: true, force: true }))
  return made
}

// --- parsePhoneConfig (crit. 27) --------------------------------------------------------------

test('crit. 27: no block, or a block without fcm, is FCM off with no warning', () => {
  assert.deepEqual(parsePhoneConfig(undefined), {})
  assert.deepEqual(parsePhoneConfig({}), {})
})

test('crit. 27: an absolute serviceAccountFile is taken', () => {
  assert.deepEqual(parsePhoneConfig({ fcm: { serviceAccountFile: '/home/x/.factotum/secrets/fcm.json' } }), { fcmFile: '/home/x/.factotum/secrets/fcm.json' })
})

test('crit. 27: a relative path, an unknown key or a block that is not one is a warning with its path, never the value', () => {
  const relative = parsePhoneConfig({ fcm: { serviceAccountFile: 'secrets/SECRET.json' } })
  assert.equal(relative.fcmFile, undefined)
  assert.match(relative.warning ?? '', /tasks\.phone\.fcm\.serviceAccountFile/)
  assert.equal(relative.warning?.includes('SECRET'), false)
  const unknown = parsePhoneConfig({ fcm: { serviceAccountFile: '/a.json' }, SECRETKEY: 1 })
  assert.equal(unknown.fcmFile, undefined)
  assert.match(unknown.warning ?? '', /tasks\.phone/)
  assert.equal(parsePhoneConfig('nope').fcmFile, undefined)
  assert.match(parsePhoneConfig('nope').warning ?? '', /FCM is off/)
})

// --- loadFcmAccount (crit. 27) ----------------------------------------------------------------

test('crit. 27: a readable 0600 key is loaded, without a warning', async (t) => {
  const file = join(await dir(t), 'fcm.json')
  await writeFile(file, JSON.stringify(ACCOUNT), { mode: 0o600 })
  const log = captureLog()
  const account = await loadFcmAccount(file, log)
  assert.equal(account?.projectId, 'demo')
  assert.deepEqual(log.lines, [])
})

test('crit. 27: a key more open than 0600 warns once and is used all the same', async (t) => {
  const file = join(await dir(t), 'fcm.json')
  await writeFile(file, JSON.stringify(ACCOUNT))
  await chmod(file, 0o644)
  const log = captureLog()
  assert.equal((await loadFcmAccount(file, log))?.projectId, 'demo')
  assert.equal(log.lines.length, 1)
  assert.match(log.lines[0] ?? '', /0600/)
})

test('crit. 27: a missing file, a JSON that does not parse, or one that is no key turns FCM off with a line and no value', async (t) => {
  const d = await dir(t)
  const cases: readonly [string, string | undefined][] = [
    ['missing.json', undefined],
    ['broken.json', '{ SECRET'],
    ['other.json', JSON.stringify({ ...ACCOUNT, private_key: 'SECRET' })],
  ]
  for (const [name, content] of cases) {
    const file = join(d, name)
    if (content !== undefined) await writeFile(file, content, { mode: 0o600 })
    const log = captureLog()
    assert.equal(await loadFcmAccount(file, log), undefined, name)
    assert.equal(log.lines.length, 1, name)
    assert.match(log.lines[0] ?? '', /FCM is off/)
    for (const line of log.lines) {
      assert.equal(line.includes('SECRET'), false, name)
      assert.equal(line.includes(d), false, `${name}: not the whole path`)
    }
  }
})
