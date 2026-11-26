/**
 * `POST /tasks/:id/snooze` (design D6; crit. 4.5 and 6.5). Its own file: `server.test.ts` does not grow.
 *
 * The route is as thin as `move`: the body goes over as it came, and the package's answer becomes the
 * status. The fake below answers what the real board would for each case.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModuleContext, ModuleRequest, ModuleResponse, RouteTable } from '@factotum/core'
import { tasksModule } from './server.ts'
import type { AgentToolImpl, CreateTasks, Result, Task, Tasks, TasksLink } from './types.ts'

const SECRET_DATE = '2031-07-09'

const CARD: Task = {
  id: 'c1',
  title: 'SECRET-TITLE',
  notes: 'SECRET-NOTES',
  status: 'todo',
  order: 'V',
  cycle: '2026-W42',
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
  snoozedUntil: SECRET_DATE,
}

const AGENT: AgentToolImpl = { tools: () => [], call: async () => ({ content: [] }) }
const LINK: TasksLink = { family: AGENT, fill: () => undefined, clear: () => undefined }

/** What the board answers, by card id: the cases of crit. 4.5. */
function answerFor(id: string, raw: unknown): Result<Task> {
  if (id === 'ghost') return { ok: false, error: { code: 'not-found', reason: 'there is no card ghost on the board' } }
  if (id === 'tri') return { ok: false, error: { code: 'conflict', reason: 'a card in triage cannot be snoozed' } }
  const until = (raw as { until?: unknown } | undefined)?.until
  if (until !== null && until !== SECRET_DATE) return { ok: false, error: { code: 'invalid', field: 'until', reason: 'must be a day after today' } }
  return { ok: true, value: CARD }
}

interface Harness {
  readonly routes: RouteTable
  readonly calls: string[]
  readonly logged: string[]
}

async function started(): Promise<Harness> {
  const calls: string[] = []
  const logged: string[] = []
  const snooze: Tasks['snooze'] = async (id, raw) => {
    calls.push(`snooze ${id} ${JSON.stringify(raw)}`)
    return answerFor(id, raw)
  }
  // Only what the module touches in these routes: `snooze`, and `agent` and `stop` for start and stop.
  const tasks = { snooze, agent: AGENT, stop: async () => undefined } as Partial<Tasks> as Tasks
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

function snooze(routes: RouteTable, id: string, body: unknown): Promise<ModuleResponse> {
  const handler = routes['POST /tasks/:id/snooze']
  if (handler === undefined) throw new Error('no route POST /tasks/:id/snooze')
  const req: ModuleRequest = { method: 'POST', path: '/', params: { id }, query: {}, body }
  return Promise.resolve(handler(req))
}

function errorOf(response: ModuleResponse): { code?: string; field?: string } | undefined {
  return (response.body as { error?: { code?: string; field?: string } } | undefined)?.error
}

test('crit. 4.5: 200 with the card, and the body goes over to the package as it came', async () => {
  const { routes, calls } = await started()
  const response = await snooze(routes, 'c1', { until: SECRET_DATE })
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, CARD)
  assert.equal(response.headers?.['cache-control'], 'no-store')
  assert.deepEqual(calls, [`snooze c1 {"until":"${SECRET_DATE}"}`])
  assert.equal((await snooze(routes, 'c1', { until: null })).status, 200)
})

test('crit. 4.5: 400 with the field, 404 for a card not on the board, 409 for one in Triage', async () => {
  const { routes } = await started()
  const bad = await snooze(routes, 'c1', { until: '2026-10-14' })
  assert.equal(bad.status, 400)
  assert.deepEqual(errorOf(bad), { code: 'invalid-request', field: 'until', message: 'until: must be a day after today' })
  const ghost = await snooze(routes, 'ghost', { until: null })
  assert.equal(ghost.status, 404)
  assert.equal(errorOf(ghost)?.code, 'not-found')
  const triage = await snooze(routes, 'tri', { until: SECRET_DATE })
  assert.equal(triage.status, 409)
  assert.equal(errorOf(triage)?.code, 'conflict')
})

test('crit. 6.5: the route writes no title, notes nor date of a card in the log', async () => {
  const { routes, logged } = await started()
  await snooze(routes, 'c1', { until: SECRET_DATE })
  await snooze(routes, 'c1', { until: 'nope' })
  await snooze(routes, 'tri', { until: SECRET_DATE })
  assert.ok(!logged.some((line) => line.includes('SECRET') || line.includes(SECRET_DATE)), logged.join('\n'))
})
