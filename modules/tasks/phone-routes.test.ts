/**
 * The phone's routes (spec 2026-11-28-alarmas, D3; crit. 5–9). Its own file, like `server-snooze.test.ts`.
 *
 * The routes are thin: the body goes over as it came, and the package's answer becomes the status.
 * The fake phone below answers what the real one would for each case the route has to map.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModuleContext, ModuleRequest, ModuleResponse, RouteTable } from '@factotum/core'
import { tasksModule } from './server.ts'
import type { AgentToolImpl, CreateTasks, Phone, PhoneResult, PhoneView, Tasks, TasksLink } from './types.ts'

const AGENT: AgentToolImpl = { tools: () => [], call: async () => ({ content: [] }) }
const LINK: TasksLink = { family: AGENT, fill: () => undefined, clear: () => undefined }
const VIEW: PhoneView = { name: 'Pixel 8', pairedAt: 'p', lastSeenAt: 'l', permissions: { notifications: true, exactAlarm: false, fullScreen: true }, fcm: 'off' }

/** What the phone answers, by the `case` the test puts in the body. */
function byCase<T>(raw: unknown, value: T): PhoneResult<T> {
  const which = (raw as { case?: string } | undefined)?.case
  if (which === 'invalid') return { ok: false, error: { code: 'invalid', field: 'deviceId', reason: 'a deviceId is a UUID' } }
  if (which === 'not-paired') return { ok: false, error: { code: 'not-paired', reason: 'this is not the paired phone; pair it again' } }
  if (which === 'stale') return { ok: false, error: { code: 'stale', reason: 'that alarm is no longer on the board' } }
  if (which === 'broken') return { ok: false, error: { code: 'module-error', reason: 'phone.json could not be written (EIO)' } }
  return { ok: true, value }
}

function fakePhone(calls: string[], view: PhoneView | null): Phone {
  const record = <T>(name: string, value: T) => async (raw?: unknown): Promise<PhoneResult<T>> => {
    calls.push(`${name} ${JSON.stringify(raw ?? null)}`)
    return byCase(raw, value)
  }
  return {
    pair: record('pair', { paired: true as const }),
    alarms: async (device) => {
      calls.push(`alarms ${String(device)}`)
      return device === 'other' ? { ok: false, error: { code: 'not-paired', reason: 'no' } } : { ok: true, value: { now: 'n', alarms: [] } }
    },
    ack: record('ack', { accepted: ['k'], late: [], unknown: [] }),
    check: record('check', { ring: true }),
    action: record('action', { ok: true as const }),
    unpair: record('unpair', { paired: false as const }),
    view: () => view,
  }
}

function context(): ModuleContext<unknown> {
  return {
    config: { timeZone: 'Australia/Sydney' },
    stateDir: '/tmp/never-written',
    env: 'dev',
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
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

async function started(view: PhoneView | null = VIEW): Promise<{ routes: RouteTable; calls: string[] }> {
  const calls: string[] = []
  // Only what these routes touch: `phone`, and `agent` and `stop` for start and stop.
  const tasks = { phone: fakePhone(calls, view), agent: AGENT, stop: async () => undefined } as Partial<Tasks> as Tasks
  const create: CreateTasks = async () => ({ ok: true, tasks })
  const module = tasksModule(create, LINK)
  const ctx = context()
  const routes = module.routes!(ctx)
  await module.start!(ctx)
  return { routes, calls }
}

function call(routes: RouteTable, route: string, body?: unknown, query: Record<string, string> = {}): Promise<ModuleResponse> {
  const handler = routes[route]
  if (handler === undefined) throw new Error(`no route ${route}`)
  const [method, path] = route.split(' ') as [ModuleRequest['method'], string]
  return Promise.resolve(handler({ method, path, params: {}, query, body }))
}

const codeOf = (response: ModuleResponse): string | undefined => (response.body as { error?: { code?: string } } | undefined)?.error?.code

const ROUTES = ['POST /phone/pair', 'GET /phone/alarms', 'POST /phone/ack', 'POST /phone/check', 'POST /phone/action', 'GET /phone', 'POST /phone/unpair']

test('D3: every phone route answers 200 with no-store, and hands the body over as it came', async () => {
  const { routes, calls } = await started()
  const answers = await Promise.all(ROUTES.map((route) => call(routes, route, { case: 'fine' }, { device: 'dev1' })))
  assert.deepEqual(
    answers.map((r) => r.status),
    ROUTES.map(() => 200),
  )
  for (const response of answers) assert.equal(response.headers?.['cache-control'], 'no-store')
  assert.deepEqual(calls, ['pair {"case":"fine"}', 'alarms dev1', 'ack {"case":"fine"}', 'check {"case":"fine"}', 'action {"case":"fine"}', 'unpair null'])
  assert.deepEqual(answers[3]?.body, { ring: true })
  assert.deepEqual(answers[2]?.body, { accepted: ['k'], late: [], unknown: [] })
})

test('crit. 9: not-paired and stale are 409 with their code; invalid is 400 naming the field; module-error is 500', async () => {
  const { routes } = await started()
  for (const route of ['POST /phone/ack', 'POST /phone/check', 'POST /phone/action']) {
    const notPaired = await call(routes, route, { case: 'not-paired' })
    assert.deepEqual([notPaired.status, codeOf(notPaired)], [409, 'not-paired'], route)
  }
  const other = await call(routes, 'GET /phone/alarms', undefined, { device: 'other' })
  assert.deepEqual([other.status, codeOf(other)], [409, 'not-paired'])
  const stale = await call(routes, 'POST /phone/action', { case: 'stale' })
  assert.deepEqual([stale.status, codeOf(stale)], [409, 'stale'])
  const invalid = await call(routes, 'POST /phone/pair', { case: 'invalid' })
  assert.equal(invalid.status, 400)
  assert.equal((invalid.body as { error: { field: string } }).error.field, 'deviceId')
  const broken = await call(routes, 'POST /phone/ack', { case: 'broken' })
  assert.equal(broken.status, 500)
})

test('crit. 9: GET /phone/alarms without ?device= is passed on as undefined, and the phone refuses it', async () => {
  const { routes, calls } = await started()
  await call(routes, 'GET /phone/alarms')
  assert.deepEqual(calls, ['alarms undefined'])
})

test('D9: GET /phone carries the view and nothing else: no token, no deviceId', async () => {
  const { routes } = await started()
  const response = await call(routes, 'GET /phone')
  assert.deepEqual(response.body, { phone: VIEW })
  const text = JSON.stringify(response.body)
  for (const word of ['token', 'deviceId', 'fcmToken']) assert.equal(text.includes(word), false, word)
  const none = await started(null)
  assert.deepEqual((await call(none.routes, 'GET /phone')).body, { phone: null })
})

test('crit. 9: in relay mode every phone route is the 501 that names the board host', async () => {
  const relay = { where: () => ({ mode: 'relay', host: 'omarchy' }) as const, agent: AGENT, stop: async () => undefined }
  const module = tasksModule(async () => ({ ok: true, relay }), LINK)
  const ctx = context()
  const routes = module.routes!(ctx)
  await module.start!(ctx)
  for (const route of ROUTES) {
    const response = await call(routes, route, {})
    assert.deepEqual([response.status, codeOf(response)], [501, 'relay'], route)
  }
})

test('D3: before start the phone routes answer 503, like the board', async () => {
  const module = tasksModule(async () => ({ ok: false, reason: 'never' }), LINK)
  const routes = module.routes!(context())
  const response = await call(routes, 'POST /phone/ack', {})
  assert.equal(response.status, 503)
})
