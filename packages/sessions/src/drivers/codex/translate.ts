/**
 * `codex exec --json` in, the same `EventInput`s as Claude's out (spec 2026-12-15-codex-como-motor, D4,
 * measured in tasks §M A1, A2, A7b). One translator per process, like `StreamTranslator`.
 *
 * | Codex                                         | factotum                                   |
 * |-----------------------------------------------|--------------------------------------------|
 * | `thread.started.thread_id`                    | `threadId()` (once)                        |
 * | `agent_message` (commentary or final_answer)  | `message` assistant                        |
 * | `command_execution`                           | `tool` + `result` named `Bash`             |
 * | `file_change` (`changes: [{ path, kind }]`)   | `tool` + `result` named `apply_patch`      |
 * | `mcp_tool_call`                               | `tool` + `result` named `mcp__<s>__<t>`    |
 * | `web_search`                                  | `tool` named `web_search`, with its query  |
 * | `turn.completed`                              | `state: finished`; the usage, per turn     |
 * | `turn.failed`, top-level `error`              | `state: failed` with Codex's message       |
 * | an `item` of type `error`                     | NOTHING: a warning (model switched…), A1   |
 *
 * It REDACTS like Claude's: identity in (`redactInput`), payloads clipped, a failure kept. The questions
 * tool and `start_service` are dropped, call and result: the daemon records those itself.
 *
 * USAGE IS THE TURN'S. On a resume `turn.completed.usage` is the THREAD's running total (A7b), so the
 * translator starts from the total the thread had and reports the difference. It is not an event: the
 * log has no usage kind, and the engine keeps it in `meta.json` (`threadUsage`).
 */

import { clip, MAX_ERROR_CHARS, MAX_MESSAGE_CHARS, MAX_SUMMARY_CHARS, redactInput } from '../../parse.ts'
import { QUALIFIED_TOOL } from '../../questions/mcp.ts'
import { QUALIFIED_OUTPUT, QUALIFIED_START, SERVICE_OUTPUT_SUMMARY } from '../../services/shape.ts'
import type { EventInput } from '../../types.ts'
import type { TokenCount } from '../../store.ts'
import type { Translator, TurnUsage } from '../types.ts'

/** This turn alone, and the thread's running total as Codex reported it (the next turn's start). */
export type CodexUsage = TurnUsage

/** The names the gate and the log already know for Codex's tools. */
export const BASH = 'Bash'
export const APPLY_PATCH = 'apply_patch'
export const WEB_SEARCH = 'web_search'

type Item = Readonly<Record<string, unknown>> & { readonly id?: unknown; readonly type?: unknown }

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/**
 * The command inside Codex's `/bin/zsh -lc '…'` (or `"…"`), the way the gate sees it (A4: the hook gets it
 * without the wrapper). Anything that is not exactly that shape comes back as it came. Pure.
 */
export function unwrapShell(command: string): string {
  const match = /^\/bin\/(?:zsh|bash|sh) -lc (['"])([\s\S]*)\1$/.exec(command)
  if (match === null) return command
  const [, quote, body = ''] = match
  if (quote === "'") {
    // Single quotes cannot hold one; the shell closes, escapes and reopens: '\''.
    const parts = body.split(`'\\''`)
    return parts.some((part) => part.includes("'")) ? command : parts.join("'")
  }
  return body.replace(/\\(["\\$`])/g, '$1')
}

function textOf(result: unknown): string {
  const content = recordOf(result)?.content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      const text = recordOf(block)?.text
      return typeof text === 'string' ? text : ''
    })
    .join('\n')
}

function tokens(usage: unknown): TokenCount {
  const record = recordOf(usage) ?? {}
  return { input: count(record.input_tokens), cached: count(record.cached_input_tokens), output: count(record.output_tokens) }
}

function minus(total: TokenCount, before: TokenCount | undefined): TokenCount {
  // No previous total, or a total that went DOWN (a thread that started over): the whole is this turn's.
  if (before === undefined || total.input < before.input || total.output < before.output) return total
  return { input: total.input - before.input, cached: Math.max(0, total.cached - before.cached), output: total.output - before.output }
}

export class CodexTranslator implements Translator {
  #thread: string | undefined
  #usage: CodexUsage | undefined
  readonly #previous: TokenCount | undefined
  /** Items already announced by `item.started`, so `item.completed` adds only the result. */
  readonly #started = new Set<string>()
  /** Calls whose tool AND result stay out of the log (the questions tool, start_service). */
  readonly #dropped = new Set<string>()
  /** Subagents spawned this turn and not yet closed (G1b): Codex says when one starts, not when it ends. */
  readonly #subagents = new Set<string>()
  #anonymous = 0

  constructor(previous?: TokenCount) {
    this.#previous = previous
  }

  threadId(): string | undefined {
    return this.#thread
  }

  /** The last turn's usage, once `turn.completed` arrived. */
  usage(): CodexUsage | undefined {
    return this.#usage
  }

  push(line: unknown): readonly EventInput[] {
    const record = recordOf(line)
    if (record === undefined) return []
    switch (record.type) {
      case 'thread.started':
        if (this.#thread === undefined && typeof record.thread_id === 'string') this.#thread = record.thread_id
        return []
      case 'item.started':
        return this.#item(recordOf(record.item), false)
      case 'item.completed':
        return this.#item(recordOf(record.item), true)
      case 'turn.completed': {
        const thread = tokens(record.usage)
        this.#usage = { turn: minus(thread, this.#previous), thread }
        return [...this.#closeSubagents(true), { kind: 'state', state: 'finished', reason: undefined }]
      }
      case 'turn.failed':
        return [...this.#closeSubagents(false), failed(recordOf(record.error)?.message)]
      case 'error':
        return [...this.#closeSubagents(false), failed(record.message)]
      default:
        // `turn.started`, reasoning, and whatever the CLI adds next: nothing.
        return []
    }
  }

  #item(item: Item | undefined, completed: boolean): readonly EventInput[] {
    if (item === undefined) return []
    // An item without an id gets one of its own, never a shared '': one dropped call must not hide the next.
    const id = typeof item.id === 'string' && item.id !== '' ? item.id : `anonymous-${(this.#anonymous += 1)}`
    switch (item.type) {
      case 'agent_message':
        return completed && typeof item.text === 'string' && item.text.trim() !== ''
          ? [{ kind: 'message', role: 'assistant', text: clip(item.text, MAX_MESSAGE_CHARS) }]
          : []
      case 'command_execution': {
        const command = typeof item.command === 'string' ? unwrapShell(item.command) : ''
        const output = typeof item.aggregated_output === 'string' ? item.aggregated_output : ''
        const ok = item.exit_code === 0
        return this.#call(id, completed, BASH, { command }, () => ({ ok, summary: clip(output, ok ? MAX_SUMMARY_CHARS : MAX_ERROR_CHARS) }))
      }
      case 'file_change': {
        const changes = Array.isArray(item.changes) ? item.changes.map((change) => ({ path: recordOf(change)?.path, kind: recordOf(change)?.kind })) : []
        const ok = item.status === 'completed'
        return this.#call(id, completed, APPLY_PATCH, { changes }, () => ({ ok, summary: ok ? `${changes.length} file(s)` : String(item.status) }))
      }
      case 'mcp_tool_call':
        return this.#mcp(id, item, completed)
      case 'collab_tool_call':
        return completed ? this.#collab(item) : []
      case 'web_search':
        // The started item carries an empty query: only the completed one says what was searched.
        return completed ? [{ kind: 'tool', name: WEB_SEARCH, input: redactInput({ query: typeof item.query === 'string' ? item.query : '' }) }] : []
      default:
        // `error` items are warnings (A1), `reasoning` is not the owner's: nothing.
        return []
    }
  }

  /**
   * Codex's own subagents (G1b, measured): `spawn_agent` names the new thread in `receiver_thread_ids` and
   * carries no task text (`prompt: null`); nothing says when one ends. So a spawn opens one per receiver, and
   * the end of the turn closes whatever is still open. Their tool calls went through the gate (measured: the
   * hook saw a subagent's `Bash` and its deny held).
   */
  #collab(item: Item): readonly EventInput[] {
    if (item.tool !== 'spawn_agent' || !Array.isArray(item.receiver_thread_ids)) return []
    const events: EventInput[] = []
    for (const id of item.receiver_thread_ids) {
      if (typeof id !== 'string' || this.#subagents.has(id)) continue
      this.#subagents.add(id)
      events.push({ kind: 'subagent', phase: 'started', task: id, agent: 'codex subagent', description: '', background: false })
    }
    return events
  }

  #closeSubagents(ok: boolean): readonly EventInput[] {
    const events: EventInput[] = [...this.#subagents].map((task) => ({ kind: 'subagent', phase: 'ended', task, ok, status: ok ? 'completed' : 'failed', summary: '' }))
    this.#subagents.clear()
    return events
  }

  #mcp(id: string, item: Item, completed: boolean): readonly EventInput[] {
    const name = `mcp__${String(item.server)}__${String(item.tool)}`
    if (name === QUALIFIED_TOOL || name === QUALIFIED_START) {
      this.#dropped.add(id)
      return []
    }
    const error = recordOf(item.error)?.message
    const ok = item.status === 'completed' && error === undefined
    return this.#call(id, completed, name, item.arguments, () => {
      // A service's output is the disk's, never the log's (spec 2026-10-02, criterion 30).
      if (name === QUALIFIED_OUTPUT) return { ok, summary: SERVICE_OUTPUT_SUMMARY }
      const text = ok ? textOf(item.result) : typeof error === 'string' ? error : String(item.status)
      return { ok, summary: clip(text, ok ? MAX_SUMMARY_CHARS : MAX_ERROR_CHARS) }
    })
  }

  /** A call: the tool once (at `item.started`, or at `completed` when nothing started it), then its result. */
  #call(id: string, completed: boolean, name: string, input: unknown, result: () => { ok: boolean; summary: string }): readonly EventInput[] {
    if (this.#dropped.has(id)) return []
    const events: EventInput[] = []
    if (!this.#started.has(id)) {
      this.#started.add(id)
      events.push({ kind: 'tool', name, input: redactInput(input) })
    }
    if (completed) {
      this.#started.delete(id)
      const { ok, summary } = result()
      events.push({ kind: 'result', name, ok, summary })
    }
    return events
  }
}

function failed(message: unknown): EventInput {
  return { kind: 'state', state: 'failed', reason: typeof message === 'string' && message !== '' ? clip(message, MAX_ERROR_CHARS) : 'codex failed' }
}
