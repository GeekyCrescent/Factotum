import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildArgs } from './run.ts'

const base = { sessionId: 'sid-1', input: 'do the thing', settingsPath: '/state/settings.json', mcpConfigPath: '/state/mcp.json', model: undefined, contextPath: undefined }

function argsFor(invoke: Parameters<typeof buildArgs>[0]['invoke'], resume: boolean): readonly string[] {
  return buildArgs({ ...base, invoke, resume })
}

/** The prompt is the argument right after `-p`. */
function promptOf(args: readonly string[]): string {
  return args[args.indexOf('-p') + 1] ?? ''
}

// ---------------------------------------------------------------------------
// The flags
// ---------------------------------------------------------------------------

test('a first turn identifies itself with --session-id', () => {
  const args = argsFor({ kind: 'none' }, false)
  assert.equal(args[args.indexOf('--session-id') + 1], 'sid-1')
  assert.equal(args.includes('--resume'), false)
})

test('a later turn uses --resume with the SAME id', () => {
  // Measured against the real CLI in block A: it does not fork the id on resume, so
  // the hook payload still says who is calling and criterion 6 survives turn two.
  const args = argsFor({ kind: 'none' }, true)
  assert.equal(args[args.indexOf('--resume') + 1], 'sid-1')
  assert.equal(args.includes('--session-id'), false)
})

test('the output is stream-json, with --verbose, which the CLI requires alongside it', () => {
  const args = argsFor({ kind: 'none' }, false)
  assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json')
  assert.equal(args.includes('--verbose'), true)
})

test('the permission mode is manual and the settings file is passed', () => {
  const args = argsFor({ kind: 'none' }, false)
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'manual')
  assert.equal(args[args.indexOf('--settings') + 1], '/state/settings.json')
})

test('setting sources are user AND project, on the first turn and on every resume (spec 2026-11-27, crit. 3)', () => {
  // `user` brings the owner's skills; `project` brings the repo's CLAUDE.md and its skills. `local`
  // stays out on purpose: settings.local.json carries personal permissions (requirements §7).
  for (const resume of [false, true]) {
    const args = argsFor({ kind: 'none' }, resume)
    assert.equal(args[args.indexOf('--setting-sources') + 1], 'user,project')
  }
})

test('the argv is EXACTLY this, so nothing can be slipped in unnoticed', () => {
  // Criterion 3 at the one place that could plausibly want a flag that skips
  // permissions. Asserted as an exact list rather than by scanning for the forbidden
  // names, for two reasons: the criterion is a grep over this directory and a grep
  // with exceptions is a grep that gets argued about, and an exact list catches
  // ANYTHING new — including whatever the next such flag ends up being called.
  assert.deepEqual(argsFor({ kind: 'none' }, false), [
    '-p',
    'do the thing',
    '--session-id',
    'sid-1',
    '--output-format',
    'stream-json',
    '--verbose',
    '--setting-sources',
    'user,project',
    '--permission-mode',
    'manual',
    '--settings',
    '/state/settings.json',
    '--mcp-config',
    '/state/mcp.json',
  ])
})

test('the MCP config is passed, and NEVER --strict-mcp-config, so the owner’s own servers still arrive', () => {
  // Criterion 3 of spec 2026-10-01-preguntas-con-opciones. `--strict-mcp-config` would drop every
  // server the owner configured, silently: the session would only have factotum's.
  for (const resume of [false, true]) {
    const args = argsFor({ kind: 'none' }, resume)
    assert.equal(args[args.indexOf('--mcp-config') + 1], '/state/mcp.json')
    assert.equal(args.includes('--strict-mcp-config'), false)
  }
})

test('and on a resume the only difference is how the session is named', () => {
  const first = argsFor({ kind: 'none' }, false)
  const later = argsFor({ kind: 'none' }, true)
  assert.equal(later.length, first.length)
  assert.deepEqual(
    later.filter((_, i) => i !== later.indexOf('--resume')),
    first.filter((_, i) => i !== first.indexOf('--session-id')),
  )
})

// ---------------------------------------------------------------------------
// The three kinds
// ---------------------------------------------------------------------------

test('kind `none` sends the owner’s text through untouched', () => {
  assert.equal(promptOf(argsFor({ kind: 'none' }, false)), 'do the thing')
})

test('kind `command` prepends the slash command on the FIRST turn', () => {
  assert.equal(promptOf(argsFor({ kind: 'command', name: 'code-review' }, false)), '/code-review do the thing')
})

test('kind `subagent` passes --agent and leaves the text alone', () => {
  const args = argsFor({ kind: 'subagent', name: 'ecc:planner' }, false)
  assert.equal(args[args.indexOf('--agent') + 1], 'ecc:planner')
  assert.equal(promptOf(args), 'do the thing')
})

// ---------------------------------------------------------------------------
// THE BRANCH THIS FILE EXISTS FOR
// ---------------------------------------------------------------------------

test('RESUMING A COMMAND DOES NOT PREPEND IT AGAIN', () => {
  // The predecessor paid for this one in session 019fee20: three conversational
  // turns became three invocations of the same skill, each treating the owner's
  // reply as a brand new brief. On a later turn the text goes through as written.
  assert.equal(promptOf(argsFor({ kind: 'command', name: 'code-review' }, true)), 'do the thing')
})

test('resuming a subagent does not re-pass --agent either', () => {
  // The thread already knows which agent it is. Passing it again is at best noise.
  const args = argsFor({ kind: 'subagent', name: 'ecc:planner' }, true)
  assert.equal(args.includes('--agent'), false)
  assert.equal(promptOf(args), 'do the thing')
})

test('so a follow-up can itself start with a slash command, and the CLI honours it', () => {
  // A consequence of the same branch: with the text going through untouched, the
  // owner can chain `/another-command ...` with the previous turn's context intact.
  const args = buildArgs({ ...base, input: '/summarise it', invoke: { kind: 'command', name: 'code-review' }, resume: true })
  assert.equal(promptOf(args), '/summarise it')
})

test('an empty follow-up to a command does not become a bare slash', () => {
  const args = buildArgs({ ...base, input: '', invoke: { kind: 'command', name: 'x' }, resume: false })
  assert.equal(promptOf(args), '/x')
})

// ---------------------------------------------------------------------------
// The model chosen at launch
// ---------------------------------------------------------------------------

test('no model chosen passes no --model, so the CLI falls back to the owner’s settings', () => {
  for (const resume of [false, true]) assert.equal(argsFor({ kind: 'none' }, resume).includes('--model'), false)
})

test('A CHOSEN MODEL IS PASSED ON EVERY TURN, the resume included', () => {
  // Unlike `--agent`: with `-p`, a resume without `--model` goes back to the settings' model,
  // so a conversation launched on Fable would answer its second turn on Opus.
  for (const resume of [false, true]) {
    const args = buildArgs({ ...base, model: 'fable', invoke: { kind: 'none' }, resume })
    assert.equal(args[args.indexOf('--model') + 1], 'fable')
  }
})

test('the model rides along with --agent on a first turn', () => {
  const args = buildArgs({ ...base, model: 'opus[1m]', invoke: { kind: 'subagent', name: 'ecc:planner' }, resume: false })
  assert.equal(args[args.indexOf('--model') + 1], 'opus[1m]')
  assert.equal(args[args.indexOf('--agent') + 1], 'ecc:planner')
})

// ---------------------------------------------------------------------------
// The hub pointers (spec 2026-11-27-cableado-de-contexto, D4; crit. 8)
// ---------------------------------------------------------------------------

test('a first turn with a context file appends it to the system prompt', () => {
  const args = buildArgs({ ...base, contextPath: '/state/context.md', invoke: { kind: 'none' }, resume: false })
  assert.equal(args[args.indexOf('--append-system-prompt-file') + 1], '/state/context.md')
  assert.equal(args.filter((arg) => arg === '--append-system-prompt-file').length, 1)
})

test('a resume NEVER appends it, even when it is given: the CLI keeps the first turn\'s system prompt (crit. 8)', () => {
  // Measured (tasks §M A3): the text of the first turn is still seen after two resumes without it.
  const args = buildArgs({ ...base, contextPath: '/state/context.md', invoke: { kind: 'none' }, resume: true })
  assert.equal(args.includes('--append-system-prompt-file'), false)
  assert.equal(args.includes('/state/context.md'), false)
})

test('without a context file there is no flag, on any turn', () => {
  for (const resume of [false, true]) {
    assert.equal(argsFor({ kind: 'none' }, resume).includes('--append-system-prompt-file'), false)
  }
})
