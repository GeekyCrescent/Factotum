import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTasks } from './tasks.ts'
import { captureLog, fakeTimers, NOW, silentNotify, ZONE } from './test-support.ts'

/** Crit. 27: no phone block, however wrong, takes the board down. */
test('crit. 27: createTasks gives the board with every phone block, right or wrong, and FCM says so in GET /phone', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-phone-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'broken.json'), '{ nope', { mode: 0o600 })
  await writeFile(join(dir, 'other.json'), JSON.stringify({ project_id: 'demo' }), { mode: 0o600 })
  const blocks: readonly [string, unknown][] = [
    ['no block', undefined],
    ['empty block', {}],
    ['relative path', { fcm: { serviceAccountFile: 'secrets/fcm.json' } }],
    ['unknown key', { fcm: { serviceAccountFile: '/x.json' }, extra: true }],
    ['not an object', 'fcm'],
    ['missing file', { fcm: { serviceAccountFile: join(dir, 'missing.json') } }],
    ['broken JSON', { fcm: { serviceAccountFile: join(dir, 'broken.json') } }],
    ['not a key', { fcm: { serviceAccountFile: join(dir, 'other.json') } }],
  ]
  for (const [why, phone] of blocks) {
    const stateDir = await mkdtemp(join(dir, 'state-'))
    const config = phone === undefined ? { timeZone: ZONE } : { timeZone: ZONE, phone }
    const log = captureLog()
    const created = await createTasks({ driver: { name: 'claude' }, config, stateDir, log, now: () => NOW, timers: fakeTimers(), notify: silentNotify })
    assert.equal(created.ok, true, why)
    if (!created.ok || !('tasks' in created)) throw new Error(why)
    assert.equal(created.tasks.board().tasks.length, 0, why)
    assert.equal(created.tasks.phone.view(), null, why)
    await created.tasks.stop()
  }
})

test('crit. 27: with a good key FCM is on: a paired phone with a token reads fcm ok in GET /phone', async (t) => {
  const { generateKeyPairSync } = await import('node:crypto')
  const dir = await mkdtemp(join(tmpdir(), 'tasks-phone-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const file = join(dir, 'fcm.json')
  await writeFile(file, JSON.stringify({ project_id: 'demo', client_email: 'sender@demo.iam.gserviceaccount.com', private_key: key }), { mode: 0o600 })
  const created = await createTasks({ driver: { name: 'claude' }, config: { timeZone: ZONE, phone: { fcm: { serviceAccountFile: file } } }, stateDir: dir, log: captureLog(), now: () => NOW, timers: fakeTimers(), notify: silentNotify })
  if (!created.ok || !('tasks' in created)) throw new Error('expected a board')
  t.after(() => created.tasks.stop())
  const permissions = { notifications: true, exactAlarm: true, fullScreen: true }
  await created.tasks.phone.pair({ deviceId: '6f1c3e0a-1b2c-4d5e-8f90-123456789abc', name: 'Pixel 8', fcmToken: 'tok', permissions })
  assert.equal(created.tasks.phone.view()?.fcm, 'ok')
})
