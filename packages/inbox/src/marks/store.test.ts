import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { capturedLog } from '../test-support.ts'
import { MARKS_FILE, openMarksStore } from './store.ts'

const NOW = new Date('2026-11-24T09:00:00.000Z')

async function dir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'factotum-inbox-marks-'))
}

test('a mark is written before it is answered, 0600, and read back by a new store', async () => {
  const where = await dir()
  const store = await openMarksStore(where, capturedLog().log, () => NOW)
  const result = await store.mark({ keys: ['<1@x>', 'personal:7'], state: 'done' })
  assert.equal(result.ok, true)
  assert.equal((await stat(join(where, MARKS_FILE))).mode & 0o777, 0o600)
  const again = await openMarksStore(where, capturedLog().log, () => NOW)
  assert.deepEqual(again.view().marks, [
    { key: '<1@x>', state: 'done', at: NOW.toISOString() },
    { key: 'personal:7', state: 'done', at: NOW.toISOString() },
  ])
})

test('later carries its until, tasks its card id; a new mark replaces the old one', async () => {
  const store = await openMarksStore(await dir(), capturedLog().log, () => NOW)
  await store.mark({ keys: ['<1@x>'], state: 'later', until: '2026-11-25T09:00:00+11:00' })
  assert.deepEqual(store.view().marks, [{ key: '<1@x>', state: 'later', at: NOW.toISOString(), until: '2026-11-25T09:00:00+11:00' }])
  await store.mark({ keys: ['<1@x>'], state: 'tasks', taskId: 't-1' })
  assert.deepEqual(store.view().marks, [{ key: '<1@x>', state: 'tasks', at: NOW.toISOString(), taskId: 't-1' }])
  await store.mark({ keys: ['<1@x>'], state: 'tasks' })
  assert.deepEqual(store.view().marks, [{ key: '<1@x>', state: 'tasks', at: NOW.toISOString() }])
})

test('unmark is the undo: the keys named go, the rest stay', async () => {
  const store = await openMarksStore(await dir(), capturedLog().log, () => NOW)
  await store.mark({ keys: ['a', 'b', 'c'], state: 'spam' })
  const result = await store.unmark({ keys: ['a', 'c', 'never-marked'] })
  assert.ok(result.ok)
  assert.deepEqual(result.marks.marks.map((mark) => mark.key), ['b'])
})

test('a draft is kept, replaced, and forgotten by an empty text', async () => {
  const store = await openMarksStore(await dir(), capturedLog().log, () => NOW)
  await store.saveDraft({ key: '<1@x>', text: 'Hola' })
  await store.saveDraft({ key: '<1@x>', text: 'Hola, gracias' })
  assert.deepEqual(store.view().drafts, [{ key: '<1@x>', text: 'Hola, gracias', at: NOW.toISOString() }])
  await store.saveDraft({ key: '<1@x>', text: '' })
  assert.deepEqual(store.view().drafts, [])
})

test('refused, never clipped: an unknown key, a bad state, a missing until, an empty list, a long draft', async () => {
  const store = await openMarksStore(await dir(), capturedLog().log, () => NOW)
  const refusals = [
    await store.mark({ keys: ['a'], state: 'done', extra: 1 }),
    await store.mark({ keys: ['a'], state: 'archived' }),
    await store.mark({ keys: ['a'], state: 'later' }),
    await store.mark({ keys: ['a'], state: 'later', until: 'tomorrow' }),
    await store.mark({ keys: [], state: 'done' }),
    await store.mark({ keys: Array.from({ length: 401 }, (_, i) => `k${i}`), state: 'done' }),
    await store.mark(['a']),
    await store.unmark(null),
    await store.saveDraft({ key: 'a', text: 'x'.repeat(8001) }),
  ]
  for (const result of refusals) assert.equal(result.ok ? 'ok' : result.code, 'invalid')
  assert.deepEqual(store.view(), { marks: [], drafts: [] })
  const draft = refusals.at(-1)
  assert.ok(draft !== undefined && !draft.ok)
  assert.doesNotMatch(draft.reason, /xxxx/)
})

test('changes run one after the other on the state of that moment', async () => {
  const store = await openMarksStore(await dir(), capturedLog().log, () => NOW)
  await Promise.all([store.mark({ keys: ['a'], state: 'done' }), store.mark({ keys: ['b'], state: 'done' }), store.saveDraft({ key: 'a', text: 'x' })])
  assert.deepEqual(store.view().marks.map((mark) => mark.key).sort(), ['a', 'b'])
  assert.equal(store.view().drafts.length, 1)
})

test('a file that does not pass the schema is kept aside, and the store starts empty', async () => {
  const where = await dir()
  await writeFile(join(where, MARKS_FILE), '{"version":2}')
  const captured = capturedLog()
  const store = await openMarksStore(where, captured.log, () => NOW)
  assert.deepEqual(store.view(), { marks: [], drafts: [] })
  const names = await readdir(where)
  assert.ok(names.some((name) => name.startsWith(`${MARKS_FILE}.bad-`)))
  assert.ok(captured.lines.some((line) => line.includes('did not pass its schema')))
  const notJson = await dir()
  await writeFile(join(notJson, MARKS_FILE), 'not json')
  assert.deepEqual((await openMarksStore(notJson, capturedLog().log, () => NOW)).view(), { marks: [], drafts: [] })
})

test('a write that fails is answered io and changes nothing', async () => {
  const where = await dir()
  const store = await openMarksStore(where, capturedLog().log, () => NOW)
  await chmod(where, 0o500)
  try {
    const result = await store.mark({ keys: ['a'], state: 'done' })
    assert.equal(result.ok ? 'ok' : result.code, 'io')
    assert.deepEqual(store.view().marks, [])
  } finally {
    await chmod(where, 0o700)
  }
})

test('prune drops marks and drafts older than keepDays calendar days, and keeps the rest', async () => {
  const where = await dir()
  let now = new Date(2026, 9, 1, 9, 0)
  const store = await openMarksStore(where, capturedLog().log, () => now)
  await store.mark({ keys: ['old'], state: 'done' })
  await store.saveDraft({ key: 'old', text: 'x' })
  now = new Date(2026, 10, 20, 9, 0)
  await store.mark({ keys: ['new'], state: 'done' })
  assert.equal(await store.prune(30, new Date(2026, 10, 24, 9, 0)), 2)
  assert.deepEqual(store.view().marks.map((mark) => mark.key), ['new'])
  assert.equal(await store.prune(30, new Date(2026, 10, 24, 9, 0)), 0)
  const saved = JSON.parse(await readFile(join(where, MARKS_FILE), 'utf8')) as { marks: unknown[]; drafts: unknown[] }
  assert.deepEqual([saved.marks.length, saved.drafts.length], [1, 0])
})

test('a file that cannot be read is never overwritten: every write is refused until it is fixed', async () => {
  const where = await dir()
  await writeFile(join(where, MARKS_FILE), '{"version":1,"marks":[],"drafts":[]}')
  await chmod(join(where, MARKS_FILE), 0o000)
  try {
    const captured = capturedLog()
    const store = await openMarksStore(where, captured.log, () => NOW)
    const result = await store.mark({ keys: ['a'], state: 'done' })
    assert.equal(result.ok ? 'ok' : result.code, 'io')
    assert.ok(captured.lines.some((line) => line.includes('actions are off')))
  } finally {
    await chmod(join(where, MARKS_FILE), 0o600)
  }
  assert.equal(await readFile(join(where, MARKS_FILE), 'utf8'), '{"version":1,"marks":[],"drafts":[]}')
})

test('a bad file that cannot be kept aside is not overwritten either', async () => {
  const where = await dir()
  await writeFile(join(where, MARKS_FILE), 'broken')
  await chmod(where, 0o500)
  try {
    const store = await openMarksStore(where, capturedLog().log, () => NOW)
    assert.equal((await store.saveDraft({ key: 'a', text: 'x' })).ok, false)
  } finally {
    await chmod(where, 0o700)
  }
  assert.equal(await readFile(join(where, MARKS_FILE), 'utf8'), 'broken')
})

test('prune counts a «later» from when it comes due, and keeps a mark written while it waited', async () => {
  let now = new Date(2026, 9, 1, 9, 0)
  const store = await openMarksStore(await dir(), capturedLog().log, () => now)
  await store.mark({ keys: ['far'], state: 'later', until: new Date(2026, 11, 1, 9, 0).toISOString() })
  await store.mark({ keys: ['old'], state: 'done' })
  now = new Date(2026, 10, 24, 9, 0)
  const [removed] = await Promise.all([store.prune(30, now), store.mark({ keys: ['fresh'], state: 'done' })])
  assert.equal(removed, 1)
  assert.deepEqual(store.view().marks.map((mark) => mark.key).sort(), ['far', 'fresh'])
})
