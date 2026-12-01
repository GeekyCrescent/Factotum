/**
 * `GET /calendar` (spec 2026-11-28-calendario, design §12; crit. 1.8 and 1.10). Its own file:
 * `server.test.ts` does not grow.
 *
 * The route is as thin as the others: `?month=` goes over to the package as it came, and the package's
 * answer becomes the status. The fake answers what the real board would.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModuleContext, ModuleRequest, ModuleResponse, RouteTable } from '@factotum/core'
import { tasksModule } from './server.ts'
import type { AgentToolImpl, CalendarView, CreateTasks, Relay, Result, Task, Tasks, TasksLink } from './types.ts'

const AGENT: AgentToolImpl = { tools: () => [], call: async () => ({ content: [] }) }
const LINK: TasksLink = { family: AGENT, fill: () => undefined, clear: () => undefined }

const VIEW: CalendarView = {
  month: '2026-10',
  today: '2026-10-14',
  timeZone: 'Australia/Sydney',
  start: '2026-09-28',
  end: '2026-11-08',
  items: [
    {
      kind: 'card',
      date: '2026-10-14',
      time: '08:00',
      card: { id: 'c1', title: 'card', status: 'todo', priority: 0, area: null, due: '2026-10-14', remindAt: '2026-10-13T21:00:00.000Z', reminded: false, alarm: true, snoozed: false },
    },
  ],
}

/** What the board answers for `?month=` (design D3): the month asked, the daemon's without one, 400 otherwise. */
function answerFor(raw: unknown): Result<CalendarView> {
  if (raw === undefined) return { ok: true, value: VIEW }
  if (raw === '2027-02') return { ok: true, value: { ...VIEW, month: '2027-02', start: '2027-02-01', end: '2027-03-14', items: [] } }
  return { ok: false, error: { code: 'invalid', field: 'month', reason: 'a month is YYYY-MM' } }
}

function context(): ModuleContext<unknown> {
  const silent = () => undefined
  return {
    config: { timeZone: 'Australia/Sydney' },
    stateDir: '/tmp/never-written',
    env: 'dev',
    log: { info: silent, warn: silent, error: silent },
    now: () => new Date('2026-10-13T23:00:00Z'),
    timers: { setInterval: () => ({ [Symbol.dispose]: () => undefined }), setTimeout: () => ({ [Symbol.dispose]: () => undefined }) },
    notify: { canReach: () => false, send: async () => undefined },
    peers: {
      list: () => [],
      json: async () => ({ ok: false, status: undefined, reason: 'unreachable', body: undefined }) as const,
      upload: async () => ({ ok: false, status: undefined, reason: 'unreachable', body: undefined }) as const,
    },
  }
}

async function started(create: CreateTasks): Promise<RouteTable> {
  const module = tasksModule(create, LINK)
  const ctx = context()
  const routes = module.routes!(ctx)
  await module.start!(ctx)
  return routes
}

const MOVED = { id: 'c1', due: '2026-10-23' } as Task

/** What the board answers a reschedule (design D5): the cases of crit. 2.8. */
function movedFor(id: string, raw: unknown): Result<Task> {
  if (id === 'ghost') return { ok: false, error: { code: 'not-found', reason: 'there is no card ghost on the board' } }
  if (id === 'done') return { ok: false, error: { code: 'conflict', reason: 'a card in done keeps its day' } }
  if ((raw as { due?: unknown } | undefined)?.due !== '2026-10-23') return { ok: false, error: { code: 'invalid', field: 'due', reason: 'is more than 366 days from today' } }
  return { ok: true, value: MOVED }
}

async function onBoard(calls: unknown[]): Promise<RouteTable> {
  const calendar: Tasks['calendar'] = (raw) => {
    calls.push(raw)
    return answerFor(raw)
  }
  const reschedule: Tasks['reschedule'] = async (id, raw) => {
    calls.push([id, raw])
    return movedFor(id, raw)
  }
  // Only what the module touches here: `calendar`, `reschedule`, and `agent` and `stop` for start and stop.
  const tasks = { calendar, reschedule, agent: AGENT, stop: async () => undefined } as Partial<Tasks> as Tasks
  return started(async () => ({ ok: true, tasks }))
}

function get(routes: RouteTable, query: Readonly<Record<string, string>>): Promise<ModuleResponse> {
  const handler = routes['GET /calendar']
  if (handler === undefined) throw new Error('no route GET /calendar')
  const req: ModuleRequest = { method: 'GET', path: '/', params: {}, query, body: undefined }
  return Promise.resolve(handler(req))
}

test('crit. 1.1: 200 with the daemon’s month without `month`, and with the one asked; never cached', async () => {
  const calls: unknown[] = []
  const routes = await onBoard(calls)
  const today = await get(routes, {})
  assert.equal(today.status, 200)
  assert.deepEqual(today.body, VIEW)
  assert.equal(today.headers?.['cache-control'], 'no-store')
  const february = await get(routes, { month: '2027-02' })
  assert.equal(february.status, 200)
  assert.equal((february.body as CalendarView).month, '2027-02')
  assert.deepEqual(calls, [undefined, '2027-02'])
})

test('crit. 1.1: a month that is not YYYY-MM is a 400 that names `month`', async () => {
  const routes = await onBoard([])
  const bad = await get(routes, { month: '2026-13' })
  assert.equal(bad.status, 400)
  assert.deepEqual((bad.body as { error: unknown }).error, { code: 'invalid-request', field: 'month', message: 'month: a month is YYYY-MM' })
})

test('crit. 1.8: the answer carries no notes, subtasks, sessions nor the raw text of a capture', async () => {
  const routes = await onBoard([])
  const sent = JSON.stringify((await get(routes, {})).body)
  for (const key of ['notes', 'subtasks', 'sessions', 'raw', 'source']) assert.ok(!sent.includes(`"${key}"`), key)
})

test('crit. 1.10: on a relay host GET /calendar is the same 501 as every board route, naming the host', async () => {
  const relay: Relay = { where: () => ({ mode: 'relay', host: 'omarchy' }), agent: AGENT, stop: async () => undefined }
  const routes = await started(async () => ({ ok: true, relay }))
  const answer = await get(routes, { month: '2026-10' })
  assert.equal(answer.status, 501)
  assert.deepEqual((answer.body as { error: unknown }).error, { code: 'relay', message: 'the board lives on omarchy', host: 'omarchy' })
})

function post(routes: RouteTable, id: string, body: unknown): Promise<ModuleResponse> {
  const handler = routes['POST /tasks/:id/reschedule']
  if (handler === undefined) throw new Error('no route POST /tasks/:id/reschedule')
  const req: ModuleRequest = { method: 'POST', path: '/', params: { id }, query: {}, body }
  return Promise.resolve(handler(req))
}

test('crit. 2.4, 2.8: POST /tasks/:id/reschedule passes the body as it came, and maps 200, 400, 404 and 409', async () => {
  const calls: unknown[] = []
  const routes = await onBoard(calls)
  const moved = await post(routes, 'c1', { due: '2026-10-23' })
  assert.equal(moved.status, 200)
  assert.deepEqual(moved.body, MOVED)
  assert.deepEqual(calls, [['c1', { due: '2026-10-23' }]])
  const far = await post(routes, 'c1', { due: '2031-01-01' })
  assert.equal(far.status, 400)
  assert.equal((far.body as { error: { field: string } }).error.field, 'due')
  assert.equal((await post(routes, 'ghost', { due: '2026-10-23' })).status, 404)
  assert.equal((await post(routes, 'done', { due: '2026-10-23' })).status, 409)
})

test('crit. 1.10: on a relay host the reschedule is the same 501', async () => {
  const relay: Relay = { where: () => ({ mode: 'relay', host: 'omarchy' }), agent: AGENT, stop: async () => undefined }
  const routes = await started(async () => ({ ok: true, relay }))
  assert.equal((await post(routes, 'c1', { due: '2026-10-23' })).status, 501)
})
