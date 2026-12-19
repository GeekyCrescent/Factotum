/**
 * The command Codex runs as a hook (spec 2026-12-15-codex-como-motor, D5; measured in tasks §M A3–A6).
 *
 *   node gate-bridge.js pre    → PreToolUse: POST the payload to the daemon's gate, translate its answer
 *   node gate-bridge.js stop   → Stop: the end-of-turn check
 *
 * Codex only runs `command` hooks, so this carries the payload to the daemon (`FACTOTUM_DAEMON_URL`) as
 * `{ driver: 'codex', sessionId: $FACTOTUM_SESSION_ID, raw }`. The command line is FIXED: its trust hash
 * depends only on the definition (A6), and what varies reaches it through the environment Codex hands
 * down from `codex exec` (A3).
 *
 * PreToolUse — what Codex accepts, measured (A5):
 * - allow → exit 0 and WRITE NOTHING. Codex refuses `permissionDecision: "allow"` as an unsupported value
 *   and treats it as a failed hook, which `onFailure="block"` turns into a block.
 * - deny → exit 0 with `{"hookSpecificOutput":{…"permissionDecision":"deny","permissionDecisionReason":…}}`,
 *   the reason never empty (an empty one is invalid too).
 * - ANY failure (no daemon, timeout, a bad answer, an exception) → exit 2 with the reason on stderr. Exit 2
 *   WITHOUT stderr is let through by Codex; the handler's `onFailure="block"` closes the rest.
 * The one case `onFailure` cannot close is exit 0 with stdout that is not JSON (read as «no decision» →
 * allow). So stdout is written ONCE, at the very end, a whole `JSON.stringify` or nothing.
 *
 * Stop — the OPPOSITE failure policy: «blocking» there means «do not end the turn», so a dead daemon must
 * let every turn end. 10 s of its own (Codex gives it 15), and any failure → exit 0 with nothing. Only the
 * daemon's «send it back» writes `{"decision":"block","reason":…}` (A4: the model carries on).
 *
 * No imports but Node's own: it runs as its own process, from `dist/`, outside the daemon.
 */

/** The daemon's own wait for the owner is `W − 60 s`; this gives up `W − 30 s`, before Codex's `W` (D5). */
const PRE_TIMEOUT_MS = (3600 - 30) * 1000
const STOP_TIMEOUT_MS = 10_000
/** A patch of a few files is KBs; past this it is not a payload this bridge forwards. */
const MAX_STDIN_BYTES = 8 * 1024 * 1024
const PRE_PATH = '/modules/sessions/hooks/pre-tool-use'
const STOP_PATH = '/modules/sessions/hooks/stop'

type Mode = 'pre' | 'stop'

class Refusal extends Error {}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length
    if (size > MAX_STDIN_BYTES) throw new Refusal(`the hook payload is over ${MAX_STDIN_BYTES} bytes`)
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function ask(mode: Mode): Promise<unknown> {
  const base = process.env['FACTOTUM_DAEMON_URL']
  const sessionId = process.env['FACTOTUM_SESSION_ID']
  if (base === undefined || base === '' || sessionId === undefined || sessionId === '') {
    throw new Refusal('factotum’s gate bridge has no FACTOTUM_DAEMON_URL or FACTOTUM_SESSION_ID')
  }
  const raw = JSON.parse(await readStdin()) as unknown
  const response = await fetch(`${base.replace(/\/+$/, '')}${mode === 'pre' ? PRE_PATH : STOP_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ driver: 'codex', sessionId, raw }),
    signal: AbortSignal.timeout(mode === 'pre' ? PRE_TIMEOUT_MS : STOP_TIMEOUT_MS),
  })
  if (response.status !== 200) throw new Refusal(`factotum’s gate answered ${response.status}`)
  return (await response.json()) as unknown
}

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

/** The daemon's answer, as what Codex accepts: `undefined` to allow, the deny object, or a throw. */
function preOutput(answer: unknown): object | undefined {
  const output = recordOf(recordOf(answer)?.['hookSpecificOutput'])
  const decision = output?.['permissionDecision']
  const reason = output?.['permissionDecisionReason']
  if (decision === 'allow') return undefined
  if (decision === 'deny') {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: typeof reason === 'string' && reason.trim() !== '' ? reason : 'denied by factotum',
      },
    }
  }
  throw new Refusal('factotum’s gate gave an answer that is neither allow nor deny')
}

function stopOutput(answer: unknown): object | undefined {
  const record = recordOf(answer)
  const reason = record?.['reason']
  return record?.['decision'] === 'block' && typeof reason === 'string' && reason.trim() !== '' ? { decision: 'block', reason } : undefined
}

async function main(): Promise<number> {
  const mode = process.argv[2]
  if (mode !== 'pre' && mode !== 'stop') {
    process.stderr.write('factotum’s gate bridge: the mode is pre or stop\n')
    return 2
  }
  let output: object | undefined
  try {
    const answer = await ask(mode)
    output = mode === 'pre' ? preOutput(answer) : stopOutput(answer)
  } catch (error) {
    if (mode === 'stop') return 0
    const why = error instanceof Refusal ? error.message : `factotum’s gate could not be reached (${error instanceof Error ? error.name : 'error'})`
    process.stderr.write(`${why}\n`)
    return 2
  }
  // THE ONE WRITE: a whole JSON document or nothing, last.
  if (output !== undefined) process.stdout.write(JSON.stringify(output))
  return 0
}

main().then(
  (code) => {
    process.exitCode = code
  },
  () => {
    // Nothing reaches here (main catches), but a bridge that crashed must still block a PreToolUse.
    if (process.argv[2] === 'stop') return
    process.stderr.write('factotum’s gate bridge failed\n')
    process.exitCode = 2
  },
)
