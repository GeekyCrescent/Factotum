import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EventInput } from '../../types.ts'
import { CodexTranslator, unwrapShell } from './translate.ts'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')

function lines(file: string): unknown[] {
  return readFileSync(join(FIXTURES, file), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as unknown)
}

/** A fixture with several runs back to back, split at each `thread.started`: one translator per process. */
function runs(file: string): unknown[][] {
  const out: unknown[][] = []
  for (const line of lines(file)) {
    if ((line as { type?: unknown }).type === 'thread.started' || out.length === 0) out.push([])
    out[out.length - 1]!.push(line)
  }
  return out
}

function translate(run: readonly unknown[], translator = new CodexTranslator()): EventInput[] {
  return run.flatMap((line) => [...translator.push(line)])
}

test('a turn that reads, edits and runs: messages, the shell as Bash with its result, then finished', () => {
  const [first] = runs('exec-0.177.4.jsonl')
  const translator = new CodexTranslator()
  const events = translate(first!, translator)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['message', 'tool', 'result', 'message', 'state'],
  )
  assert.deepEqual(events[1], {
    kind: 'tool',
    name: 'Bash',
    input: { command: "head -n 1 leer.txt && printf '%s' 'editado por codex' > editar.txt && ls -1" },
  })
  assert.equal(events[2]?.kind === 'result' && events[2].ok, true)
  assert.deepEqual(events[4], { kind: 'state', state: 'finished', reason: undefined })
  assert.equal(translator.threadId(), '01a27be0-b999-7ef1-812d-97c7acd0bb7c')
})

test('apply_patch: one tool with the paths and kinds, then its result; MCP as mcp__server__tool, a failure kept', () => {
  const events = translate(lines('exec-0.177.4-patch-mcp.jsonl'))
  const patch = events.find((e) => e.kind === 'tool' && e.name === 'apply_patch')
  assert.deepEqual(patch?.kind === 'tool' && patch.input, {
    changes: [
      { path: '/private/tmp/codex-probe/repo/editar.txt', kind: 'update' },
      { path: '/private/tmp/codex-probe/repo/leer.txt', kind: 'delete' },
      { path: '/private/tmp/codex-probe/repo/nuevo.txt', kind: 'add' },
    ],
  })
  const mcp = events.filter((e) => (e.kind === 'tool' || e.kind === 'result') && e.name === 'mcp__probe__probe_write')
  assert.deepEqual(mcp.map((e) => e.kind), ['tool', 'result'])
  const failed = mcp[1]
  assert.equal(failed?.kind === 'result' && failed.ok, false)
  assert.match(failed?.kind === 'result' ? failed.summary : '', /Transport closed/)
  // `item.started` then `item.completed` is ONE tool, never two.
  assert.equal(events.filter((e) => e.kind === 'tool').length, 4)
})

test('a web search is a tool with its query, from the completed item (the started one has none)', () => {
  const events = runs('exec-0.177.4.jsonl').flatMap((run) => translate(run))
  const search = events.find((e) => e.kind === 'tool' && e.name === 'web_search')
  assert.match(search?.kind === 'tool' ? String((search.input as { query?: unknown }).query) : '', /Codex CLI/)
})

test('a bad model: the item error is a warning and says nothing; turn.failed is the failure with its message', () => {
  const events = translate(lines('exec-0.177.4-bad-model.jsonl'))
  const states = events.filter((e) => e.kind === 'state')
  assert.ok(states.length >= 1)
  for (const state of states) {
    assert.equal(state.kind === 'state' && state.state, 'failed')
    assert.match(state.kind === 'state' ? (state.reason ?? '') : '', /gpt-no-existe-9.*not supported/)
  }
  assert.equal(events.some((e) => e.kind === 'message'), false, 'the model-metadata warning is not a message')
})

test('the questions tool and start_service are the daemon’s to record: their calls and results are dropped', () => {
  const call = (tool: string, status: string) => ({
    type: status === 'in_progress' ? 'item.started' : 'item.completed',
    item: { id: `i-${tool}`, type: 'mcp_tool_call', server: 'factotum', tool, arguments: {}, result: null, error: null, status },
  })
  const events = translate([call('ask_owner', 'in_progress'), call('ask_owner', 'completed'), call('start_service', 'completed')])
  assert.deepEqual(events, [])
  // The service OUTPUT tool is kept, with a fixed summary (criterion 30 of spec 2026-10-02).
  const output = translate([call('service_output', 'completed')])
  assert.equal(output[1]?.kind === 'result' && output[1].summary.length > 0, true)
})

test('usage: the first turn is its total; a resume subtracts what the thread had already used (A7b)', () => {
  const first = new CodexTranslator()
  translate([{ type: 'turn.completed', usage: { input_tokens: 22985, cached_input_tokens: 9472, output_tokens: 40 } }], first)
  assert.deepEqual(first.usage(), {
    turn: { input: 22985, cached: 9472, output: 40 },
    thread: { input: 22985, cached: 9472, output: 40 },
  })

  const resumed = new CodexTranslator({ input: 22985, cached: 9472, output: 40 })
  translate([{ type: 'turn.completed', usage: { input_tokens: 45987, cached_input_tokens: 32454, output_tokens: 75 } }], resumed)
  assert.deepEqual(resumed.usage()?.turn, { input: 23002, cached: 22982, output: 35 })
  assert.deepEqual(resumed.usage()?.thread, { input: 45987, cached: 32454, output: 75 })

  // A total under the previous one (a thread that was reset) is taken as the turn's own, never negative.
  const reset = new CodexTranslator({ input: 50000, cached: 0, output: 0 })
  translate([{ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 5 } }], reset)
  assert.deepEqual(reset.usage()?.turn, { input: 1000, cached: 0, output: 5 })
  assert.equal(new CodexTranslator().usage(), undefined)
})

test('every fixture translates whole, line by line, without throwing; garbage lines are nothing', () => {
  for (const file of readdirSync(FIXTURES).filter((f) => f.startsWith('exec-') || f.startsWith('oneshot-'))) {
    for (const run of runs(file)) assert.doesNotThrow(() => translate(run), file)
  }
  assert.deepEqual(translate([null, 3, 'x', { type: 'item.completed' }, { type: 'item.completed', item: null }, { type: 'nope' }]), [])
})

test('unwrapShell: the inner command of zsh/bash -lc in either quoting; anything else as it came', () => {
  assert.equal(unwrapShell(`/bin/zsh -lc 'echo hola'`), 'echo hola')
  assert.equal(unwrapShell(`/bin/zsh -lc 'echo it'\\''s'`), "echo it's")
  assert.equal(unwrapShell(`/bin/bash -lc "printf '%s' \\"a\\" > b"`), `printf '%s' "a" > b`)
  assert.equal(unwrapShell('git status'), 'git status')
  assert.equal(unwrapShell(`/bin/zsh -lc 'unterminated`), `/bin/zsh -lc 'unterminated`)
})

test('subagents (G1b): a spawn_agent opens one per receiver; the end of the turn closes what is still open', () => {
  const events = translate(lines('exec-0.177.4-subagent.jsonl'))
  const subagents = events.filter((e) => e.kind === 'subagent')
  assert.deepEqual(subagents, [
    { kind: 'subagent', phase: 'started', task: '01a2869b-ab95-78f2-ac35-d4e97d413733', agent: 'codex subagent', description: '', background: false },
    { kind: 'subagent', phase: 'ended', task: '01a2869b-ab95-78f2-ac35-d4e97d413733', ok: true, status: 'completed', summary: '' },
  ])
  // Closed BEFORE the turn's own state, so the screen never shows a subagent outliving its turn.
  const kinds = events.map((e) => e.kind)
  assert.ok(kinds.lastIndexOf('subagent') < kinds.lastIndexOf('state'))
  // The collaboration calls are not tools of their own in the log.
  assert.equal(events.some((e) => e.kind === 'tool' && /spawn|wait/.test(e.name)), false)
})

test('subagents: a failed turn closes them as not ok', () => {
  const t = new CodexTranslator()
  t.push({ type: 'item.completed', item: { id: 'c', type: 'collab_tool_call', tool: 'spawn_agent', receiver_thread_ids: ['s1'], status: 'completed' } })
  const closing = t.push({ type: 'turn.failed', error: { message: 'boom' } })
  assert.deepEqual(closing[0], { kind: 'subagent', phase: 'ended', task: 's1', ok: false, status: 'failed', summary: '' })
})
