import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModuleRequest } from '@factotum/core'
import { stopRoutes } from './stop-routes.ts'
import type { StopHookReply } from './types.ts'

const request = (body: unknown): ModuleRequest => ({ method: 'POST', path: '/hooks/stop', params: {}, query: {}, headers: {}, body }) as unknown as ModuleRequest

const routeWith = (stopCheck: ((payload: unknown) => Promise<StopHookReply>) | undefined) => {
  const table = stopRoutes(() => (stopCheck === undefined ? undefined : { stopCheck }))
  const handler = table['POST /hooks/stop']
  assert.notEqual(handler, undefined)
  return handler!
}

test('POST /hooks/stop hands the body to the engine and answers 200 with its reply (spec 2026-11-27, D6)', async () => {
  const seen: unknown[] = []
  const handler = routeWith(async (payload) => {
    seen.push(payload)
    return { decision: 'block', reason: 'move it' }
  })
  const body = { session_id: 's1', stop_hook_active: false }
  const response = await handler(request(body))
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, { decision: 'block', reason: 'move it' })
  assert.deepEqual(seen, [body])
})

test('an unreadable payload or an unknown session is {} (crit. 16)', async () => {
  const handler = routeWith(async () => ({}))
  for (const body of [undefined, 'garbage', { session_id: 'unknown' }]) {
    const response = await handler(request(body))
    assert.equal(response.status, 200)
    assert.deepEqual(response.body, {})
  }
})

test('an engine that throws is {} too, never a 500: the turn ends as it would have (crit. 16)', async () => {
  const handler = routeWith(async () => {
    throw new Error('fell over')
  })
  const response = await handler(request({ session_id: 's1' }))
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, {})
})

test('before the engine exists it is 503 like every route; the CLI ends the turn on it (tasks §M A2)', async () => {
  const response = await routeWith(undefined)(request({ session_id: 's1' }))
  assert.equal(response.status, 503)
})
