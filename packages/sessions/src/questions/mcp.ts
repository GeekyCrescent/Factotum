/**
 * The MCP server factotum serves over the sessions module's route: `ask_owner` (spec
 * 2026-10-01-preguntas-con-opciones, D3) and the background services' tools, which arrive as DATA (spec
 * 2026-10-02-servicios-en-segundo-plano, D7) — this file does not import `services/`, and `services/tools.ts`
 * imports `toolText` from here, so there is no cycle. Three JSON-RPC messages and nothing else: no SDK, no new
 * dependency — the predecessor (Jarvis) measured that `initialize`, `tools/list` and `tools/call` are all
 * the CLI needs to call a tool.
 *
 * NO HEARTBEAT, AND THAT IS A MEASUREMENT, NOT AN OVERSIGHT. With CLI 2.1.231 a held call died after
 * ~295 s of silence whatever the server's `timeout` said, and only bytes on the wire kept it alive —
 * which here would need the kernel, because a module answers whole (ADR-0012). From 2.1.286 the CLI
 * computes the idle ceiling as max(default, server.timeout), so the `timeout` in `config.ts` lifts both:
 * a call held 2 400 s without a byte arrived (requirements §0.2, tasks A2). If a held question ever
 * dies at five minutes again with nothing touched here, the CLI has split the two ceilings again.
 *
 * NEVER THROWS FOR THE AGENT'S SAKE. A malformed batch comes back as a tool result with `isError`, the
 * one channel the agent reads and can correct; a transport error tells it nothing to fix.
 *
 * FAMILIES FROM OUTSIDE (spec 2026-10-14-tareas-kanban, D7) are the «second consumer» ADR-0013 waited
 * for: another module's tools — the task board's `create_task` — mounted on this same server as DATA,
 * like the services'. Each family is read on EVERY `tools/list`, so one filled late lists late; a name
 * that would shadow `ask_owner`, a service or an earlier family is ignored, with one warning.
 *
 * Nothing in `modules/` imports this (CLAUDE.md §1): the engine calls it from its `mcp` member.
 */

import type { McpReply } from '../types.ts'
import type { BatchOutcome } from './batches.ts'
import {
  MAX_DESCRIPTION_CHARS,
  MAX_LABEL_CHARS,
  MAX_OPTIONS,
  MAX_QUESTION_CHARS,
  MAX_QUESTIONS,
  MIN_OPTIONS,
  type Question,
} from './shape.ts'

export const SERVER_NAME = 'factotum'
export const TOOL_NAME = 'ask_owner'
/** What the agent, the stream and the gate call it. */
export const QUALIFIED_TOOL = `mcp__${SERVER_NAME}__${TOOL_NAME}`

/** Claude Code cuts a server's instructions past this many characters; the test keeps them under it. */
export const MAX_INSTRUCTIONS_CHARS = 4096

/**
 * The server's `instructions`, which Claude Code puts in the session's system prompt. A tool's
 * description says HOW; this says WHEN, triggers first. `create_task` is named although another module
 * serves it: it is listed only while `tasks` is on, and the line says so.
 */
const INSTRUCTIONS = [
  'Factotum is the app that launched this session. The owner usually follows it from their phone, not a terminal.',
  `- ${TOOL_NAME}: when you need a decision from the owner, ask it here with options instead of in plain text.`,
  '- start_service: for anything that must outlive your turn (a dev server, a long copy). Background shells ' +
    '(run_in_background) and background subagents die when the turn ends; run subagents in the foreground.',
  '- create_task, when listed: whenever work for the owner comes up that this session will not finish ' +
    '(a follow-up, a check only they can do, a deadline, "remind me"), add it to their board. It lands in ' +
    'Triage for them to accept, so add it without asking and mention it in your reply. Give it `remindAt` when ' +
    'they ask to be told at a time, and `alarm: true` only when they explicitly ask for it to ring ("wake me up", ' +
    '"I cannot miss this"), never on your own; it rings only once they accept the card.',
].join('\n')

/** What a client that names no version is told. */
const DEFAULT_PROTOCOL = '2025-06-18'

/** The tests import these instead of copying the sentences (criterion 9). */
export const UNREACHABLE = 'The owner cannot be reached right now; ask in plain text instead.'
export const NOT_RUNNING = 'This session is not running in factotum.'
/** Measured with three models before it was written down (requirements §0.4, tasks A5): none went on. */
export const EXPIRED_TEXT =
  'Nobody answered within the window. There is NO decision. Do not assume an answer and do not continue the task: ' +
  'end your turn now with a one-line note that the questions went unanswered. The owner will write when they are back.'
export const CANCELLED_TEXT = 'The session was cancelled while the questions were open. There is no decision.'
export const SHUTDOWN_TEXT = 'Factotum stopped while the questions were open. There is no decision.'

/**
 * What a RELEASED ask answers at once (spec 2026-12-15-codex-como-motor, D5c): not an error, and an order.
 * Measured (§M A7b): without «do not wait» the model made a wait of its own before closing the turn.
 */
export const RELEASED_TEXT =
  'Question sent to the owner; they have not answered yet. End your turn NOW: do not wait and do not call any other tool. ' +
  'Their answer will reach you in a new message.'

/** The line a released ask adds to the server's instructions, and to Codex's first-turn instructions. */
export const RELEASE_INSTRUCTION = `- ${TOOL_NAME} returns at once with Codex: after asking, end your turn without waiting or calling other tools; the answer comes as the next message.`

/** How the owner's answer opens the turn that carries it (D5c). */
export const ANSWER_PREFIX = `The owner answered your ${TOOL_NAME} question:`

export interface ToolResult {
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  readonly isError?: true
}

/** A tool as `tools/list` describes it. */
export interface McpTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: unknown
}

/** A family of tools from outside, as this server sees it: the engine has already added the guard. */
export interface McpExtraFamily {
  readonly tools: () => readonly McpTool[]
  readonly call: (input: { sessionId: string; toolUseId: string | undefined; name: string; raw: unknown }) => Promise<ToolResult>
}

export interface McpDeps {
  /** Opens the batch, tells the owner and HOLDS until it settles. The engine's; never on the facade. */
  readonly askOwner: (input: { sessionId: string; toolUseId: string | undefined; raw: unknown }) => Promise<ToolResult>
  /** The services' tools, listed after `ask_owner`, and the one function that runs any of them. */
  readonly services: {
    readonly tools: readonly McpTool[]
    readonly call: (input: { sessionId: string; toolUseId: string | undefined; name: string; raw: unknown }) => Promise<ToolResult>
  }
  /** Families of tools from outside (D7), listed after the services. */
  readonly extra?: readonly McpExtraFamily[]
  /** Where a clashing name is reported, once per name. */
  readonly warn?: (message: string) => void
  /** `release` (Codex, D5c): the instructions say `ask_owner` returns at once. Absent: `hold`, as before. */
  readonly asks?: 'hold' | 'release'
}

/**
 * The limits go in the schema AS WELL AS in `shape.ts`, and that is not duplication for its own sake:
 * this is the only thing the agent reads before calling. A limit that lives only in the validator is
 * found by failing; one in the tool's schema is respected the first time (the predecessor's lesson).
 */
const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_QUESTIONS,
      description: `1 to ${MAX_QUESTIONS} decisions. More than that is a form, not a decision.`,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', maxLength: MAX_QUESTION_CHARS, description: 'The question, in one line.' },
          multiple: { type: 'boolean', description: 'true if the owner may pick several options. Default false.' },
          options: {
            type: 'array',
            minItems: MIN_OPTIONS,
            maxItems: MAX_OPTIONS,
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', maxLength: MAX_LABEL_CHARS, description: 'Short, tappable text.' },
                description: {
                  type: 'string',
                  maxLength: MAX_DESCRIPTION_CHARS,
                  description: 'What choosing it implies. Optional; shown in grey under the label.',
                },
              },
              required: ['label'],
            },
          },
        },
        required: ['text', 'options'],
      },
    },
  },
  required: ['questions'],
} as const

const TOOL: McpTool = {
  name: TOOL_NAME,
  description:
    'Ask the owner one or more decisions with options they can tap, instead of asking in plain text. ' +
    'The call is HELD until they answer from their phone. Each question also takes a free-text answer. ' +
    'Unanswered questions come back with "unanswered": true — that means they did NOT choose; never fill it in.',
  inputSchema: INPUT_SCHEMA,
}

export function toolText(text: string, isError: boolean): ToolResult {
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true as const } : {}) }
}

/**
 * What the agent gets back for a settled batch. LABELS, NOT IDS: the agent never wrote the ids. Every
 * entry carries exactly one of three keys and none changes type — `chosen` is a list even with one.
 */
export function resultFor(outcome: BatchOutcome, questions: readonly Question[]): ToolResult {
  switch (outcome.kind) {
    case 'expired':
      return toolText(EXPIRED_TEXT, true)
    case 'cancelled':
      return toolText(CANCELLED_TEXT, true)
    case 'shutdown':
      return toolText(SHUTDOWN_TEXT, true)
    case 'answered': {
      const answers = questions.map((question) => {
        const answer = outcome.answers.find((a) => a.question === question.id)
        if (answer === undefined || answer.kind === 'none') return { question: question.text, unanswered: true }
        if (answer.kind === 'text') return { question: question.text, text: answer.text }
        const labels = answer.options.map((id) => question.options.find((o) => o.id === id)?.label ?? id)
        return { question: question.text, chosen: labels }
      })
      return toolText(JSON.stringify({ answers }), false)
    }
  }
}

type RpcId = string | number

function result(id: RpcId | null, value: unknown): McpReply {
  return { kind: 'body', body: { jsonrpc: '2.0', id, result: value } }
}

function failure(id: RpcId | null, code: number, message: string): McpReply {
  return { kind: 'body', body: { jsonrpc: '2.0', id, error: { code, message } } }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

/** Names already reported as clashing: one warning per name for the life of the process. */
const warned = new Set<string>()
/** Not a tool name (a name cannot hold a space): the key of the one warning about a throwing family. */
const THROWING = ' throwing family'

/**
 * The families' tools as listed now, each with the family that runs it. A family whose `tools()` throws
 * lists nothing; a name already taken — by `ask_owner`, a service or an earlier family — is skipped.
 */
function extraTools(deps: McpDeps): readonly { readonly tool: McpTool; readonly family: McpExtraFamily }[] {
  const taken = new Set<string>([TOOL_NAME, ...deps.services.tools.map((tool) => tool.name)])
  const listed: { tool: McpTool; family: McpExtraFamily }[] = []
  for (const family of deps.extra ?? []) {
    let tools: readonly McpTool[]
    try {
      tools = family.tools()
    } catch {
      // Listed as nothing, and said once: a family that vanishes in silence is a bug nobody sees.
      if (!warned.has(THROWING)) {
        warned.add(THROWING)
        deps.warn?.('a tool family failed to list its tools; it lists nothing')
      }
      continue
    }
    for (const tool of tools) {
      if (taken.has(tool.name)) {
        if (!warned.has(tool.name)) {
          warned.add(tool.name)
          deps.warn?.(`a tool family tried to list "${tool.name}", which is already taken; it is ignored`)
        }
        continue
      }
      taken.add(tool.name)
      listed.push({ tool, family })
    }
  }
  return listed
}

/** One JSON-RPC message from the CLI, for the session named in the URL. */
export async function handleMcp(deps: McpDeps, sessionId: string, message: unknown): Promise<McpReply> {
  const rpc = record(message)
  if (rpc === undefined) return failure(null, -32600, 'not a JSON-RPC message')

  // No id is a notification (`notifications/initialized` and friends): accepted, never answered.
  const id = rpc.id
  if (typeof id !== 'string' && typeof id !== 'number') return { kind: 'accepted' }

  const params = record(rpc.params)
  switch (rpc.method) {
    case 'initialize': {
      const asked = params?.protocolVersion
      return result(id, {
        protocolVersion: typeof asked === 'string' ? asked : DEFAULT_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: '0.0.0' },
        instructions: deps.asks === 'release' ? `${INSTRUCTIONS}\n${RELEASE_INSTRUCTION}` : INSTRUCTIONS,
      })
    }
    case 'ping':
      return result(id, {})
    case 'tools/list':
      return result(id, { tools: [TOOL, ...deps.services.tools, ...extraTools(deps).map((entry) => entry.tool)] })
    case 'tools/call': {
      const name = params?.name
      const isAsk = name === TOOL_NAME
      const isService = deps.services.tools.some((tool) => tool.name === name)
      const family = isAsk || isService ? undefined : extraTools(deps).find((entry) => entry.tool.name === name)?.family
      if (!isAsk && !isService && family === undefined) {
        return failure(id, -32602, `this session has no tool called ${String(name)}`)
      }
      const rawId = record(params?._meta)?.['claudecode/toolUseId']
      const toolUseId = typeof rawId === 'string' ? rawId : undefined
      try {
        return result(
          id,
          isAsk
            ? await deps.askOwner({ sessionId, toolUseId, raw: params?.arguments })
            : family !== undefined
              ? await family.call({ sessionId, toolUseId, name: String(name), raw: params?.arguments })
              : await deps.services.call({ sessionId, toolUseId, name: String(name), raw: params?.arguments }),
        )
      } catch (error) {
        const why = error instanceof Error ? error.message : 'unknown error'
        // A failed service tool must not tell the agent to ask in plain text (guardrail 9 of 2026-10-02).
        const text = isAsk ? `factotum could not ask the owner (${why}); ask in plain text instead.` : `factotum could not run ${String(name)} (${why}).`
        return result(id, toolText(text, true))
      }
    }
    default:
      // `server/discover` included: the CLI sends it and does not need it (requirements §0.1).
      return failure(id, -32601, `method not implemented: ${String(rpc.method)}`)
  }
}
