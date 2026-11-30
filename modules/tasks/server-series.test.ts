/**
 * The series' routes (spec 2026-11-28-calendario, design §12): repeat, read, edit, stop, materialize.
 * As thin as the others: the body goes over as it came, the package's answer becomes the status, and
 * on a relay host they are the board's 501. Their own file: `server.test.ts` does not grow.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModuleContext, ModuleRequest, ModuleResponse, RouteTable } from '@factotum/core'
import { tasksModule } from './server.ts'
import type { AgentToolImpl, CreateTasks, Relay, Series, Task, Tasks, TasksLink } from './types.ts'

const AGENT: AgentToolImpl = { tools: () => [], call: async () => ({ content: [] }) }
const LINK: TasksLink = { family: AGENT, fill: () => undefined, clear: () => undefined }

const SERIES = { id: 's1', until: null } as unknown as Series
const CARD = { id: 'c1', occurrence: { series: 's1', date: '2026-10-20' } } as unknown as Task

const NOT_FOUND = { ok: false, error: { code: 'not-found', reason: 'there is no series ghost' } } as const
const INVALID = (field: string) => ({ ok: false, error: { code: 'invalid', field, reason: 'bad' } }) as const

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

async function onBoard(calls: unknown[]): Promise<RouteTable> {
  const log = (...args: unknown[]) => void calls.push(args)
  const tasks = {
    repeat: async (id, raw) => (log('repeat', id, raw), id === 'tri' ? { ok: false, error: { code: 'conflict', reason: 'triage' } } : { ok: true, value: { series: SERIES, task: CARD } }),
    series: (id) => (id === 's1' ? SERIES : undefined),
    editSeries: async (id, raw) => (log('edit', id, raw), id === 'ghost' ? NOT_FOUND : (raw as { templateFrom?: string }).templateFrom === 'x' ? INVALID('templateFrom') : { ok: true, value: SERIES }),
    stopSeries: async (id) => (log('stop', id), id === 'ghost' ? NOT_FOUND : { ok: true, value: SERIES }),
    materialize: async (id, raw) => (log('materialize', id, raw), (raw as { date?: string }).date === 'past' ? INVALID('date') : { ok: true, value: CARD }),
    agent: AGENT,
    stop: async () => undefined,
  } as Partial<Tasks> as Tasks
  return started(async () => ({ ok: true, tasks }))
}

function call(routes: RouteTable, route: string, id: string, body?: unknown): Promise<ModuleResponse> {
  const handler = routes[route]
  if (handler === undefined) throw new Error(`no route ${route}`)
  const req: ModuleRequest = { method: route.startsWith('GET') ? 'GET' : 'POST', path: '/', params: { id }, query: {}, body }
  return Promise.resolve(handler(req))
}

const errorOf = (r: ModuleResponse) => (r.body as { error?: { code?: string; field?: string } }).error

test('crit. 3.3: POST /tasks/:id/repeat answers { series, task }; a refusal keeps its status', async () => {
  const calls: unknown[] = []
  const routes = await onBoard(calls)
  const made = await call(routes, 'POST /tasks/:id/repeat', 'c1', { repeat: { every: 'day', interval: 1 } })
  assert.equal(made.status, 200)
  assert.deepEqual(made.body, { series: SERIES, task: CARD })
  assert.deepEqual(calls, [['repeat', 'c1', { repeat: { every: 'day', interval: 1 } }]])
  assert.equal((await call(routes, 'POST /tasks/:id/repeat', 'tri', {})).status, 409)
})

test('crit. 3.9, 3.10, 4.6: GET /series/:id, POST /series/:id and its stop, with 404 and 400', async () => {
  const routes = await onBoard([])
  const read = await call(routes, 'GET /series/:id', 's1')
  assert.equal(read.status, 200)
  assert.deepEqual(read.body, SERIES)
  assert.equal(read.headers?.['cache-control'], 'no-store')
  assert.equal((await call(routes, 'GET /series/:id', 'ghost')).status, 404)
  assert.equal((await call(routes, 'POST /series/:id', 's1', { until: null })).status, 200)
  const bad = await call(routes, 'POST /series/:id', 's1', { templateFrom: 'x' })
  assert.equal(bad.status, 400)
  assert.equal(errorOf(bad)?.field, 'templateFrom')
  assert.equal((await call(routes, 'POST /series/:id', 'ghost', {})).status, 404)
  assert.equal((await call(routes, 'POST /series/:id/stop', 's1', {})).status, 200)
  assert.equal((await call(routes, 'POST /series/:id/stop', 'ghost', {})).status, 404)
})

test('crit. 3.11: POST /series/:id/materialize answers the card, and a day that cannot be is a 400 on `date`', async () => {
  const calls: unknown[] = []
  const routes = await onBoard(calls)
  const made = await call(routes, 'POST /series/:id/materialize', 's1', { date: '2026-10-20' })
  assert.equal(made.status, 200)
  assert.deepEqual(made.body, CARD)
  const past = await call(routes, 'POST /series/:id/materialize', 's1', { date: 'past' })
  assert.equal(past.status, 400)
  assert.equal(errorOf(past)?.field, 'date')
  assert.deepEqual(calls[0], ['materialize', 's1', { date: '2026-10-20' }])
})

test('crit. 1.10: on a relay host every series route is the same 501 as the board’s', async () => {
  const relay: Relay = { where: () => ({ mode: 'relay', host: 'omarchy' }), agent: AGENT, stop: async () => undefined }
  const routes = await started(async () => ({ ok: true, relay }))
  for (const route of ['POST /tasks/:id/repeat', 'GET /series/:id', 'POST /series/:id', 'POST /series/:id/stop', 'POST /series/:id/materialize']) {
    assert.equal((await call(routes, route, 's1', {})).status, 501, route)
  }
})
