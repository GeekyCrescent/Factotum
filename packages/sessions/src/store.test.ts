import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sessionPaths } from './paths.ts'
import { parseMeta, SessionStore, touchedOf, type SessionMeta } from './store.ts'
import type { EventInput } from './types.ts'

/**
 * A clock that ticks one second per reading. The store must take `at` from THIS and
 * never from `new Date()`, which is what lets the order be asserted without waiting
 * for it.
 */
function fakeClock(): () => Date {
  let ms = Date.parse('2026-09-15T00:00:00.000Z')
  return () => {
    const now = new Date(ms)
    ms += 1_000
    return now
  }
}

async function freshStore(): Promise<{ store: SessionStore; paths: ReturnType<typeof sessionPaths> }> {
  const stateDir = await mkdtemp(join(tmpdir(), 'factotum-store-'))
  const paths = sessionPaths(stateDir)
  const store = new SessionStore(paths, fakeClock())
  await store.ensureRoots()
  return { store, paths }
}

const ID = '019965aa-0000-7000-8000-000000000001'

async function started(store: SessionStore, id = ID) {
  return await store.create({ id, siteId: 'work', entryId: 'free', startedAt: '2026-09-15T00:00:00.000Z', sitePath: undefined, agent: undefined, driver: undefined, model: undefined, prompt: undefined })
}

const msg = (text: string): EventInput => ({ kind: 'message', role: 'assistant', text })

// ---------------------------------------------------------------------------
// seq — criterion 7: contiguous from 0, no gaps, no duplicates
// ---------------------------------------------------------------------------

test('seq starts at 0 and is contiguous', async () => {
  const { store } = await freshStore()
  await started(store)
  for (let i = 0; i < 5; i += 1) await store.append(ID, msg(`m${i}`))

  const page = await store.read(ID, 0)
  assert.deepEqual(page.events.map((e) => e.seq), [0, 1, 2, 3, 4])
})

test('CONCURRENT appends still produce contiguous seq with no duplicates', async () => {
  // The write queue is what makes this true: without it, two appends read the same
  // next seq and the log grows two events that claim to be the same one.
  const { store } = await freshStore()
  await started(store)

  await Promise.all(Array.from({ length: 25 }, (_, i) => store.append(ID, msg(`m${i}`))))

  const page = await store.read(ID, 0)
  const seqs = page.events.map((e) => e.seq)
  assert.deepEqual(seqs, Array.from({ length: 25 }, (_, i) => i))
  assert.equal(new Set(seqs).size, 25)
})

test('the `at` comes from the injected clock, never the wall clock', async () => {
  const { store } = await freshStore()
  await started(store)
  const first = await store.append(ID, msg('a'))
  const second = await store.append(ID, msg('b'))
  assert.equal(first.at, '2026-09-15T00:00:00.000Z')
  assert.equal(second.at, '2026-09-15T00:00:01.000Z')
})

test('an event is on disk BEFORE append resolves', async () => {
  // Disk first, memory after. The other way round, a crash between the two loses the
  // event for good and no client can recover it.
  const { store, paths } = await freshStore()
  await started(store)
  await store.append(ID, msg('durable'))
  const text = await readFile(paths.eventsFile(ID), 'utf8')
  assert.match(text, /durable/)
})

test('seq survives a restart, because it is derived from the log and not remembered', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  await store.append(ID, msg('a'))
  await store.append(ID, msg('b'))

  const reopened = new SessionStore(paths, fakeClock())
  const next = await reopened.append(ID, msg('c'))
  assert.equal(next.seq, 2)
})

// ---------------------------------------------------------------------------
// read — the cursor
// ---------------------------------------------------------------------------

test('reading from an intermediate cursor repeats nothing and skips nothing', async () => {
  const { store } = await freshStore()
  await started(store)
  for (let i = 0; i < 6; i += 1) await store.append(ID, msg(`m${i}`))

  const first = await store.read(ID, 0)
  assert.equal(first.nextSeq, 6)

  const middle = await store.read(ID, 3)
  assert.deepEqual(middle.events.map((e) => e.seq), [3, 4, 5])
  assert.equal(middle.nextSeq, 6)
})

test('reading from the end returns nothing and the same cursor, which is how polling idles', async () => {
  const { store } = await freshStore()
  await started(store)
  await store.append(ID, msg('only'))

  const page = await store.read(ID, 1)
  assert.deepEqual(page.events, [])
  assert.equal(page.nextSeq, 1)
})

test('a truncated last line is skipped and the lines before it still read', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  await store.append(ID, msg('kept'))
  await appendFile(paths.eventsFile(ID), '{"seq":1,"at":"x","kind":"mess')

  const page = await store.read(ID, 0)
  assert.deepEqual(page.events.map((e) => e.seq), [0])
})

test('the state on a page comes from the log, and falls back to the meta', async () => {
  const { store } = await freshStore()
  await started(store)
  assert.equal((await store.read(ID, 0)).state, 'running')

  await store.append(ID, { kind: 'state', state: 'finished', reason: undefined })
  assert.equal((await store.read(ID, 0)).state, 'finished')
})

// ---------------------------------------------------------------------------
// meta — written atomically, and never able to throw on the way in
// ---------------------------------------------------------------------------

test('create writes a running session with no end and no agent pid yet', async () => {
  const { store } = await freshStore()
  const meta = await started(store)
  assert.equal(meta.state, 'running')
  assert.equal(meta.turns, 1)
  assert.equal(meta.agentPid, undefined)
  assert.deepEqual(await store.readMeta(ID), meta)
})

test('patchMeta is a read-modify-write that holds the turn for the whole of it', async () => {
  const { store } = await freshStore()
  await started(store)

  await Promise.all([
    store.patchMeta(ID, (m) => ({ ...m, turns: m.turns + 1 })),
    store.patchMeta(ID, (m) => ({ ...m, turns: m.turns + 1 })),
    store.patchMeta(ID, (m) => ({ ...m, turns: m.turns + 1 })),
  ])

  // 1 + 3. A read-modify-write without the turn loses updates here.
  assert.equal((await store.readMeta(ID))?.turns, 4)
})

test('meta.json is written through a temp file, so a reader never sees half of it', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  const text = await readFile(paths.metaFile(ID), 'utf8')
  assert.doesNotThrow(() => JSON.parse(text))
  // And the temp name is not what ends up in place.
  assert.equal(paths.metaFile(ID).endsWith('.tmp'), false)
})

test('a TRUNCATED meta.json reads as undefined instead of throwing', async () => {
  // This is load-bearing. `reconcile()` runs inside `start()`, and one unparseable
  // meta that threw would disable the module and hold EVERY lock for every site.
  const { store, paths } = await freshStore()
  await started(store)
  await writeFile(paths.metaFile(ID), '{"id":"019965aa-0000-7000-8000-0000000')
  assert.equal(await store.readMeta(ID), undefined)
})

test('a meta.json that is valid JSON but not a session reads as undefined', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  await writeFile(paths.metaFile(ID), '{"hello":"world"}')
  assert.equal(await store.readMeta(ID), undefined)
})

test('patching a session that has no readable meta returns undefined rather than inventing one', async () => {
  const { store } = await freshStore()
  assert.equal(await store.patchMeta('019965aa-0000-7000-8000-00000000ffff', (m) => m), undefined)
})

// ---------------------------------------------------------------------------
// listIds — ordered by id, which is ordered by time because the ids are UUIDv7
// ---------------------------------------------------------------------------

test('sessions list newest first, by id, with no in-memory index', async () => {
  const { store } = await freshStore()
  await store.create({ id: '019965aa-0000-7000-8000-000000000001', siteId: 'a', entryId: 'free', startedAt: 'x', sitePath: undefined, agent: undefined, driver: undefined, model: undefined, prompt: undefined })
  await store.create({ id: '019965ab-0000-7000-8000-000000000002', siteId: 'a', entryId: 'free', startedAt: 'x', sitePath: undefined, agent: undefined, driver: undefined, model: undefined, prompt: undefined })
  await store.create({ id: '019965ac-0000-7000-8000-000000000003', siteId: 'a', entryId: 'free', startedAt: 'x', sitePath: undefined, agent: undefined, driver: undefined, model: undefined, prompt: undefined })

  assert.deepEqual(await store.listIds(), [
    '019965ac-0000-7000-8000-000000000003',
    '019965ab-0000-7000-8000-000000000002',
    '019965aa-0000-7000-8000-000000000001',
  ])
})

test('listing an empty store is empty, not an error', async () => {
  const { store } = await freshStore()
  assert.deepEqual(await store.listIds(), [])
})

test('a rejected write does not poison the queue for the next caller', async () => {
  const { store } = await freshStore()
  await started(store)
  await assert.rejects(() =>
    store.patchMeta(ID, () => {
      throw new Error('the patch itself blew up')
    }),
  )
  // The next caller still gets its turn.
  const after = await store.append(ID, msg('still working'))
  assert.equal(after.seq, 0)
})

test('the first prompt survives a patchMeta round trip, and a meta from before the field reads as undefined', async () => {
  const { store, paths } = await freshStore()
  await store.create({ id: ID, siteId: 'work', entryId: 'free', startedAt: 'x', sitePath: undefined, agent: undefined, driver: undefined, model: undefined, prompt: 'rename loadConfig' })

  await store.patchMeta(ID, (m) => ({ ...m, turns: m.turns + 1 }))
  assert.equal((await store.readMeta(ID))?.prompt, 'rename loadConfig', 'patchMeta must not erase it')

  // A meta.json written before the field existed.
  const raw = JSON.parse(await readFile(paths.metaFile(ID), 'utf8')) as Record<string, unknown>
  delete raw['prompt']
  await writeFile(paths.metaFile(ID), JSON.stringify(raw))
  assert.equal((await store.readMeta(ID))?.prompt, undefined)
})

// ---------------------------------------------------------------------------
// Title, archive and deleting (spec 2026-09-29, criteria 29, 33)
// ---------------------------------------------------------------------------

test('A TITLE AND AN ARCHIVE DATE SURVIVE every later patchMeta — the hand-listed reader keeps them (criterion 29)', async () => {
  const { store } = await freshStore()
  await started(store)
  await store.patchMeta(ID, (m) => ({ ...m, title: 'Fix the parser', archivedAt: '2026-09-29T00:00:00.000Z' }))
  // What finalize and reconcile do: a patch that knows nothing about either field.
  await store.patchMeta(ID, (m) => ({ ...m, state: 'failed', reason: 'crash' }))
  const meta = await store.readMeta(ID)
  assert.equal(meta?.title, 'Fix the parser')
  assert.equal(meta?.archivedAt, '2026-09-29T00:00:00.000Z')
})

// ---------------------------------------------------------------------------
// touchedAt — when the owner last wrote into it, and the order of the history
// ---------------------------------------------------------------------------

test('THE LAUNCH IS THE FIRST INTERACTION: create writes touchedAt as the start', async () => {
  const { store } = await freshStore()
  const meta = await started(store)
  assert.equal(meta.touchedAt, '2026-09-15T00:00:00.000Z')
  assert.equal(touchedOf(meta), '2026-09-15T00:00:00.000Z')
})

test('touchedAt SURVIVES every later patchMeta — the trap of CLAUDE.md §2, again (criterion 29)', async () => {
  const { store } = await freshStore()
  await started(store)
  const replied = '2026-09-20T09:00:00.000Z'
  await store.patchMeta(ID, (m) => ({ ...m, touchedAt: replied }))
  // What the titler, an archive and a reconcile do: patches that know nothing about the field.
  await store.patchMeta(ID, (m) => ({ ...m, autoTitle: 'Plan' }))
  await store.patchMeta(ID, (m) => ({ ...m, state: 'failed', reason: 'crash', endedAt: '2026-09-20T09:30:00.000Z' }))
  const meta = await store.readMeta(ID)
  assert.equal(meta?.touchedAt, replied)
  assert.equal(touchedOf(meta!), replied, 'the field wins over the end of the turn it started')
})

test('A META FROM BEFORE THE FIELD still has an order: the end of its last turn, else its start', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  await store.patchMeta(ID, (m) => ({ ...m, endedAt: '2026-09-16T00:00:00.000Z' }))

  const strip = async (...fields: readonly string[]) => {
    const raw = JSON.parse(await readFile(paths.metaFile(ID), 'utf8')) as Record<string, unknown>
    for (const field of fields) delete raw[field]
    await writeFile(paths.metaFile(ID), JSON.stringify(raw))
    return (await store.readMeta(ID))!
  }

  const old = await strip('touchedAt')
  assert.equal(old.touchedAt, undefined)
  assert.equal(touchedOf(old), '2026-09-16T00:00:00.000Z')
  assert.equal(touchedOf(await strip('touchedAt', 'endedAt')), '2026-09-15T00:00:00.000Z')
})

test('the observer hears every meta written and every session removed', async () => {
  const { store } = await freshStore()
  const written: string[] = []
  const removed: string[] = []
  store.observe({ written: (m) => written.push(`${m.id}:${m.state}`), removed: (id) => removed.push(id) })
  await started(store)
  await store.patchMeta(ID, (m) => ({ ...m, state: 'finished' }))
  await store.remove(ID, () => false)
  assert.deepEqual(written, [`${ID}:running`, `${ID}:finished`])
  assert.deepEqual(removed, [ID])
})

test('DELETING ONE: gone from disk; a live or running one is refused; an unknown one is unknown (criterion 33)', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  assert.equal(await store.remove(ID, () => false), 'running', 'meta says running')
  await store.patchMeta(ID, (m) => ({ ...m, state: 'finished' }))
  assert.equal(await store.remove(ID, (id) => id === ID), 'running', 'the engine says live')
  assert.equal(await store.remove(ID, () => false), 'removed')
  await assert.rejects(() => stat(paths.sessionDir(ID)), /ENOENT/)
  assert.equal(await store.remove(ID, () => false), 'unknown')
})

test('a directory with no meta — a launch that died first — is deleted too (criterion 33)', async () => {
  const { store, paths } = await freshStore()
  await mkdir(paths.sessionDir(ID), { recursive: true })
  await writeFile(paths.settingsFile(ID), '{}')
  assert.equal(await store.remove(ID, () => false), 'removed')
  assert.deepEqual(await readdir(paths.sessions), [])
})

test('NOTHING IS FOLLOWED OUT OF sessions/: a link inside is unlinked, and a link in the session’s place is unlinked, not walked (criterion 33)', async () => {
  const { store, paths } = await freshStore()
  const outside = await mkdtemp(join(tmpdir(), 'factotum-outside-'))
  await writeFile(join(outside, 'precious.txt'), 'keep me')

  await started(store)
  await store.patchMeta(ID, (m) => ({ ...m, state: 'finished' }))
  await symlink(outside, join(paths.sessionDir(ID), 'escape'))
  assert.equal(await store.remove(ID, () => false), 'removed')
  assert.equal(await readFile(join(outside, 'precious.txt'), 'utf8'), 'keep me')

  const OTHER = '019965aa-0000-7000-8000-000000000002'
  await symlink(outside, paths.sessionDir(OTHER))
  assert.equal(await store.remove(OTHER, () => false), 'removed')
  assert.equal(await readFile(join(outside, 'precious.txt'), 'utf8'), 'keep me')
})

test('A DELETED CONVERSATION IS NOT MADE AGAIN: ensureDir says no, append throws (criterion 33)', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  await store.patchMeta(ID, (m) => ({ ...m, state: 'finished' }))
  await store.remove(ID, () => false)
  assert.equal(await store.ensureDir(ID), undefined)
  await assert.rejects(() => store.append(ID, msg('late')), /deleted/)
  assert.equal(await store.patchMeta(ID, (m) => m), undefined)
  await assert.rejects(() => stat(paths.sessionDir(ID)), /ENOENT/)
})

test('A meta.json WHOSE id IS NOT ITS DIRECTORY is not that session, and an id that is not one is never deleted', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  await writeFile(paths.metaFile(ID), JSON.stringify({ id: '../../elsewhere', siteId: 'work' }))
  assert.equal(await store.readMeta(ID), undefined)
  assert.equal(await store.remove('../../elsewhere', () => false), 'unknown')
  assert.equal(await store.remove('not-an-id', () => false), 'unknown')
})

// ---------------------------------------------------------------------------
// The handoff (spec 2026-10-07-dos-hosts, D8): movedTo, parseMeta, and the three imports
// ---------------------------------------------------------------------------

test('movedTo and movedAt survive a patchMeta of another field: they are in the hand-written list', async () => {
  const { store } = await freshStore()
  await started(store)
  await store.patchMeta(ID, (meta) => ({ ...meta, movedTo: 'omarchy', movedAt: '2026-10-14T00:00:00.000Z' }))
  await store.patchMeta(ID, (meta) => ({ ...meta, title: 'renamed' }))
  const meta = await store.readMeta(ID)
  assert.equal(meta?.movedTo, 'omarchy')
  assert.equal(meta?.movedAt, '2026-10-14T00:00:00.000Z')
  assert.equal(meta?.title, 'renamed')
})

test('a new session is not moved', async () => {
  const { store } = await freshStore()
  const meta = await started(store)
  assert.equal(meta.movedTo, undefined)
  assert.equal(meta.movedAt, undefined)
})

test('parseMeta reads a meta with every field of SessionMeta back as it was, and a broken one as undefined', async () => {
  const { store } = await freshStore()
  await started(store)
  const full = await store.patchMeta(ID, (meta) => ({
    ...meta,
    state: 'finished',
    endedAt: '2026-10-14T01:00:00.000Z',
    reason: 'r',
    turns: 3,
    agentPid: 1234,
    sitePath: '/p',
    prompt: 'p',
    agent: 'a',
    model: 'fable',
    title: 't',
    autoTitle: 'at',
    archivedAt: '2026-10-14T02:00:00.000Z',
    touchedAt: '2026-10-14T03:00:00.000Z',
    movedTo: 'omarchy',
    movedAt: '2026-10-14T04:00:00.000Z',
    driver: 'codex',
    threadId: '01a27be1-7efe-7be1-9ae3-9a4b5d8a0aec',
    threadUsage: { input: 45987, cached: 32454, output: 75 },
  }))
  assert.deepEqual(parseMeta(ID, JSON.parse(JSON.stringify(full))), full)
  assert.equal(parseMeta(ID, { id: 'another-id', siteId: 'x' }), undefined)
  assert.equal(parseMeta(ID, 'not an object'), undefined)
  assert.equal(parseMeta(ID, null), undefined)
})

test('parseMeta: driver, threadId and threadUsage are checked, since a resume puts the thread in argv (spec 2026-12-15, D4)', () => {
  const base = { id: ID, siteId: 'work' }
  // A meta from before them is Claude's, with nothing to resume.
  const old = parseMeta(ID, base)
  assert.deepEqual([old?.driver, old?.threadId, old?.threadUsage], [undefined, undefined, undefined])
  assert.equal(parseMeta(ID, { ...base, driver: 'gemini' })?.driver, undefined)
  for (const threadId of ['--json', '01a27be1-7efe-7be1-9ae3-9a4b5d8a0aec; rm', 'ABCDEF01-7efe-7be1-9ae3-9a4b5d8a0aec', 42]) {
    assert.equal(parseMeta(ID, { ...base, threadId })?.threadId, undefined, String(threadId))
  }
  assert.equal(parseMeta(ID, { ...base, threadUsage: { input: -1, cached: 0, output: 0 } })?.threadUsage, undefined)
  assert.equal(parseMeta(ID, { ...base, threadUsage: { input: 1, cached: 0 } })?.threadUsage, undefined)
})

test('parseMeta drops a model the CLI could misread, so a meta from the other host never puts a flag in argv', () => {
  const base = { id: ID, siteId: 'work' }
  assert.equal(parseMeta(ID, { ...base, model: 'opus[1m]' })?.model, 'opus[1m]')
  for (const model of ['--dangerous', '-x', 'a b', '', 'Opus', 42]) {
    assert.equal(parseMeta(ID, { ...base, model })?.model, undefined, JSON.stringify(model))
  }
})

/** An imported session's directory, as `staging/<id>/session/` holds it: its meta and its log. */
async function stagedSession(id: string, siteId: string, events: readonly EventInput[]): Promise<{ dir: string; meta: SessionMeta }> {
  const { store } = await freshStore()
  const meta = await started(store, id)
  for (const event of events) await store.append(id, event)
  const patched = (await store.patchMeta(id, (m) => ({ ...m, siteId, state: 'finished', sitePath: '/on/the/source' }))) ?? meta
  return { dir: store.sessionDir(id), meta: patched }
}

function recording(store: SessionStore) {
  const written: SessionMeta[] = []
  const removed: string[] = []
  store.observe({ written: (meta) => written.push(meta), removed: (id) => removed.push(id) })
  return { written, removed }
}

test('importSession installs the directory with the meta IT IS GIVEN, not the one that came in it, and the index hears it (criterion 25)', async () => {
  const { store, paths } = await freshStore()
  const seen = recording(store)
  const staged = await stagedSession(ID, 'personal', [msg('one'), msg('two')])
  const here = { ...staged.meta, siteId: 'obsidian', sitePath: '/home/ferro/Ferro/Obsidian', movedTo: undefined, movedAt: undefined }
  await store.importSession(ID, staged.dir, join(paths.root, 'replaced'), async () => undefined, here)

  assert.deepEqual(await store.readMeta(ID), here)
  assert.deepEqual(JSON.parse(await readFile(paths.metaFile(ID), 'utf8')).siteId, 'obsidian')
  assert.deepEqual(seen.written.at(-1), here)
  // The log came along, and the next event follows it.
  const appended = await store.append(ID, msg('three'))
  assert.equal(appended.seq, 2)
})

test('importSession over an existing session: before(replace) runs before the old one moves to replacedDir, before(install) before the rename', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  await store.append(ID, msg('old'))
  const staged = await stagedSession(ID, 'work', [msg('a'), msg('b'), msg('c')])
  const replacedDir = join(paths.root, 'handoff', 'h', 'work', 'replaced')
  const steps: string[] = []
  await store.importSession(ID, staged.dir, replacedDir, async (step) => {
    // The intention is written BEFORE the move: at each call, the move has not happened yet.
    const oldStillThere = (await readdir(paths.sessions)).includes(ID)
    const replacedThere = await readdir(replacedDir).then((names) => names.includes(ID), () => false)
    steps.push(`${step}:${oldStillThere}:${replacedThere}`)
  }, staged.meta)
  assert.deepEqual(steps, ['replace:true:false', 'install:false:true'])
  assert.match(await readFile(join(replacedDir, ID, 'events.jsonl'), 'utf8'), /"old"/)
  assert.equal((await store.read(ID, 0)).events.length, 3)
  assert.equal((await store.append(ID, msg('d'))).seq, 3, 'the seq cache was reset')
})

test('importSession: when before() throws, nothing is moved', async () => {
  const { store, paths } = await freshStore()
  await started(store)
  const staged = await stagedSession(ID, 'work', [msg('a')])
  const replacedDir = join(paths.root, 'replaced')
  await assert.rejects(store.importSession(ID, staged.dir, replacedDir, async () => { throw new Error('journal') }, staged.meta))
  assert.equal((await readdir(paths.sessions)).includes(ID), true)
  assert.equal(await readdir(replacedDir).catch(() => 'absent'), 'absent')
  assert.equal((await readdir(staged.dir)).includes('meta.json'), true, 'the staged session is where it was')

  const fresh = await freshStore()
  const staged2 = await stagedSession(ID, 'work', [msg('a')])
  let calls = 0
  await assert.rejects(fresh.store.importSession(ID, staged2.dir, join(fresh.paths.root, 'replaced'), async () => { calls += 1; throw new Error('journal') }, staged2.meta))
  assert.equal(calls, 1)
  assert.equal(await readdir(fresh.paths.sessions).then((n) => n.includes(ID)), false)
})

test('discardImported removes the session WITHOUT a tombstone and tells the index; restoreSession brings the old one back, writable', async () => {
  const { store, paths } = await freshStore()
  const old = await started(store)
  await store.append(ID, msg('old'))
  const seen = recording(store)
  const staged = await stagedSession(ID, 'work', [msg('a'), msg('b')])
  const replacedDir = join(paths.root, 'replaced')
  await store.importSession(ID, staged.dir, replacedDir, async () => undefined, staged.meta)

  await store.discardImported(ID)
  assert.deepEqual(seen.removed, [ID])
  assert.equal(await store.readMeta(ID), undefined)

  await store.restoreSession(ID, join(replacedDir, ID))
  assert.deepEqual(await store.readMeta(ID), old)
  assert.deepEqual(seen.written.at(-1), old)
  // No tombstone: the restored conversation takes events again, after its own last one.
  assert.equal((await store.append(ID, msg('after'))).seq, 1)
})

test('discardImported of a session that never got installed does not fail', async () => {
  const { store } = await freshStore()
  await store.discardImported(ID)
})
