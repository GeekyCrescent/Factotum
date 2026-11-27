/**
 * `POST /hooks/stop` (spec 2026-11-27-cableado-de-contexto, D6): the end-of-turn check. Its own file,
 * like `handoff-routes.ts`, because `server.ts` is already past the house limit; `server.ts` only mounts it.
 *
 * Called by the CLI, not by the client: same origin rule as `POST /hooks/pre-tool-use` (the CLI sends no
 * `Origin`, measured in tasks §M A2). Once started, EVERY ANSWER IS A 200: a `{}` lets the turn end. What the
 * CLI does with a failure is its choice — measured to be "end the turn" too — but `{}` is this project's.
 */

import type { ModuleRequest, ModuleResponse, RouteTable } from '@factotum/core'
import type { SessionEngine, StopHookReply } from './types.ts'

const PASS: ModuleResponse = { status: 200, body: {} satisfies StopHookReply }

/**
 * Before start(), 503 like every route of this module (the house rule: fail closed, never reach for an
 * engine that is not there). For the Stop hook closed and open are the same thing: the CLI ends the
 * turn on any non-200 (measured, tasks §M A2), so a starting daemon holds nobody back.
 */
const STARTING: ModuleResponse = { status: 503, body: { error: { code: 'not-ready', message: 'the sessions engine is still starting' } } }

export function stopRoutes(engine: () => Pick<SessionEngine, 'stopCheck'> | undefined): RouteTable {
  return {
    'POST /hooks/stop': async (req: ModuleRequest): Promise<ModuleResponse> => {
      const current = engine()
      if (current === undefined) return STARTING
      try {
        return { status: 200, body: await current.stopCheck(req.body) }
      } catch {
        // `stopCheck` does not throw by contract; if it ever does, the turn still ends as it would have.
        return PASS
      }
    },
  }
}
