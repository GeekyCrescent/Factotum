/**
 * The routes of the Monday review (design D8; crit. 5.3, 5.7 and 6.5): `GET /activity` and
 * `POST /cycles/close` with `cancel`. Its own file: `server.test.ts` does not grow.
 *
 * Both routes are thin: the body goes over to the package as it came, and its answer becomes the
 * status. The fake below answers what the real board would.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModuleContext, ModuleRequest, ModuleResponse, RouteTable } from '@factotum/core'
import { tasksModule } from './server.ts'
import type { Activity, AgentToolImpl, ClosedCycle, CreateTasks, Result, Task, Tasks, TasksLink } from './types.ts'

const OPEN = '2026-W41'

const CANCELED: Task = {
  id: 'SECRET-ID',
  title: 'SECRET-TITLE',
  notes: 'SECRET-NOTES',
  status: 'canceled',
  order: 'V',
  cycle: OPEN,
  area: null,
  project: null,
  priority: 0,
  labels: [],
  estimate: null,
  due: null,
  remindAt: null,
  remindedAt: null,
  reminderMissed: false,
  subtasks: [],
  source: { kind: 'owner' },
  sessions: [],
  createdAt: 'a',
  updatedAt: 'a',
  completedAt: null,
}

const CLOSED: ClosedCycle = { id: OPEN, closedAt: 'b', done: [], canceled: [CANCELED], carried: [] }

const ACTIVITY: Activity = {
  days: Array.from({ length: 28 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, done: i % 3 })),
  streak: 2,
}

const AGENT: AgentToolImpl = { tools: () => [], call: async () => ({ content: [] }) }
const LINK: TasksLink = { family: AGENT, fill: () => undefined, clear: () => undefined }

/** What the board answers to a close: only from the open cycle, and only moves it knows. */
function closeAnswer(raw: unknown): Result<readonly ClosedCycle[]> {
  const body = raw as { from?: unknown; moves?: Record<string, unknown> } | undefined
  if (body?.from !== OPEN) return { ok: false, error: { code: 'conflict', reason: 'the open cycle is another' } }
  const moves = Object.values(body.moves ?? {})
  if (moves.some((move) => move !== 'next' && move !== 'backlog' && move !== 'cancel')) {
    return { ok: false, error: { code: 'invalid', field: 'moves.x', reason: 'Invalid option' } }
  }
  return { ok: true, value: [CLOSED] }
}

interface Harness {
  readonly routes: RouteTable
  readonly calls: string[]
  readonly logged: string[]
}

async function started(): Promise<Harness> {
  const calls: string[] = []
  const logged: string[] = []
  const closeCycles: Tasks['closeCycles'] = async (raw) => {
    calls.push(`close ${JSON.stringify(raw)}`)
    return closeAnswer(raw)
  }
  const activity: Tasks['activity'] = () => {
    calls.push('activity')
    return ACTIVITY
  }
  // Only what the module touches in these routes, and `agent` and `stop` for start and stop.
  const tasks = { closeCycles, activity, agent: AGENT, stop: async () => undefined } as Partial<Tasks> as Tasks
  const create: CreateTasks = async () => ({ ok: true, tasks })
  const module = tasksModule(create, LINK)
  const write = (level: string) => (message: string) => void logged.push(`${level} ${message}`)
  const ctx: ModuleContext<unknown> = {
    config: { timeZone: 'Australia/Sydney' },
    stateDir: '/tmp/never-written',
    env: 'dev',
    log: { info: write('info'), warn: write('warn'), error: write('error') },
    now: () => new Date('2026-10-13T23:00:00Z'),
    timers: { setInterval: () => ({ [Symbol.dispose]: () => undefined }), setTimeout: () => ({ [Symbol.dispose]: () => undefined }) },
    notify: { canReach: () => false, send: async () => undefined },
    peers: {
      list: () => [],
      json: async () => ({ ok: false, status: undefined, reason: 'unreachable', body: undefined }) as const,
      upload: async () => ({ ok: false, status: undefined, reason: 'unreachable', body: undefined }) as const,
    },
  }
  const routes = module.routes!(ctx)
  await module.start!(ctx)
  return { routes, calls, logged }
}

function call(routes: RouteTable, route: string, body?: unknown): Promise<ModuleResponse> {
  const handler = routes[route]
  if (handler === undefined) throw new Error(`no route ${route}`)
  const req: ModuleRequest = { method: route.startsWith('GET') ? 'GET' : 'POST', path: '/', params: {}, query: {}, body }
  return Promise.resolve(handler(req))
}

test('crit. 5.3: GET /activity answers the days and the streak, uncached, and nothing more', async () => {
  const { routes, calls } = await started()
  const response = await call(routes, 'GET /activity')
  assert.equal(response.status, 200)
  assert.equal(response.headers?.['cache-control'], 'no-store')
  assert.deepEqual(response.body, ACTIVITY)
  assert.deepEqual(calls, ['activity'])
})

test('crit. 5.3: GET /activity carries only counts — no title, no notes, no id of a card', async () => {
  const { routes } = await started()
  const body = (await call(routes, 'GET /activity')).body as Activity
  assert.deepEqual(Object.keys(body).sort(), ['days', 'streak'])
  assert.ok(body.days.every((day) => Object.keys(day).sort().join() === 'date,done' && typeof day.done === 'number'))
  assert.equal(typeof body.streak, 'number')
  assert.ok(!JSON.stringify(body).includes('SECRET'))
})

test('crit. 5.7: POST /cycles/close takes cancel, the body goes over as it came, and answers what was closed', async () => {
  const { routes, calls } = await started()
  const body = { from: OPEN, moves: { a: 'cancel', b: 'backlog', c: 'next' } }
  const response = await call(routes, 'POST /cycles/close', body)
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, { closed: [CLOSED] })
  assert.deepEqual(calls, [`close ${JSON.stringify(body)}`])
})

test('crit. 5.6 and 5.7: a close from a cycle no longer open is a 409; a move it does not know, a 400 with its field', async () => {
  const { routes } = await started()
  const stale = await call(routes, 'POST /cycles/close', { from: '2026-W40', moves: { a: 'cancel' } })
  assert.equal(stale.status, 409)
  const bad = await call(routes, 'POST /cycles/close', { from: OPEN, moves: { a: 'drop' } })
  assert.equal(bad.status, 400)
  assert.equal((bad.body as { error?: { field?: string } }).error?.field, 'moves.x')
})

test('crit. 6.5: neither route writes a title, notes, an id or a date of a card in the log', async () => {
  const { routes, logged } = await started()
  await call(routes, 'GET /activity')
  await call(routes, 'POST /cycles/close', { from: OPEN, moves: { 'SECRET-ID': 'cancel' } })
  await call(routes, 'POST /cycles/close', { from: '2026-W40', moves: { 'SECRET-ID': 'cancel' } })
  assert.ok(!logged.some((line) => line.includes('SECRET') || line.includes('2026-10-')), logged.join('\n'))
})
