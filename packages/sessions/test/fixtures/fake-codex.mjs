#!/usr/bin/env node
/**
 * A stand-in for `codex exec --json …`, so a Codex turn runs in a test without quota (spec
 * 2026-12-15-codex-como-motor, D). It answers with the lines measured in tasks §M A1/A2/A7b:
 *
 * - `thread.started` with a NEW UUID on a first turn, and THE SAME id on `exec resume <id>`;
 * - one `agent_message` echoing stdin;
 * - `turn.completed` whose usage is the thread's RUNNING total (100 input per turn so far).
 *
 * Every call appends `{ argv, stdin, env }` to `.fake-codex.calls` in its cwd (the project), one JSON
 * line, so a test reads what reached the CLI. A prompt of `fail` ends in `turn.failed`; `nologin`
 * exits 1 with Codex's own stderr and nothing on stdout, as A1 measured. `linger` keeps the turn
 * alive until the test drops `.fake-codex.go` in the cwd.
 */
import { appendFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const args = process.argv.slice(2)

// `app-server` (block I2): `skills/list` answered with FAKE_CODEX_SKILLS (a JSON list of names); without it, an
// error, so a test sees the fallback to disk. Serves until killed, as the real one does until stdin closes.
if (args[0] === 'app-server') {
  const { createInterface } = await import('node:readline')
  createInterface({ input: process.stdin }).on('line', (line) => {
    const message = JSON.parse(line)
    if (message.id === 1) process.stdout.write(`${JSON.stringify({ id: 1, result: {} })}\n`)
    if (message.id !== 2) return
    const names = process.env.FAKE_CODEX_SKILLS
    const answer =
      names === undefined
        ? { id: 2, error: { code: -32601, message: 'fake: no skills' } }
        : { id: 2, result: { data: [{ cwd: process.cwd(), skills: JSON.parse(names).map((name) => ({ name, enabled: true, scope: 'user' })), errors: [] }] } }
    process.stdout.write(`${JSON.stringify(answer)}\n`)
  })
}
let stdin = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => (stdin += chunk))
process.stdin.on('end', () => {
  if (args[0] === 'app-server') return
  const calls = '.fake-codex.calls'
  const before = existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean).length : 0
  appendFileSync(
    calls,
    `${JSON.stringify({ argv: args, stdin, env: { FACTOTUM_SESSION_ID: process.env.FACTOTUM_SESSION_ID, FACTOTUM_DAEMON_URL: process.env.FACTOTUM_DAEMON_URL } })}\n`,
  )
  if (stdin === 'nologin') {
    process.stderr.write('Error: Not logged in. Run `codex login` or set CODEX_API_KEY.\n')
    process.exit(1)
  }
  // A ONE-SHOT call (`--ephemeral`): the answer IS stdin, and what the call's files held is recorded.
  if (args.includes('--ephemeral')) {
    const fileArg = (prefix) => args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length).replace(/^"|"$/g, '')
    const instructions = fileArg('model_instructions_file=')
    const schemaAt = args[args.indexOf('--output-schema') + 1]
    appendFileSync(
      process.env.FAKE_CODEX_LOG ?? '.fake-codex.oneshot',
      `${JSON.stringify({ instructions: instructions && existsSync(instructions) ? readFileSync(instructions, 'utf8') : null, schema: args.includes('--output-schema') && existsSync(schemaAt) ? readFileSync(schemaAt, 'utf8') : null, cwd: process.cwd(), codexHome: process.env.CODEX_HOME ?? null })}\n`,
    )
    if (stdin === 'limit') {
      process.stdout.write(`${JSON.stringify({ type: 'turn.failed', error: { message: "You've hit your usage limit." } })}\n`)
      process.exit(1)
    }
    process.stdout.write(`${JSON.stringify({ type: 'item.completed', item: { id: 'a', type: 'agent_message', text: process.env.FAKE_CODEX_ANSWER ?? stdin, phase: 'final_answer' } })}\n`)
    process.stdout.write(`${JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 4127, cached_input_tokens: 3000, output_tokens: 12 } })}\n`)
    return
  }
  const resume = args[0] === 'exec' && args[1] === 'resume'
  const thread = resume ? args[2] : randomUUID()
  const turns = before + 1
  const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`)
  say({ type: 'thread.started', thread_id: thread })
  say({ type: 'turn.started' })
  if (stdin === 'fail') {
    say({ type: 'turn.failed', error: { message: 'The model is not supported.' } })
    process.exit(1)
  }
  say({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: `echo: ${stdin}`, phase: 'final_answer' } })
  const end = () => say({ type: 'turn.completed', usage: { input_tokens: 100 * turns, cached_input_tokens: 50 * turns, output_tokens: 10 * turns } })
  if (stdin !== 'linger') return end()
  // `linger`: the turn stays alive until the test drops `.fake-codex.go` in the cwd (10 s at most).
  const deadline = Date.now() + 10_000
  const poll = setInterval(() => {
    if (!existsSync('.fake-codex.go') && Date.now() < deadline) return
    clearInterval(poll)
    if (existsSync('.fake-codex.go')) unlinkSync('.fake-codex.go')
    end()
  }, 20)
})
