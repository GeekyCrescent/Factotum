/**
 * The alarms phone's routes (spec 2026-11-28-alarmas, design D3). Its own file, as `sessions` keeps
 * `stop-routes.ts`; `server.ts` only mounts it.
 *
 * Called by a native app, which sends no `Origin`: the kernel lets a request without one through
 * (requirements §0.3). The tailnet is the authorisation, as for every route of Factotum (ADR-0002);
 * the paired `deviceId` keeps two phones from mixing their confirmations (design D2).
 *
 * `withTasks` comes from `server.ts`, so the `501` of relay mode and the `503` before start are
 * decided in ONE place for the board and the phone alike. Only `GET` and `POST` (ADR-0019).
 */

import type { ModuleRequest, ModuleResponse, RouteTable } from '@factotum/core'
import type { PhoneError, PhoneResult, Tasks } from './types.ts'

/** Never cached: an alarm's title must not stay on a disk on the way (as the board's routes). */
const NO_STORE: Readonly<Record<string, string>> = { 'cache-control': 'no-store' }

const STATUS_OF: Readonly<Record<Exclude<PhoneError['code'], 'invalid'>, number>> = {
  'not-paired': 409,
  stale: 409,
  'module-error': 500,
}

export type WithTasks = (handler: (tasks: Tasks, req: ModuleRequest) => Promise<ModuleResponse> | ModuleResponse) => (req: ModuleRequest) => Promise<ModuleResponse>

function answer<T>(result: PhoneResult<T>): ModuleResponse {
  if (result.ok) return { status: 200, headers: NO_STORE, body: result.value }
  const error = result.error
  if (error.code === 'invalid') {
    return { status: 400, headers: NO_STORE, body: { error: { code: 'invalid-request', field: error.field, message: `${error.field}: ${error.reason}` } } }
  }
  return { status: STATUS_OF[error.code], headers: NO_STORE, body: { error: { code: error.code, message: error.reason } } }
}

export function phoneRoutes(withTasks: WithTasks): RouteTable {
  return {
    'POST /phone/pair': withTasks(async (tasks, req) => answer(await tasks.phone.pair(req.body))),
    'GET /phone/alarms': withTasks(async (tasks, req) => answer(await tasks.phone.alarms(req.query.device))),
    'POST /phone/ack': withTasks(async (tasks, req) => answer(await tasks.phone.ack(req.body))),
    'POST /phone/check': withTasks(async (tasks, req) => answer(await tasks.phone.check(req.body))),
    'POST /phone/action': withTasks(async (tasks, req) => answer(await tasks.phone.action(req.body))),
    'POST /phone/unpair': withTasks(async (tasks) => answer(await tasks.phone.unpair())),
    // For the board: who is paired. No token, no deviceId (design D9).
    'GET /phone': withTasks((tasks) => ({ status: 200, headers: NO_STORE, body: { phone: tasks.phone.view() } })),
  }
}
