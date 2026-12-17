/**
 * The thin module. It puts the five parts of the contract on the table and delegates
 * everything else to a capability it is HANDED.
 *
 * A FACTORY, NOT AN INSTANCE, and that costs nothing: the barrel already exports
 * instances and `packages/cli` passes them to `boot({ modules })` untouched, so a
 * module built by calling a function slots in without the kernel noticing and without
 * `ModuleContext` growing a field.
 *
 * The three things this file is careful about, all measured rather than assumed:
 *
 *  - `configSchema` runs at step 6 and `composeModules` is SYNCHRONOUS, so it checks
 *    shape and never touches the disk;
 *  - `routes()` runs at step 8, which has NO try/catch anywhere above it — block A ran
 *    this and watched a plain Error there kill the daemon with a raw stack — so it
 *    only composes functions;
 *  - `start()` runs at step 12, after the bind has been verified and INSIDE the
 *    registry's try/catch, so everything that can fail happens there and the worst
 *    outcome is this module disabled with a reason.
 */

import { homedir } from 'node:os'
import { DEFAULT_DRIVER, uploadRoute, type FactotumModule, type ModuleContext, type ModuleRequest, type ModuleResponse, type RouteTable } from '@factotum/core'
import { sessionsConfigSchema, UPLOAD_MAX_BYTES, type SessionsConfig } from './config.ts'
import { createRegistryStore, factotumRootOf, registryFile } from './registry.ts'
import { dictationRoutes } from './dictation/routes.ts'
import { handoffRoutes } from './handoff-routes.ts'
import { stopRoutes } from './stop-routes.ts'
import { createDictation, type DictationState } from './dictation/service.ts'
import { interpretSkillsConfig } from './skills/config.ts'
import { createNotes } from './skills/notes.ts'
import { skillsRoutes } from './skills/routes.ts'
import { interpretVaultConfig, VAULT_DISK } from './vault-config.ts'
import {
  isSiteId,
  parseArchived,
  parseFilesQuery,
  parseIds,
  parseLaunchAgent,
  parseLaunchModel,
  parseLayout,
  parsePin,
  parseProjectPatch,
  parseProjectRequest,
  parseQuery,
  parseSharedRequest,
  parseTitle,
} from './requests.ts'
import type { AgentToolFamily, CreateEngine, LaunchResult, ProjectChange, RequestResult, QuestionsAnswer, SessionEdit, SessionEngine, SettledHow } from './types.ts'

/**
 * The hole.
 *
 * The route table built at step 8 closes over THIS, not over the engine, because at
 * step 8 the engine does not exist yet — and building it there would be building it
 * where the kernel cannot disable anything.
 */
interface EngineHolder {
  engine?: SessionEngine
  /** Filled by start(), like the engine; undefined before, and the routes answer 503 (spec 2026-10-03, D8). */
  dictation?: DictationState
  /** Filled by start(): the owner's note, read on demand (spec 2026-10-03-skills-a-mano, D6). */
  skills?: { readonly read: ReturnType<typeof createNotes>['read'] }
}

const STARTING: ModuleResponse = {
  status: 503,
  body: { error: { code: 'starting', message: 'the session engine is not ready yet' } },
}

function invalid(message: string): ModuleResponse {
  return { status: 400, headers: NO_STORE, body: { error: { code: 'invalid-request', message } } }
}

/**
 * NEVER CACHED: lists, summaries, searches and requests (criterion 40). A stored response would
 * keep titles, paths and message text on the device's disk after the history was deleted.
 */
const NO_STORE: Readonly<Record<string, string>> = { 'cache-control': 'no-store' }

/**
 * A 409 that says WHICH conflict, with the kernel's closed list of codes untouched: `conflict`
 * plus a field, the way `busy` carries `conflict` and `stale` carries `freshness`.
 */
function siteMissing(siteId: string): ModuleResponse {
  return {
    status: 409,
    headers: NO_STORE,
    body: { error: { code: 'conflict', message: `the folder of project "${siteId}" is missing` }, missing: { siteId } },
  }
}

function notFound(message: string): ModuleResponse {
  return { status: 404, headers: NO_STORE, body: { error: { code: 'not-found', message } } }
}

function conflict(message: string, extra: Readonly<Record<string, unknown>> = {}): ModuleResponse {
  return { status: 409, headers: NO_STORE, body: { error: { code: 'conflict', message }, ...extra } }
}

/** Where the CLI calls the questions tool. The session id is in the URL (design D4). */
const MCP_ROUTE = 'POST /mcp/:sessionId'

/**
 * The only JSON-RPC this module knows: answering a failure in a shape the agent reads (design D8).
 * It duplicates a shape the engine also builds — the protocol's, not a rule of factotum's — because
 * this module cannot import the engine's package (CLAUDE.md §1).
 */
function mcpFailure(body: unknown, text: string): ModuleResponse {
  const id = (body as { id?: unknown } | null | undefined)?.id
  // No id: it was a notification, and a notification is never answered.
  if (typeof id !== 'string' && typeof id !== 'number') return { status: 202 }
  return { status: 200, body: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } } }
}

function fromQuestionsAnswer(result: QuestionsAnswer): ModuleResponse {
  switch (result.kind) {
    case 'answered':
      return { status: 200, headers: NO_STORE, body: { answered: true, first: result.first } }
    case 'invalid':
      return invalid(result.reason)
    case 'over':
      return conflict(overMessage(result.how), { how: result.how })
    case 'unknown':
      return notFound('there are no such questions waiting')
  }
}

function overMessage(how: SettledHow): string {
  switch (how) {
    case 'answered':
      return 'these questions were already answered'
    case 'expired':
      return 'too late: these questions expired, and the agent was told nobody answered'
    case 'cancelled':
      return 'these questions were cancelled with their session'
  }
}

function fromEdit(result: SessionEdit): ModuleResponse {
  switch (result.outcome) {
    case 'ok':
      return { status: 200, headers: NO_STORE, body: { summary: result.summary } }
    case 'unknown':
      return notFound('there is no conversation with that id')
    case 'running':
      return conflict('that conversation is running', { running: true })
    case 'invalid':
      return invalid(result.reason)
  }
}

function fromChange(result: ProjectChange): ModuleResponse {
  switch (result.outcome) {
    case 'ok':
      return { status: 200, headers: NO_STORE, body: { removedSessions: result.removedSessions } }
    case 'unknown':
      return notFound('there is no such project')
    case 'conflict':
      return conflict(result.reason)
    case 'invalid':
      return invalid(result.reason)
  }
}

/**
 * A folder request. THE 202 IS BUILT FIELD BY FIELD, never forwarded: whatever the engine returns,
 * only the request id and the deadline leave (criterion 8). The token authorises the approval and
 * travels in the push alone; a response that carried it would hand it to any process that asked.
 */
function fromRequest(result: RequestResult): ModuleResponse {
  switch (result.outcome) {
    case 'requested':
      return { status: 202, headers: NO_STORE, body: { requestId: result.requestId, expiresAt: result.expiresAt } }
    case 'invalid':
      return invalid(result.reason)
    case 'conflict':
      return conflict(result.reason, { request: { conflict: result.conflict } })
  }
}

/** A refusal the owner has to be able to read, turned into a response that carries it. */
function fromLaunch(result: LaunchResult): ModuleResponse {
  switch (result.outcome) {
    case 'started':
      return { status: 200, body: { sessionId: result.sessionId } }
    case 'busy':
      // THE BODY CARRIES THE SESSION ID. Without it the screen can say "busy" and
      // nothing else — it cannot offer to go to the session that has the site, or to
      // cancel it, which is the whole of criterion 17.
      return {
        status: 409,
        body: {
          error: { code: 'conflict', message: 'that site already has a live session' },
          conflict: { sessionId: result.sessionId },
        },
      }
    case 'stale':
      return {
        status: 409,
        body: {
          error: {
            code: 'conflict',
            // A fast-forward that failed is a different thing to fix than a dirty tree (design D5).
            message:
              result.freshness.pullError === undefined
                ? 'that site is not clean or not up to date'
                : 'that site cannot fast-forward to its remote',
          },
          freshness: result.freshness,
        },
      }
    case 'rejected':
      return invalid(result.reason)
    case 'other-driver':
      // A 409: valid, and not possible while this host runs the other CLI (P1). Read-only, like `moved`.
      return conflict(`this conversation runs on ${result.driver}, and this host now runs another engine`, { driver: { name: result.driver } })
    case 'moved':
      // A 409 like a busy site, with where it went: the screen opens «Moved to …» (spec 2026-10-07, D12).
      return {
        status: 409,
        body: { error: { code: 'conflict', message: `this conversation was moved to ${result.to}` }, moved: { to: result.to } },
      }
  }
}

/** The engine's DEFAULT_LINES and MAX_LINES (`services/shape.ts`), declared again: a module cannot import it. */
const SERVICE_LINES = 50
const MAX_SERVICE_LINES = 200

/** `?lines=`: absent is the default, over the ceiling is clipped, anything but a positive integer is a 400. */
function parseServiceLines(raw: string | undefined): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined) return { ok: true, value: SERVICE_LINES }
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1) return { ok: false, message: `lines must be a whole number from 1 to ${MAX_SERVICE_LINES}` }
  return { ok: true, value: Math.min(value, MAX_SERVICE_LINES) }
}

function text(body: unknown, key: string): string | undefined {
  const value = (body as Record<string, unknown> | null | undefined)?.[key]
  return typeof value === 'string' ? value : undefined
}

/**
 * The owner's text becomes an ARGUMENT of `claude`, and Node refuses an argument holding a NUL by
 * THROWING inside `spawn`. By then `launch` has already written a `running` meta, so the NUL would
 * leave a conversation with no process behind it until the next boot reconciles it. Refused here,
 * before the engine sees it.
 */
const HAS_NUL = /\u0000/
const NUL_REFUSED = 'a message cannot contain a NUL character'

function routeTable(holder: EngineHolder, home: string): RouteTable {
  /**
   * Every route funnels through here, so the empty hole is handled in ONE place.
   *
   * It is only reachable before step 13, when the kernel already answers 503 of its
   * own accord (`server.ts:90-92`), and it is handled anyway: failing closed on
   * something that cannot happen costs one branch.
   */
  const withEngine = (
    handler: (engine: SessionEngine, req: ModuleRequest) => Promise<ModuleResponse>,
  ) => async (req: ModuleRequest): Promise<ModuleResponse> => {
    const engine = holder.engine
    if (engine === undefined) return STARTING
    return await handler(engine, req)
  }

  return {
    'GET /setup': withEngine(async (engine) => ({ status: 200, headers: NO_STORE, body: engine.view() })),

    'GET /sessions': withEngine(async (engine, req) => {
      const page = Number.parseInt(req.query['page'] ?? '0', 10)
      const site = req.query['site']
      if (site !== undefined && !isSiteId(site)) return invalid('that is not a project id')
      return {
        status: 200,
        headers: NO_STORE,
        body: await engine.list({ page: Number.isNaN(page) ? 0 : page, site, archived: req.query['archived'] === 'true' }),
      }
    }),

    // --- the history (spec 2026-09-29, D8) ---------------------------------

    'GET /projects': withEngine(async (engine) => ({ status: 200, headers: NO_STORE, body: await engine.projects() })),

    // Titles, projects and the text of the messages, in every conversation of a project that is
    // there, archived included (criteria 25, 38). NEVER CACHED: the snippets are message text.
    'GET /search': withEngine(async (engine, req) => {
      const query = parseQuery(req.query['q'])
      if (!query.ok) return invalid(query.message)
      return { status: 200, headers: NO_STORE, body: { hits: await engine.search(query.value) } }
    }),

    // One conversation with its title, its state and its project's colour (criterion 36). The id is
    // checked by the engine, where the rule for a session id lives (criterion 32).
    'GET /sessions/:id': withEngine(async (engine, req) => {
      const found = await engine.summary(req.params['id'] ?? '')
      switch (found.kind) {
        case 'ok':
          return { status: 200, headers: NO_STORE, body: { summary: found.summary, project: found.project } }
        case 'unknown':
          return notFound('there is no conversation with that id')
        case 'invalid':
          return invalid('that is not a session id')
        case 'site-missing':
          return siteMissing(found.siteId)
      }
    }),

    'POST /sessions/:id/title': withEngine(async (engine, req) => {
      const title = parseTitle(req.body)
      if (!title.ok) return invalid(title.message)
      return fromEdit(await engine.rename(req.params['id'] ?? '', title.value))
    }),

    'POST /sessions/:id/archive': withEngine(async (engine, req) => {
      const archived = parseArchived(req.body)
      if (!archived.ok) return invalid(archived.message)
      return fromEdit(await engine.archive(req.params['id'] ?? '', archived.value))
    }),

    // POST, not DELETE: the contract has no DELETE and one action does not earn a verb. A result per
    // id, in the order asked (criterion 34).
    'POST /sessions/remove': withEngine(async (engine, req) => {
      const ids = parseIds(req.body)
      if (!ids.ok) return invalid(ids.message)
      return { status: 200, headers: NO_STORE, body: { results: await engine.remove(ids.value) } }
    }),

    // --- the projects (spec 2026-09-29, D3, D8) -------------------------------

    // ASKING, NOT ADDING: 202, a request id and a deadline. The approval goes to the owner's phone
    // (criteria 8-10). The body's shape is checked here, before the engine touches the disk (11).
    'POST /projects': withEngine(async (engine, req) => {
      const parsed = parseProjectRequest(req.body, home)
      if (!parsed.ok) return invalid(parsed.message)
      return fromRequest(await engine.requestProject(parsed.value))
    }),

    'GET /projects/requests/:requestId': withEngine(async (engine, req) => {
      const status = await engine.requestStatus(req.params['requestId'] ?? '')
      if (status.status === 'unknown') return notFound('there is no request with that id')
      return { status: 200, headers: NO_STORE, body: status }
    }),

    // Name and colour: nothing an agent can use, so no approval (guardrail 4). Nor does `concurrent`
    // need one: several sessions at once moves no boundary — each still writes only in this project
    // and the shared folders (spec 2026-10-03-varias-sesiones-por-proyecto, criterion 14).
    'POST /projects/:id': withEngine(async (engine, req) => {
      const id = req.params['id']
      if (!isSiteId(id)) return invalid('that is not a project id')
      const patch = parseProjectPatch(req.body)
      if (!patch.ok) return invalid(patch.message)
      return fromChange(await engine.updateProject(id, patch.value))
    }),

    // One pin. The same `fromChange` as a rename: 200, 404 for an unknown project, 409 for the 13th
    // pin. It does not return the list: the client asks GET /skills again (spec 2026-10-03-skills-a-mano, D7).
    'POST /projects/:id/pins': withEngine(async (engine, req) => {
      const id = req.params['id']
      if (!isSiteId(id)) return invalid('that is not a project id')
      const pin = parsePin(req.body)
      if (!pin.ok) return invalid(pin.message)
      return fromChange(await engine.pinProject(id, pin.value.name, pin.value.pinned))
    }),

    // The drawer's order and categories, WHOLE (see `ProjectLayout`). Cosmetic, like a name: no
    // approval. NOT `/projects/layout`: a literal beats a parameter, so a project whose folder is
    // called `layout` could never be renamed again.
    'POST /project-layout': withEngine(async (engine, req) => {
      const layout = parseLayout(req.body)
      if (!layout.ok) return invalid(layout.message)
      return fromChange(await engine.setLayout(layout.value))
    }),

    // Its history goes, its folder never does (guardrail 7). The name typed on the screen is the
    // client's check; this is the daemon's part.
    'POST /projects/:id/remove': withEngine(async (engine, req) => {
      const id = req.params['id']
      if (!isSiteId(id)) return invalid('that is not a project id')
      return fromChange(await engine.removeProject(id))
    }),

    'POST /projects/removed/:siteId/remove': withEngine(async (engine, req) => {
      const siteId = req.params['siteId']
      if (!isSiteId(siteId)) return invalid('that is not a project id')
      return fromChange(await engine.removeHistory(siteId))
    }),

    'POST /shared': withEngine(async (engine, req) => {
      const path = parseSharedRequest(req.body, home)
      if (!path.ok) return invalid(path.message)
      return fromRequest(await engine.requestShared(path.value))
    }),

    'POST /shared/remove': withEngine(async (engine, req) => {
      const path = parseSharedRequest(req.body, home)
      if (!path.ok) return invalid(path.message)
      return fromChange(await engine.removeShared(path.value))
    }),

    // One request BY ITS TOKEN, for the approval panel: the full path, which the push never
    // carries. Authorised like the answer, never a list, NEVER CACHED (criterion 17).
    'GET /grants/:token': withEngine(async (engine, req) => {
      const found = await engine.inspectGrant(req.params['token'] ?? '')
      switch (found.kind) {
        case 'pending':
          return { status: 200, headers: NO_STORE, body: { ...found.request, expiresAt: found.expiresAt } }
        case 'settled':
          return conflict('that request was already answered, or it expired')
        case 'unknown':
          return notFound('there is no request with that token')
      }
    }),

    'POST /grants/:token/answer': withEngine(async (engine, req) => {
      const decision = text(req.body, 'decision')
      if (decision !== 'allow' && decision !== 'deny') return invalid('an answer is `allow` or `deny`')
      const result = await engine.answerGrant(req.params['token'] ?? '', decision)
      switch (result.outcome) {
        case 'unknown':
          return notFound('there is no request with that token')
        case 'expired':
          return conflict('too late: that request expired')
        default:
          return { status: 200, headers: NO_STORE, body: { first: result.first, outcome: result.outcome, reason: result.reason } }
      }
    }),

    'POST /sessions': withEngine(async (engine, req) => {
      const siteId = text(req.body, 'siteId')
      const entryId = text(req.body, 'entryId')
      const body = req.body as { force?: unknown } | null | undefined
      if (siteId === undefined || entryId === undefined) {
        return invalid('a launch needs a siteId and an entryId')
      }
      const prompt = text(req.body, 'text') ?? ''
      if (HAS_NUL.test(prompt)) return invalid(NUL_REFUSED)
      const agent = parseLaunchAgent(req.body)
      if (!agent.ok) return invalid(agent.message)
      const model = parseLaunchModel(req.body)
      if (!model.ok) return invalid(model.message)
      return fromLaunch(
        await engine.launch({
          siteId,
          entryId,
          text: prompt,
          force: body?.force === true,
          // Left out when absent: `agent?: string` does not take an explicit undefined.
          ...(agent.value === undefined ? {} : { agent: agent.value }),
          ...(model.value === undefined ? {} : { model: model.value }),
        }),
      )
    }),

    'GET /sessions/:id/events': withEngine(async (engine, req) => {
      const fromSeq = Number.parseInt(req.query['fromSeq'] ?? '0', 10)
      const result = await engine.read(req.params['id'] ?? '', Number.isNaN(fromSeq) ? 0 : fromSeq)
      if ('kind' in result) return result.kind === 'invalid' ? invalid('that is not a session id') : siteMissing(result.siteId)
      return { status: 200, headers: NO_STORE, body: result }
    }),

    'POST /sessions/:id/reply': withEngine(async (engine, req) => {
      const message = text(req.body, 'text')
      if (message === undefined || message === '') return invalid('a reply needs some text')
      if (HAS_NUL.test(message)) return invalid(NUL_REFUSED)
      // No freshness here: it is checked once, at launch (see `reply` in the engine).
      return fromLaunch(await engine.reply(req.params['id'] ?? '', message))
    }),

    /**
     * The owner's answer to an ask. The TOKEN IS THE AUTHORISATION (spec §5): the kernel's origin
     * check stops someone else's browser, not a process on this machine, and the token is what a
     * process on this machine does not have — it lives in memory and in the encrypted push.
     *
     * Answered twice is 200: a service worker may retry on a bad network, and a notice tapped twice
     * must not paint an error.
     */
    'POST /asks/:askId/answer': withEngine(async (engine, req) => {
      const decision = text(req.body, 'decision')
      if (decision !== 'allow' && decision !== 'deny') return invalid('an answer is `allow` or `deny`')

      const result = await engine.answer(req.params['askId'] ?? '', decision)
      switch (result.kind) {
        // Both 200 — a service worker may retry — but the body says which, so a screen that
        // answers an ask already answered elsewhere does not report "Allowed" (criterion 24).
        case 'answered':
          return { status: 200, body: { answered: true, first: true } }
        case 'already':
          return { status: 200, body: { answered: true, first: false } }
        case 'expired':
          return {
            status: 409,
            body: { error: { code: 'conflict', message: 'too late: that ask expired, and the agent was already told no' } },
          }
        case 'unknown':
          return { status: 404, body: { error: { code: 'not-found', message: 'there is no ask with that token' } } }
      }
    }),

    // One ask BY ITS TOKEN, for the approval panel: the full path and the preview, which the
    // push never carries (spec D8). Authorised exactly like the answer — whoever can read it could
    // already answer it — and never a list. NEVER CACHED: the token is in the URL, and a stored
    // response would keep it, with the path and the preview, on the device's disk.
    'GET /asks/:askId': withEngine(async (engine, req) => {
      const headers = { 'cache-control': 'no-store' }
      const found = await engine.inspect(req.params['askId'] ?? '')
      switch (found.kind) {
        case 'pending':
          return {
            status: 200,
            headers,
            body: {
              sessionId: found.sessionId,
              toolName: found.toolName,
              target: found.target,
              preview: found.preview,
              deadlineAt: found.deadlineAt,
              // A Codex patch (spec 2026-12-15, D5): the other paths, and what happens to `target`.
              ...(found.also === undefined ? {} : { also: found.also }),
              ...(found.op === undefined ? {} : { op: found.op }),
            },
          }
        case 'settled':
          return {
            status: 409,
            headers,
            body: { error: { code: 'conflict', message: 'that ask was already answered, or it expired' } },
          }
        case 'unknown':
          return { status: 404, headers, body: { error: { code: 'not-found', message: 'there is no ask with that token' } } }
      }
    }),

    // --- questions the agent asks (spec 2026-10-01-preguntas-con-opciones, D8) ------

    /**
     * The `ask_owner` tool, for the session in the URL. Called by the CLI, not the client — like the
     * hook, and reachable like it. It opens batches of ITS session and nothing else: answering needs
     * the token, which this route never returns. The protocol and the id are the engine's.
     */
    [MCP_ROUTE]: async (req: ModuleRequest): Promise<ModuleResponse> => {
      const engine = holder.engine
      // Before start(), the same 503 as every route (the hook's too). After it, an engine without the
      // member still owes the CLI an answer the agent can read.
      if (engine === undefined) return STARTING
      // Neutral: the server holds the questions' tool AND the services' (spec 2026-10-02, D13).
      if (engine.mcp === undefined) return mcpFailure(req.body, "factotum's tools are not available here.")
      try {
        const reply = await engine.mcp(req.params['sessionId'] ?? '', req.body)
        return reply.kind === 'accepted' ? { status: 202 } : { status: 200, body: reply.body }
      } catch (error) {
        return mcpFailure(req.body, `factotum could not run the tool (${error instanceof Error ? error.message : String(error)}).`)
      }
    },

    // One batch BY ITS TOKEN, for the sheet. Authorised like the answer, never a list, NEVER CACHED:
    // the token is in the URL. Field by field: whatever else the engine returns does not leave.
    'GET /questions/:token': withEngine(async (engine, req) => {
      if (engine.inspectQuestions === undefined) return STARTING
      const found = await engine.inspectQuestions(req.params['token'] ?? '')
      switch (found.kind) {
        case 'pending':
          return {
            status: 200,
            headers: NO_STORE,
            body: {
              sessionId: found.sessionId,
              siteId: found.siteId,
              id: found.id,
              questions: found.questions,
              task: found.task ?? null,
              deadlineAt: found.deadlineAt,
            },
          }
        case 'over':
          return conflict(overMessage(found.how), { how: found.how })
        case 'unknown':
          return notFound('there are no questions with that token')
      }
    }),

    // The owner's answers. The token is the authorisation, as for an ask; answered twice is a 200.
    'POST /questions/:token/answer': withEngine(async (engine, req) => {
      if (engine.answerQuestions === undefined) return STARTING
      return fromQuestionsAnswer(await engine.answerQuestions(req.params['token'] ?? '', req.body))
    }),

    /**
     * WITHOUT A TOKEN, from a screen (2026-10-02, the owner's call). Answering a question grants
     * nothing — unlike an ask, which grants a write and keeps its token — so a screen on the daemon's
     * own machine, which never holds tokens, may read and answer its session's batches by their public
     * id. The token never leaves through here; the log marks such an answer `via: "screen"`.
     */
    'GET /sessions/:id/questions': withEngine(async (engine, req) => {
      if (engine.sessionQuestions === undefined) return STARTING
      const batches = await engine.sessionQuestions(req.params['id'] ?? '')
      return {
        status: 200,
        headers: NO_STORE,
        body: {
          batches: batches.map((b) => ({ id: b.id, siteId: b.siteId, questions: b.questions, task: b.task ?? null, deadlineAt: b.deadlineAt })),
        },
      }
    }),

    'POST /sessions/:id/questions/:batch/answer': withEngine(async (engine, req) => {
      if (engine.answerSessionQuestions === undefined) return STARTING
      return fromQuestionsAnswer(await engine.answerSessionQuestions(req.params['id'] ?? '', req.params['batch'] ?? '', req.body))
    }),

    // --- background services (spec 2026-10-02-servicios-en-segundo-plano, D13) ------
    //
    // The OWNER's: no running turn needed, unlike the agent's tools (criterion 40). An ended service is
    // answered too (criterion 39); one that never existed in THIS session is a 404 (criterion 8). Neither
    // launches anything: starting a service is the agent's (§2, out). POST for stopping, like cancel.

    'GET /sessions/:id/services/:serviceId/output': withEngine(async (engine, req) => {
      const lines = parseServiceLines(req.query['lines'])
      if (!lines.ok) return invalid(lines.message)
      if (engine.readService === undefined) return STARTING
      const found = await engine.readService(req.params['id'] ?? '', req.params['serviceId'] ?? '', lines.value)
      return found === undefined ? notFound('there is no such service in that session') : { status: 200, headers: NO_STORE, body: found }
    }),

    'POST /sessions/:id/services/:serviceId/stop': withEngine(async (engine, req) => {
      if (engine.stopService === undefined) return STARTING
      const view = await engine.stopService(req.params['id'] ?? '', req.params['serviceId'] ?? '')
      return view === undefined ? notFound('there is no such service in that session') : { status: 200, headers: NO_STORE, body: view }
    }),

    // --- attaching (spec 2026-10-01, D9) ----------------------------------------

    // THE BYTES OF ONE FILE, written by the kernel under `.incoming/` and handed over as a path —
    // this module never sees the stream (ADR-0012). The name travels in the query and is the
    // engine's to sanitise. What the engine does not keep, the kernel deletes.
    'POST /uploads': uploadRoute(
      UPLOAD_MAX_BYTES,
      withEngine(async (engine, req) => {
        if (req.file === undefined) return invalid('this route takes the bytes of one file')
        const name = req.query['name']
        if (name === undefined || name === '') return invalid('an upload needs ?name=')
        // Optional in this module's copy of the engine (design D12); the real one always has it.
        if (engine.upload === undefined) return STARTING
        const result = await engine.upload(req.file, name)
        switch (result.outcome) {
          case 'ok':
            return {
              status: 201,
              headers: NO_STORE,
              body: { uploadId: result.uploadId, name: result.name, path: result.path, bytes: result.bytes, image: result.image },
            }
          case 'invalid':
            return invalid(result.reason)
          case 'off':
            // Valid, and not possible on this host: a 409, not a 501 — 501 means "disabled by config".
            return conflict(result.reason, { uploads: { off: result.reason } })
        }
      }),
    ),

    // A FILE, not JSON: the kernel serves it and decides its headers from its bytes (ADR-0012). Only
    // the form is checked here; whether it exists is the kernel's 404.
    'GET /uploads/:uploadId/:name': withEngine(async (engine, req) => {
      if (engine.openUpload === undefined) return STARTING
      const found = engine.openUpload(req.params['uploadId'] ?? '', req.params['name'] ?? '')
      return found.kind === 'ok' ? { status: 200, file: found.path } : invalid('that is not an upload')
    }),

    // --- references (spec 2026-10-01-referencias-y-tab, D6) -----------------------

    // NAMES AND KINDS in one folder of the project or of a shared folder, for an `@` in the box. The
    // form of `dir` is checked here (D1); the boundary, on the real path, is the engine's (D2). Outside,
    // hidden and absent are one 404, so this cannot be used to ask what lies beyond the boundary.
    'GET /files': withEngine(async (engine, req) => {
      const query = parseFilesQuery(req.query)
      if (!query.ok) return invalid(query.message)
      // Optional in this module's copy of the engine (D12 of 2026-10-01). STARTING carries no headers
      // and every route shares it: NO_STORE is added here, not to the constant (criterion 16).
      if (engine.files === undefined) return { ...STARTING, headers: NO_STORE }
      const result = await engine.files(query.value)
      switch (result.outcome) {
        case 'ok':
          return { status: 200, headers: NO_STORE, body: result.listing }
        case 'unknown':
          return notFound('there is no such project')
        case 'missing':
          return siteMissing(result.siteId)
        case 'outside':
          return notFound('no such folder')
        case 'unreadable':
          return conflict(result.reason, { files: { unreadable: true } })
        case 'timeout':
          // A 409 and not a 503: the kernel's codes are a closed list, and `conflict` is "valid, and
          // cannot be honoured in the current state" (D6).
          return conflict('reading that folder took too long', { files: { timeout: true } })
      }
    }),

    // POST and not DELETE: adding a verb to the contract for one action is exactly the
    // growth it exists to avoid, and cancelling deletes nothing.
    'POST /sessions/:id/cancel': withEngine(async (engine, req) => {
      await engine.cancel(req.params['id'] ?? '')
      return { status: 200, body: { cancelled: true } }
    }),

    /**
     * The gate. Not called by the client — called by the subprocess.
     *
     * THE try/catch IS NOT DEFENSIVE HABIT. Without it an exception leaves through
     * `registry.dispatch` (`registry.ts:255`, which does not catch it) and arrives as
     * `500 module-error` (`server.ts:114-120`) — and a 500 CARRIES NO DECISION. Block A
     * measured what the CLI does with one of those: under `--permission-mode manual` it
     * treats a reply with no decision as "not granted" and blocks the tool, which is
     * the safe outcome but is the CLI's choice and not this project's. With the
     * try/catch, the answer is a 200 that says `deny` for a reason somebody can read.
     */
    'POST /hooks/pre-tool-use': async (req: ModuleRequest): Promise<ModuleResponse> => {
      const engine = holder.engine
      if (engine === undefined) return STARTING
      try {
        return { status: 200, body: await engine.decide(req.body) }
      } catch (error) {
        return {
          status: 200,
          body: {
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'deny',
              permissionDecisionReason: `factotum could not decide: ${
                error instanceof Error ? error.message : String(error)
              }`,
            },
          },
        }
      }
    },

    // The end-of-turn check (spec 2026-11-27-cableado-de-contexto, D6): its own file, like the handoff's.
    ...stopRoutes(() => holder.engine),

    // The handoff (spec 2026-10-07-dos-hosts, D13): its own file, the engine's answers mapped to HTTP.
    ...handoffRoutes(() => holder.engine?.handoff),

    // Dictation (spec 2026-10-03): its own folder, which imports nothing from here (D1).
    ...dictationRoutes(() => holder.dictation),

    // The skills list (spec 2026-10-03-skills-a-mano): the same, plus the engine's two reads.
    ...skillsRoutes(() => {
      const { engine, skills } = holder
      if (engine === undefined || skills === undefined) return undefined
      return { announced: engine.announced, pinnedOf: engine.pinnedOf, notes: skills, usage: engine.usage }
    }),
  }
}

export interface SessionsModuleOptions {
  /**
   * The checkout the daemon runs from. Only the composition root knows it, and a project there or
   * above it is refused (ADR-0011): an agent in it could rewrite the gate for the next start.
   */
  readonly installRoot?: string
  /** `os.homedir()` unless a test says otherwise. */
  readonly home?: string
  /**
   * MCP tools other modules serve on this module's server (spec 2026-10-14-tareas-kanban, D7), handed
   * to the engine as they come. The composition root builds them; this module never names one.
   */
  readonly agentTools?: readonly AgentToolFamily[]
}

export function sessionsModule(
  createEngine: CreateEngine,
  /**
   * Separate from the setup because only the composition root knows it, and does not
   * know it until step 13. A launch that arrives in the window between `boot`
   * returning and this being filled in fails with a message that says so, rather than
   * starting an agent whose gate is unreachable.
   */
  hookUrl: () => string,
  options: SessionsModuleOptions = {},
): FactotumModule<SessionsConfig> {
  const holder: EngineHolder = {}
  const home = options.home ?? homedir()

  return {
    id: 'sessions',

    configSchema: sessionsConfigSchema,

    nav: { label: 'Sessions', icon: 'terminal', order: 0 },

    // Step 8. Composes functions and nothing else: no disk, no validation, nothing
    // that can throw.
    routes: () => routeTable(holder, home),

    // Step 12. The setup crosses WHOLE — nothing is added to it from outside, because
    // the revision that split it in two did not compile.
    start: async (ctx: ModuleContext<SessionsConfig>) => {
      // THE REGISTRY IS BUILT HERE AND HANDED OVER: the one schema of a project is this module's,
      // and the daemon — this — is the only thing that writes it (spec 2026-09-29, D1).
      const registry = createRegistryStore({
        file: registryFile(ctx.stateDir),
        seed: { sites: ctx.config.sites, sharedPaths: ctx.config.sharedPaths },
        now: ctx.now,
      })
      // Never throws, so its place costs nothing: a bad block switches off dictation, not sessions (D3).
      holder.dictation = await createDictation({ raw: ctx.config.dictation, log: ctx.log, timers: ctx.timers })
      // Never throws either: a bad `skills` block switches off the note, not sessions (D5, criterion 16).
      const skillsConfig = interpretSkillsConfig(ctx.config.skills)
      if (skillsConfig.kind === 'invalid') ctx.log.warn(`skills note is off: ${skillsConfig.reason}`)
      holder.skills = createNotes(skillsConfig)
      // Never throws: a bad `vault` switches off the hub pointers and the Stop check (spec 2026-11-27, crit. 21).
      const vault = await interpretVaultConfig(ctx.config.vault, VAULT_DISK)
      if (vault.kind === 'invalid') ctx.log.warn(`hub pointers are off: ${vault.reason}`)
      const engine = await createEngine({
        stateDir: ctx.stateDir,
        registry,
        home,
        factotumRoot: factotumRootOf(ctx.stateDir),
        installRoot: options.installRoot,
        catalog: ctx.config.catalog,
        log: ctx.log,
        now: ctx.now,
        timers: ctx.timers,
        hookUrl,
        notify: ctx.notify,
        titles: ctx.config.titles,
        allowOutside: ctx.config.allowOutside,
        ...(ctx.config.denyCommands === undefined ? {} : { denyCommands: ctx.config.denyCommands }),
        driver: ctx.driver ?? DEFAULT_DRIVER,
        models: ctx.config.models,
        uploadMaxBytes: UPLOAD_MAX_BYTES,
        peers: ctx.peers,
        ...(vault.kind === 'on' ? { vault: { root: vault.root, realRoot: vault.realRoot } } : {}),
        ...(options.agentTools === undefined ? {} : { agentTools: options.agentTools }),
      })
      await engine.reconcile()
      holder.engine = engine

      // Stopping is stopping, with no ceremony around the hole: from the first instant
      // of shutdown `boot.ts` has set ready to false and the kernel answers 503 to
      // everything under /modules, so what this holds is unobservable. An earlier
      // revision claimed emptying it closed a fail-open window; it closed nothing.
      return { stop: () => engine.stop() }
    },
  }
}
