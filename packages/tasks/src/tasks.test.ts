import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOARD_FILE } from './board/store.ts'
import { createTasks } from './tasks.ts'
import { createTasksLink } from './link.ts'
import { fileURLToPath } from 'node:url'
import { board, captureLog, eventually, fakeTimers, manualTimers, NOW, realTimers, silentNotify, task, ZONE } from './test-support.ts'

const FAKE = fileURLToPath(new URL('../test/fixtures/fake-claude.mjs', import.meta.url))
import type { Result, Tasks, TasksDeps } from './types.ts'

interface Harness {
  readonly tasks: Tasks
  readonly dir: string
  readonly clock: { now: Date }
  readonly log: ReturnType<typeof captureLog>
}

async function harness(
  t: { after: (fn: () => Promise<void>) => void },
  config: unknown = { timeZone: ZONE },
  seed?: string,
  over: Partial<TasksDeps> = {},
): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-facade-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  if (seed !== undefined) await writeFile(join(dir, BOARD_FILE), seed, { mode: 0o600 })
  const clock = { now: NOW }
  const log = captureLog()
  const deps: TasksDeps = { driver: { name: 'claude' }, config, stateDir: dir, log, now: () => clock.now, timers: fakeTimers(), notify: silentNotify, ...over }
  const created = await createTasks(deps)
  if (!created.ok) throw new Error(`expected tasks, got: ${created.reason}`)
  if (!('tasks' in created)) throw new Error('expected a board, got a relay')
  t.after(() => created.tasks.stop())
  return { tasks: created.tasks, dir, clock, log }
}

function ok<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

function errorOf<T>(result: Result<T>): { code: string; field?: string } {
  if (result.ok) throw new Error('expected an error')
  return result.error.code === 'invalid' ? { code: 'invalid', field: result.error.field } : { code: result.error.code }
}

test('a fresh board opens the current cycle and is empty', async (t) => {
  const { tasks } = await harness(t)
  const view = tasks.board()
  assert.equal(view.openCycle, '2026-W42')
  assert.equal(view.tasks.length, 0)
  assert.equal(view.needsClose, false)
})

test('create, then the card is on the board, by id, and on disk with a uuidv7 id', async (t) => {
  const { tasks, dir } = await harness(t)
  const card = ok(await tasks.create({ title: 'Essay', status: 'todo' }))
  assert.match(card.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7/)
  assert.equal(tasks.get(card.id)?.title, 'Essay')
  assert.deepEqual(
    tasks.board().tasks.map((x) => x.id),
    [card.id],
  )
  assert.ok((await readFile(join(dir, BOARD_FILE), 'utf8')).includes(card.id))
})

test('a body over a limit is invalid with its field, and nothing is written (criterion 10)', async (t) => {
  const { tasks } = await harness(t)
  assert.deepEqual(errorOf(await tasks.create({ title: 'x'.repeat(201), status: 'todo' })), { code: 'invalid', field: 'title' })
  assert.deepEqual(errorOf(await tasks.patch('any', { labels: Array(11).fill('l') })), { code: 'invalid', field: 'labels' })
  assert.deepEqual(errorOf(await tasks.move('any', { status: 'nowhere' })), { code: 'invalid', field: 'status' })
  assert.deepEqual(errorOf(await tasks.accept('any', { to: 'done' })), { code: 'invalid', field: 'to' })
  assert.deepEqual(errorOf(await tasks.linkSession('any', { host: null, sessionId: 'x' })), { code: 'invalid', field: 'sessionId' })
  assert.deepEqual(errorOf(await tasks.closeCycles({ from: 'W42' })), { code: 'invalid', field: 'from' })
  assert.equal(tasks.board().tasks.length, 0)
})

test('patch, move and remove go through, and a missing card is not-found', async (t) => {
  const { tasks } = await harness(t)
  const card = ok(await tasks.create({ title: 'a', status: 'backlog' }))
  assert.equal(ok(await tasks.patch(card.id, { area: 'BWR' })).area, 'BWR')
  const moved = ok(await tasks.move(card.id, { status: 'done' }))
  assert.equal(moved.status, 'done')
  assert.equal(moved.completedAt, NOW.toISOString())
  assert.deepEqual(ok(await tasks.remove(card.id)), { id: card.id })
  assert.equal(tasks.get(card.id), undefined)
  assert.deepEqual(errorOf(await tasks.patch(card.id, {})), { code: 'not-found' })
  assert.deepEqual(errorOf(await tasks.remove(card.id)), { code: 'not-found' })
})

test('accept from triage, and link a session that moves the card to in progress', async (t) => {
  const seed = JSON.stringify(board([task({ id: 'tri', status: 'triage' })], { openCycle: '2026-W42' }))
  const { tasks } = await harness(t, { timeZone: ZONE }, seed)
  assert.equal(tasks.board().triage, 1)
  assert.deepEqual(tasks.triage().map((x) => x.id), ['tri'])
  assert.equal(ok(await tasks.accept('tri', { to: 'todo' })).status, 'todo')
  const linked = ok(await tasks.linkSession('tri', { host: null, sessionId: '01920000-0000-7000-8000-000000000000' }))
  assert.equal(linked.status, 'in_progress')
  assert.equal(linked.sessions.length, 1)
})

test('a week later the board asks to close; closing archives and the history lists it (criteria 15–18)', async (t) => {
  const { tasks, clock } = await harness(t)
  const doing = ok(await tasks.create({ title: 'doing', status: 'todo' }))
  const finished = ok(await tasks.create({ title: 'finished', status: 'todo' }))
  ok(await tasks.move(finished.id, { status: 'done' }))

  clock.now = new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000)
  const view = tasks.board()
  assert.equal(view.needsClose, true)
  assert.equal(view.openCycle, '2026-W42')
  assert.equal(view.currentCycle, '2026-W43')

  const closed = ok(await tasks.closeCycles({ from: '2026-W42' }))
  assert.deepEqual(
    closed.map((c) => c.id),
    ['2026-W42'],
  )
  assert.equal(tasks.board().needsClose, false)
  assert.equal(tasks.get(doing.id)?.cycle, '2026-W43')
  // A card of a closed cycle is still found by id (GET /tasks/:id), and in its cycle.
  assert.equal(tasks.get(finished.id)?.status, 'done')
  assert.equal(tasks.cycle('2026-W42')?.done[0]?.id, finished.id)
  assert.equal(tasks.cycle('2026-W30'), undefined)
  assert.deepEqual(
    tasks.cycles().map((c) => [c.id, c.done, c.carried]),
    [['2026-W42', 1, 1]],
  )
  assert.deepEqual(errorOf(await tasks.closeCycles({ from: '2026-W42' })), { code: 'conflict' })
})

test('crit. 5.3 and 5.7: a close with cancel archives the card as canceled, and activity counts the done of the board and of the closed cycle', async (t) => {
  const { tasks, clock } = await harness(t)
  const dropped = ok(await tasks.create({ title: 'dropped', status: 'todo' }))
  ok(await tasks.move(ok(await tasks.create({ title: 'finished', status: 'todo' })).id, { status: 'done' }))
  assert.equal(tasks.activity().streak, 1)

  clock.now = new Date(NOW.getTime() + 24 * 60 * 60 * 1000 * 6)
  ok(await tasks.closeCycles({ from: '2026-W42', moves: { [dropped.id]: 'cancel' } }))
  ok(await tasks.move(ok(await tasks.create({ title: 'next week', status: 'todo' })).id, { status: 'done' }))
  assert.deepEqual(tasks.cycle('2026-W42')?.canceled.map((c) => [c.id, c.status, c.completedAt]), [[dropped.id, 'canceled', null]])
  assert.deepEqual(tasks.cycles().map((c) => [c.canceled, c.carried]), [[1, 0]])
  const result = tasks.activity()
  assert.equal(result.days.length, 28)
  assert.deepEqual(result.days.slice(-7).map((d) => d.done), [1, 0, 0, 0, 0, 0, 1])
  assert.equal(result.streak, 1)
})

test('a capture through the facade: triage now, parsed by claude (the fake CLI) afterwards, in <stateDir>/run', async (t) => {
  const { tasks, dir } = await harness(t, { timeZone: ZONE }, undefined, { timers: realTimers, claudeBin: FAKE })
  const created = ok(await tasks.capture({ text: 'comprar pan mañana', projects: [{ host: null, siteId: 'factotum', name: 'Factotum' }] }))
  assert.equal(created.status, 'triage')
  await eventually(() => tasks.get(created.id)?.source.kind === 'capture' && (tasks.get(created.id)?.source as { parse: string }).parse === 'ok', 'parsed')
  assert.equal(tasks.get(created.id)?.title, 'parsed')
  assert.equal(tasks.board().triage, 1)
  assert.deepEqual(tasks.triage().map((x) => x.id), [created.id])
  assert.match(await readFile(join(dir, 'run', 'fake-claude.prompt.1'), 'utf8'), /<capture>comprar pan mañana<\/capture>/)
})

test('a capture that is not one is a 400 with its field, and nothing is written', async (t) => {
  const { tasks } = await harness(t)
  assert.deepEqual(errorOf(await tasks.capture({ text: '   ' })), { code: 'invalid', field: 'text' })
  assert.deepEqual(errorOf(await tasks.capture({ text: 'x'.repeat(1001) })), { code: 'invalid', field: 'text' })
  const many = Array.from({ length: 101 }, (_, i) => ({ host: null, siteId: `p${i}`, name: 'P' }))
  assert.deepEqual(errorOf(await tasks.capture({ text: 'x', projects: many })), { code: 'invalid', field: 'projects' })
  assert.equal(tasks.board().triage, 0)
})

test("«What's next?» through the facade: started at once, a conflict while it runs, and the answer on the board", async (t) => {
  const seed = JSON.stringify(board([task({ id: 'a', status: 'todo', cycle: '2026-W42', title: 'Alpha' })]))
  const { tasks, dir } = await harness(t, { timeZone: ZONE }, seed, { timers: realTimers, claudeBin: FAKE })
  await mkdir(join(dir, 'run'), { recursive: true })
  await writeFile(join(dir, 'run', 'fake-claude.answer'), JSON.stringify({ items: [{ id: 't0', why: 'It is due.' }, { id: 't7', why: 'Invented.' }], note: 'Go.' }))
  assert.deepEqual(ok(tasks.runNext()), { started: true })
  assert.deepEqual(errorOf(tasks.runNext()), { code: 'conflict' })
  await eventually(() => !tasks.nextStatus().running, 'the run ended')
  assert.deepEqual(tasks.nextStatus().last?.items, [{ id: 'a', why: 'It is due.' }])
  assert.equal(tasks.nextStatus().error, null)
})

test('the agent lists create_task and puts its card in triage through the facade (criterion 26)', async (t) => {
  const { tasks } = await harness(t)
  assert.deepEqual(tasks.agent.tools().map((tool) => tool.name), ['create_task'])
  const result = await tasks.agent.call({ sessionId: '01920000-0000-7000-8000-00000000000a', siteId: 'web', toolUseId: undefined, name: 'create_task', raw: { title: 'From an agent' } })
  assert.equal(result.isError, undefined)
  assert.equal(tasks.triage()[0]?.source.kind, 'agent')
})

test('stop waits for the writes in flight', async (t) => {
  const { tasks, dir } = await harness(t)
  const pending = tasks.create({ title: 'late', status: 'backlog' })
  await tasks.stop()
  const card = ok(await pending)
  assert.ok((await readFile(join(dir, BOARD_FILE), 'utf8')).includes(card.id))
})

test('the log of a create carries no title (criterion 41)', async (t) => {
  const { tasks, log } = await harness(t)
  ok(await tasks.create({ title: 'SECRET-TITLE', status: 'backlog', notes: 'SECRET-NOTES' }))
  assert.ok(!log.lines.some((line) => line.includes('SECRET')))
})

test('snooze: shaped, run on the board, on disk; and the log carries no title, notes nor date (crit. 4.5 and 6.5)', async (t) => {
  const { tasks, dir, log } = await harness(t)
  const card = ok(await tasks.create({ title: 'SECRET-TITLE', status: 'todo', notes: 'SECRET-NOTES' }))
  assert.equal(ok(await tasks.snooze(card.id, { until: '2026-11-03' })).snoozedUntil, '2026-11-03')
  assert.ok((await readFile(join(dir, BOARD_FILE), 'utf8')).includes('"snoozedUntil":"2026-11-03"'))
  assert.deepEqual(errorOf(await tasks.snooze(card.id, { until: '2026-10-14' })), { code: 'invalid', field: 'until' })
  assert.deepEqual(errorOf(await tasks.snooze(card.id, { until: 'soon' })), { code: 'invalid', field: 'until' })
  assert.deepEqual(errorOf(await tasks.snooze('ghost', { until: null })), { code: 'not-found' })
  assert.equal('snoozedUntil' in ok(await tasks.snooze(card.id, { until: null })), false)
  assert.ok(!log.lines.some((line) => line.includes('SECRET') || line.includes('2026-11-03')), log.lines.join('\n'))
})

// --- what does not start -------------------------------------------------------------------

async function refused(config: unknown, seed?: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-facade-'))
  try {
    if (seed !== undefined) await writeFile(join(dir, BOARD_FILE), seed)
    const created = await createTasks({ driver: { name: 'claude' }, config, stateDir: dir, log: captureLog(), now: () => NOW, timers: fakeTimers(), notify: silentNotify })
    assert.equal(created.ok, false)
    return created.ok ? '' : created.reason
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('a bad block does not start, with the reason of the config (criterion 1)', async () => {
  assert.match(await refused({ timeZone: 'Mars/Olympus' }), /^tasks\.timeZone:/)
})

test('with codex, a board whose model has no equivalent does not start, naming it; a relay asks nothing (spec 2026-12-15, crit. 14)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-facade-'))
  try {
    const common = { stateDir: dir, log: captureLog(), now: () => NOW, timers: fakeTimers(), notify: silentNotify }
    const board = await createTasks({ ...common, driver: { name: 'codex' }, config: {} })
    assert.equal(board.ok, false)
    assert.match(board.ok ? '' : board.reason, /^tasks\.model: sonnet has no equivalent in driver\.models/)
    const relay = await createTasks({ ...common, driver: { name: 'codex' }, config: { mode: 'relay', relayTo: 'omarchy' } })
    assert.ok(relay.ok && 'relay' in relay)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('relay mode starts with no board file: it keeps no board (block R)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-facade-'))
  try {
    const created = await createTasks({ driver: { name: 'claude' }, config: { mode: 'relay', relayTo: 'omarchy' }, stateDir: dir, log: captureLog(), now: () => NOW, timers: fakeTimers(), notify: silentNotify })
    assert.ok(created.ok && 'relay' in created)
    await assert.rejects(readFile(join(dir, BOARD_FILE), 'utf8'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a damaged board does not start (criterion 3)', async () => {
  assert.match(await refused({}, '{not json'), /board\.json is damaged/)
})

// --- the link (design D1) --------------------------------------------------------------------

test('the link lists nothing until filled, and nothing after it is cleared', async () => {
  const link = createTasksLink()
  assert.deepEqual(link.family.tools(), [])
  const empty = await link.family.call({ sessionId: 's', siteId: 'x', toolUseId: undefined, name: 'create_task', raw: {} })
  assert.equal(empty.isError, true)

  const tool = { name: 'create_task', description: 'd', inputSchema: {} }
  link.fill({ tools: () => [tool], call: async () => ({ content: [{ type: 'text', text: 'done' }] }) })
  assert.deepEqual(link.family.tools(), [tool])
  assert.equal((await link.family.call({ sessionId: 's', siteId: 'x', toolUseId: undefined, name: 'create_task', raw: {} })).content[0]?.text, 'done')

  link.clear()
  assert.deepEqual(link.family.tools(), [])
})

test('the facade arms the reminders (and, first, the occurrences: calendario D4), and a due reminder goes out by itself (criterion 34)', async (t) => {
  const due = new Date(NOW.getTime() - 60_000).toISOString()
  const seed = JSON.stringify(board([task({ id: 'r', status: 'todo', cycle: '2026-W42', remindAt: due })]))
  const sent: string[] = []
  const timers = manualTimers()
  const { tasks } = await harness(t, { timeZone: ZONE }, seed, {
    timers: timers.timers,
    notify: { canReach: () => true, send: async (message) => void sent.push(message.path) },
  })
  assert.deepEqual(timers.pending(), [60_000, 60_000])
  await eventually(() => sent.length === 1, 'the reminder')
  assert.deepEqual(sent, ['/m/tasks/r'])
  assert.notEqual(tasks.get('r')?.remindedAt, null)
})

// --- alarms through the facade (spec 2026-11-28-alarmas, E2–E3) --------------------------------

const PHONE_DEVICE = '6f1c3e0a-1b2c-4d5e-8f90-123456789abc'
const PHONE_PERMS = { notifications: true, exactAlarm: true, fullScreen: true }

test('E3: GET /board carries alarmStates for the cards with an alarm, and none without; pairing and confirming moves it', async (t) => {
  const at = new Date(NOW.getTime() + 30 * 60_000).toISOString()
  const seed = JSON.stringify(board([task({ id: 'a', status: 'todo', cycle: '2026-W42', remindAt: at, alarm: true }), task({ id: 'p', status: 'todo', cycle: '2026-W42' })]))
  const { tasks } = await harness(t, { timeZone: ZONE }, seed)
  assert.deepEqual(tasks.board().alarmStates, { a: 'no-phone' })
  assert.equal((await tasks.phone.pair({ deviceId: PHONE_DEVICE, name: 'Pixel 8', permissions: PHONE_PERMS })).ok, true)
  assert.deepEqual(tasks.board().alarmStates, { a: 'pending' })
  assert.equal((await tasks.phone.ack({ deviceId: PHONE_DEVICE, scheduled: [{ key: `a@${at}`, at }], permissions: PHONE_PERMS })).ok, true)
  assert.deepEqual(tasks.board().alarmStates, { a: 'on-phone' })
})

test('E3: a board with no alarm carries no alarmStates key', async (t) => {
  const { tasks } = await harness(t)
  assert.equal('alarmStates' in tasks.board(), false)
})

test('E2: the facade hands the tick phone.json from memory: a confirmed due alarm is not pushed', async (t) => {
  const at = new Date(NOW.getTime() + 30 * 60_000).toISOString()
  // A plain reminder due at the same tick: once it is sent, the tick has run.
  const plain = task({ id: 'r', status: 'todo', cycle: '2026-W42', remindAt: new Date(NOW.getTime() + 30 * 60_000).toISOString() })
  const seed = JSON.stringify(board([task({ id: 'a', status: 'todo', cycle: '2026-W42', remindAt: at, alarm: true }), plain]))
  const sent: string[] = []
  const timers = manualTimers()
  const h = await harness(t, { timeZone: ZONE }, seed, { timers: timers.timers, notify: { canReach: () => true, send: async (m) => void sent.push(m.path) } })
  await h.tasks.phone.pair({ deviceId: PHONE_DEVICE, name: 'Pixel 8', permissions: PHONE_PERMS })
  await h.tasks.phone.ack({ deviceId: PHONE_DEVICE, scheduled: [{ key: `a@${at}`, at }], permissions: PHONE_PERMS })
  h.clock.now = new Date(NOW.getTime() + 31 * 60_000)
  timers.fire(60_000)
  await eventually(() => sent.includes('/m/tasks/r'), 'the tick ran')
  assert.deepEqual(sent.filter((p) => p === '/m/tasks/a'), [])
  assert.equal(h.tasks.get('a')?.remindedAt, null)
})
