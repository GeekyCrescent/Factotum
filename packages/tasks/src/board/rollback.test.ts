/**
 * A rollback to `cb5c47b`, the build before snoozing (crit. 4.8; design §11); to `30bcec7`, the build
 * before alarms; and to `a641899`, the build before repeating cards (spec 2026-11-28-calendario,
 * crit. 3.14; design §13).
 *
 * THE SCHEMA BELOW IS A FROZEN COPY of `board/schema.ts` at `cb5c47b`, with every value it imported
 * WRITTEN IN: the limits of `shape.ts`, the cycle pattern of `cycle.ts`, the statuses of `types.ts`
 * and the calendar check. It imports none of those files on purpose: if it did, a change to them
 * would change the copy too, and it would stop being the schema of the build we roll back to.
 *
 * Never "update" it. It is what an old daemon will read; it does not move.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { board, captureLog, ctx, NOW, task, ZONE } from '../test-support.ts'
import type { Board, Result, Series } from '../types.ts'
import { createTask, moveTask, patchTask, snoozeTask } from './ops.ts'
import { parseBoard } from './schema.ts'
import { BOARD_FILE, openBoardStore, type BoardStore } from './store.ts'

// --- the schema of cb5c47b, frozen ------------------------------------------------------------

function frozenIsCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const cycleId = z.string().regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/)
const iso = z.string().min(1).max(64)
const host = z.string().min(1).max(64).nullable()
const id = z.string().min(1).max(64)

const source = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('owner') }),
  z.strictObject({ kind: z.literal('capture'), raw: z.string().max(1000), parse: z.enum(['pending', 'ok', 'failed', 'skipped']) }),
  z.strictObject({ kind: z.literal('agent'), host, sessionId: id, siteId: id }),
])

const taskSchema = z.strictObject({
  id,
  title: z.string().min(1).max(200),
  notes: z.string().max(4000),
  status: z.enum(['triage', 'backlog', 'todo', 'in_progress', 'blocked', 'done', 'canceled']),
  order: z.string().min(1).max(256),
  cycle: cycleId.nullable(),
  area: z.string().min(1).max(40).nullable(),
  project: z.strictObject({ host, siteId: id }).nullable(),
  priority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  labels: z.array(z.string().min(1).max(30)).max(10),
  estimate: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(8)]).nullable(),
  due: z.string().refine(frozenIsCalendarDate).nullable(),
  remindAt: iso.nullable(),
  remindedAt: iso.nullable(),
  reminderMissed: z.boolean(),
  subtasks: z.array(z.strictObject({ id, text: z.string().min(1).max(200), done: z.boolean() })).max(30),
  source,
  sessions: z.array(z.strictObject({ host, sessionId: id, at: iso })),
  createdAt: iso,
  updatedAt: iso,
  completedAt: iso.nullable(),
})

const frozenBoardSchema = z.strictObject({
  version: z.literal(1),
  timeZone: z.string().min(1).max(64),
  openCycle: cycleId,
  tasks: z.array(taskSchema),
  cycles: z.array(
    z.strictObject({ id: cycleId, closedAt: iso, done: z.array(taskSchema), canceled: z.array(taskSchema), carried: z.array(id) }),
  ),
  agentCounts: z.record(id, z.number().int().min(0)),
  next: z
    .strictObject({
      at: iso,
      items: z.array(z.strictObject({ id, why: z.string().max(400) })).max(7),
      note: z.string().max(280),
    })
    .nullable(),
})

/** `parseBoard` of cb5c47b, as it words the reason the old daemon stops `tasks` with. */
function frozenParse(raw: unknown): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const parsed = frozenBoardSchema.safeParse(raw)
  if (parsed.success) return { ok: true }
  const issue = parsed.error.issues[0]
  const path = issue === undefined || issue.path.length === 0 ? '(root)' : issue.path.map(String).join('.')
  return { ok: false, reason: `${path}: ${issue?.message ?? 'invalid'}` }
}

// --- the schema of 30bcec7, the build before alarms (spec 2026-11-28-alarmas, crit. 3) ---------
// The frozen copy above, plus the one key 30bcec7 added. Built from the FROZEN copy, never from
// `schema.ts`, for the reason in the header. `extend` keeps a strict object strict.

const taskSchema30bcec7 = taskSchema.extend({ snoozedUntil: z.string().refine(frozenIsCalendarDate).exactOptional() })
const board30bcec7 = frozenBoardSchema.extend({
  tasks: z.array(taskSchema30bcec7),
  cycles: z.array(
    z.strictObject({ id: cycleId, closedAt: iso, done: z.array(taskSchema30bcec7), canceled: z.array(taskSchema30bcec7), carried: z.array(id) }),
  ),
})

function frozenParse30bcec7(raw: unknown): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const parsed = board30bcec7.safeParse(raw)
  if (parsed.success) return { ok: true }
  const issue = parsed.error.issues[0]
  const path = issue === undefined || issue.path.length === 0 ? '(root)' : issue.path.map(String).join('.')
  return { ok: false, reason: `${path}: ${issue?.message ?? 'invalid'}` }
}

// --- the schema of a641899, the build before repeating cards (calendario crit. 3.14) -------------
// The copy of 30bcec7 above, plus `alarm`: what 1780f9c added, and a641899 did not touch `schema.ts`.
// Checked by hand once against `git show a641899:packages/tasks/src/board/schema.ts` (tasks §M, S1).

const taskSchemaA641899 = taskSchema30bcec7.extend({ alarm: z.literal(true).exactOptional() })
const boardA641899 = frozenBoardSchema.extend({
  tasks: z.array(taskSchemaA641899),
  cycles: z.array(
    z.strictObject({ id: cycleId, closedAt: iso, done: z.array(taskSchemaA641899), canceled: z.array(taskSchemaA641899), carried: z.array(id) }),
  ),
})

function frozenParseA641899(raw: unknown): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const parsed = boardA641899.safeParse(raw)
  if (parsed.success) return { ok: true }
  const issue = parsed.error.issues[0]
  const path = issue === undefined || issue.path.length === 0 ? '(root)' : issue.path.map(String).join('.')
  return { ok: false, reason: `${path}: ${issue?.message ?? 'invalid'}` }
}

// --- a board written by this build ------------------------------------------------------------

function ok<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

async function written(t: { after: (fn: () => Promise<void>) => void }): Promise<{ store: BoardStore; disk: () => Promise<unknown> }> {
  const dir = await mkdtemp(join(tmpdir(), 'tasks-rollback-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const opened = await openBoardStore({ dir, timeZone: ZONE, now: NOW, log: captureLog() })
  if (!opened.ok) throw new Error(opened.reason)
  const disk = async (): Promise<unknown> => {
    await opened.store.idle()
    return JSON.parse(await readFile(join(dir, BOARD_FILE), 'utf8'))
  }
  return { store: opened.store, disk }
}

async function cardIn(store: BoardStore, title: string): Promise<string> {
  return ok(await store.change((b) => createTask(b, { title, status: 'todo' }, { ...ctx(), newId: () => title }))).task.id
}

test('crit. 4.8: a board with no snoozed card, written by this build, is read by the schema of cb5c47b', async (t) => {
  const { store, disk } = await written(t)
  const id = await cardIn(store, 'plain')
  ok(await store.change((b) => snoozeTask(b, id, '2026-10-20', ctx())))
  ok(await store.change((b) => snoozeTask(b, id, null, ctx())))
  const raw = (await disk()) as { tasks: Record<string, unknown>[] }
  assert.equal('snoozedUntil' in (raw.tasks[0] ?? {}), false, 'a card not snoozed does not carry the key')
  assert.deepEqual(frozenParse(raw), { ok: true })
})

test('crit. 4.8: with a snoozed card, the schema of cb5c47b refuses the board, naming the key', async (t) => {
  const { store, disk } = await written(t)
  await cardIn(store, 'awake')
  const id = await cardIn(store, 'asleep')
  ok(await store.change((b) => snoozeTask(b, id, '2026-10-20', ctx())))
  const parsed = frozenParse(await disk())
  assert.equal(parsed.ok, false)
  assert.equal(parsed.ok ? '' : parsed.reason, 'tasks.1: Unrecognized key: "snoozedUntil"')
})

const REMIND = '2026-10-14T18:00:00+11:00'

test('alarms crit. 3: a board whose alarms were all unmarked or finished is read by the schema of 30bcec7', async (t) => {
  const { store, disk } = await written(t)
  const unmarked = await cardIn(store, 'unmarked')
  const finished = await cardIn(store, 'finished')
  for (const id of [unmarked, finished]) ok(await store.change((b) => patchTask(b, id, { remindAt: REMIND, alarm: true }, ctx())))
  ok(await store.change((b) => patchTask(b, unmarked, { alarm: false }, ctx())))
  ok(await store.change((b) => moveTask(b, finished, { status: 'done' }, ctx())))
  const raw = (await disk()) as { tasks: Record<string, unknown>[] }
  assert.deepEqual(
    raw.tasks.map((card) => 'alarm' in card),
    [false, false],
  )
  assert.deepEqual(frozenParse30bcec7(raw), { ok: true })
})

test('alarms crit. 3: with an alarm, the schema of 30bcec7 refuses the board, naming the key', async (t) => {
  const { store, disk } = await written(t)
  await cardIn(store, 'plain')
  const id = await cardIn(store, 'pill')
  ok(await store.change((b) => patchTask(b, id, { remindAt: REMIND, alarm: true }, ctx())))
  const parsed = frozenParse30bcec7(await disk())
  assert.equal(parsed.ok ? '' : parsed.reason, 'tasks.1: Unrecognized key: "alarm"')
})

test('crit. 4.8: a card done or canceled after a snooze carries no key, and cb5c47b reads the board', async (t) => {
  const { store, disk } = await written(t)
  const done = await cardIn(store, 'finished')
  const dropped = await cardIn(store, 'dropped')
  for (const id of [done, dropped]) ok(await store.change((b) => snoozeTask(b, id, '2026-10-20', ctx())))
  ok(await store.change((b) => moveTask(b, done, { status: 'done' }, ctx())))
  ok(await store.change((b) => moveTask(b, dropped, { status: 'canceled' }, ctx())))
  const raw = (await disk()) as { tasks: Record<string, unknown>[] }
  assert.deepEqual(
    raw.tasks.map((card) => 'snoozedUntil' in card),
    [false, false],
  )
  assert.deepEqual(frozenParse(raw), { ok: true })
})

// --- repeating cards (calendario crit. 3.14) ----------------------------------------------------

const SERIES: Series = {
  id: 's1',
  template: { title: 'Pills', notes: '', area: null, project: null, priority: 0, labels: [], estimate: null, subtasks: [] },
  repeat: { every: 'day', interval: 1 },
  start: '2026-10-14',
  since: '2026-10-14',
  until: null,
  remindTime: '08:00',
  alarm: true,
  through: '2026-10-14',
  createdAt: '2026-10-13T23:00:00.000Z',
  updatedAt: '2026-10-13T23:00:00.000Z',
}

/** As it would come back from disk: JSON all the way. */
function onDisk(b: Board): unknown {
  return JSON.parse(JSON.stringify(b))
}

/** Which of the new keys a refusal names: the path depends on what zod meets first (design §13). */
function keyNamed(reason: string): string | undefined {
  return /Unrecognized key: "(series|occurrence)"/.exec(reason)?.[1]
}

test('crit. 3.14: a board with no series is read by the schema of a641899, alarms and all', () => {
  const raw = onDisk(board([task({ id: 'a', status: 'todo', cycle: '2026-W42', remindAt: '2026-10-14T08:00:00+11:00', alarm: true })]))
  assert.deepEqual(frozenParseA641899(raw), { ok: true })
  assert.equal(parseBoard(raw).ok, true)
})

test('crit. 3.14: with a series and its first occurrence, a641899 refuses naming the key; this build reads it all', () => {
  const first = task({ id: 'o1', status: 'todo', cycle: '2026-W42', due: '2026-10-14', occurrence: { series: 's1', date: '2026-10-14' } })
  const raw = onDisk(board([first], { series: [SERIES] }))
  const old = frozenParseA641899(raw)
  assert.equal(old.ok, false)
  assert.ok(!old.ok && keyNamed(old.reason) !== undefined, old.ok ? '' : old.reason)
  const now = parseBoard(raw)
  assert.ok(now.ok, now.ok ? '' : now.reason)
  assert.deepEqual(now.board, raw)
})

test('crit. 3.14: an occurrence left only in the history is enough: a641899 names `occurrence`', () => {
  const done = task({ id: 'o0', status: 'done', cycle: '2026-W41', completedAt: '2026-10-10T01:00:00.000Z', occurrence: { series: 'gone', date: '2026-10-10' } })
  const raw = onDisk(board([], { cycles: [{ id: '2026-W41', closedAt: '2026-10-12T00:00:00.000Z', done: [done], canceled: [], carried: [] }] }))
  const old = frozenParseA641899(raw)
  assert.ok(!old.ok && keyNamed(old.reason) === 'occurrence', old.ok ? '' : old.reason)
  assert.equal(parseBoard(raw).ok, true)
})

test('crit. 3.14: the old build only reads: the file it refused is left as it was, and this build reads it whole', () => {
  const raw = onDisk(board([task({ id: 'o1', status: 'todo', cycle: '2026-W42', occurrence: { series: 's1', date: '2026-10-14' } })], { series: [{ ...SERIES, ahead: ['2026-10-20'] }] }))
  const before = JSON.stringify(raw)
  frozenParseA641899(raw)
  assert.equal(JSON.stringify(raw), before)
  const now = parseBoard(raw)
  assert.ok(now.ok)
  // Nothing lost: the same content (zod may give the keys in its own order).
  assert.deepEqual(now.board, JSON.parse(before))
})
