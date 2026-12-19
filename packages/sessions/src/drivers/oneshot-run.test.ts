import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Timers } from '@factotum/core'
import { runOneShot, startOneShot, type OneShotRunOptions } from './oneshot-run.ts'
import type { OneShotSpec } from './types.ts'

const timers: Timers = {
  setInterval: (fn, ms) => {
    const handle = setInterval(fn, ms)
    handle.unref()
    return { [Symbol.dispose]: () => clearInterval(handle) }
  },
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms)
    handle.unref()
    return { [Symbol.dispose]: () => clearTimeout(handle) }
  },
}

async function base(overrides: Partial<OneShotRunOptions> = {}): Promise<OneShotRunOptions> {
  return {
    bin: process.execPath,
    cwd: await mkdtemp(join(tmpdir(), 'factotum-oneshot-')),
    timers,
    timeoutMs: 10_000,
    stdoutMax: 1024,
    stderr: 'drop',
    ...overrides,
  }
}

/** A spec whose CLI is `node -e <script>`. */
function nodeSpec(script: string, stdin?: string, files: OneShotSpec['files'] = []): OneShotSpec {
  return { files, args: (dir) => ['-e', script, dir], stdin }
}

test('no files: the call runs in the given cwd and nothing is created there', async () => {
  const opts = await base()
  const outcome = await runOneShot(nodeSpec('process.stdout.write(process.cwd())'), opts)
  assert.equal(outcome.code, 0)
  assert.equal(outcome.started, true)
  assert.match(outcome.stdout, new RegExp(`${opts.cwd.split('/').pop()}$`))
  assert.deepEqual(await readdir(opts.cwd), [])
})

test('with files: written into a temporary folder under cwd, args get it, the call runs in it, and it is removed', async () => {
  const opts = await base()
  const script = "const fs = require('node:fs'); process.stdout.write(fs.readFileSync(process.argv[1] + '/schema.json', 'utf8') + '@' + process.cwd())"
  const outcome = await runOneShot(nodeSpec(script, undefined, [{ name: 'schema.json', content: '{"a":1}' }]), opts)
  assert.equal(outcome.code, 0, outcome.stderr)
  const [content, cwd] = outcome.stdout.split('@')
  assert.equal(content, '{"a":1}')
  assert.ok(cwd!.includes('oneshot-'), cwd)
  assert.deepEqual(await readdir(opts.cwd), [], 'the temporary folder is gone')
})

test('the temporary folder is removed even when the spawn fails', async () => {
  const opts = await base({ bin: '/nonexistent/cli' })
  const outcome = await runOneShot(nodeSpec('', undefined, [{ name: 'x.md', content: 'x' }]), opts)
  assert.match(outcome.spawnError?.message ?? '', /ENOENT/)
  assert.deepEqual(await readdir(opts.cwd), [])
})

test('a file name that is not a plain name is refused before anything is written or spawned', async () => {
  const opts = await base()
  for (const name of ['../escape.md', 'a/b.md', '', '.', '..']) {
    const outcome = await runOneShot(nodeSpec('', undefined, [{ name, content: 'x' }]), opts)
    assert.equal(outcome.started, false, name)
    assert.match(outcome.spawnError?.message ?? '', /not a plain file name/, name)
  }
  assert.deepEqual(await readdir(opts.cwd), [])
})

test('stdin: written and closed when given; ignored (closed) when absent', async () => {
  const echo = "let s = ''; process.stdin.on('data', (c) => (s += c)); process.stdin.on('end', () => process.stdout.write('[' + s + ']'))"
  assert.equal((await runOneShot(nodeSpec(echo, 'hello'), await base())).stdout, '[hello]')
  assert.equal((await runOneShot(nodeSpec(echo), await base())).stdout, '[]')
})

test('stdout past its cap is dropped and said (truncated)', async () => {
  const outcome = await runOneShot(nodeSpec("process.stdout.write('x'.repeat(200000))"), await base({ stdoutMax: 10 }))
  assert.equal(outcome.truncated, true)
  assert.ok(outcome.stdout.length < 200000)
})

test('stderr: head keeps the start, tail keeps the end, drop keeps nothing', async () => {
  const script = "process.stderr.write('A'.repeat(100)); setTimeout(() => process.stderr.write('Z'.repeat(100)), 50)"
  const head = await runOneShot(nodeSpec(script), await base({ stderr: { keep: 'head', max: 50 } }))
  assert.ok(head.stderr.startsWith('A'))
  assert.equal(head.stderr.includes('Z'), false)
  const tail = await runOneShot(nodeSpec(script), await base({ stderr: { keep: 'tail', max: 50 } }))
  assert.equal(tail.stderr, 'Z'.repeat(50))
  assert.equal((await runOneShot(nodeSpec(script), await base())).stderr, '')
})

test('an aborted signal never spawns; aborting mid-run kills it and says aborted', async () => {
  const done = new AbortController()
  done.abort()
  const never = await runOneShot(nodeSpec("process.stdout.write('ran')"), { ...(await base()), signal: done.signal })
  assert.deepEqual([never.started, never.aborted, never.stdout], [false, true, ''])

  const live = new AbortController()
  const pending = runOneShot(nodeSpec('setInterval(() => {}, 1000)'), { ...(await base()), signal: live.signal })
  setTimeout(() => live.abort(), 100)
  const outcome = await pending
  assert.deepEqual([outcome.started, outcome.aborted, outcome.timedOut], [true, true, false])
})

test('startOneShot throws SYNCHRONOUSLY when spawn does (a NUL in an argument), so its caller decides', async () => {
  const opts = await base()
  assert.throws(() => startOneShot({ files: [], args: () => ['a\u0000b'], stdin: undefined }, opts))
})

test('startOneShot refuses a spec with files: those need runOneShot’s folder', async () => {
  const opts = await base()
  assert.throws(() => startOneShot(nodeSpec('', undefined, [{ name: 'x', content: '' }]), opts), /runOneShot/)
})

test('a timeout with no kill grace sends SIGTERM only, and says timedOut', async () => {
  const outcome = await runOneShot(nodeSpec('setInterval(() => {}, 1000)'), await base({ timeoutMs: 100 }))
  assert.deepEqual([outcome.timedOut, outcome.aborted], [true, false])
})

test('kill() after the run settled does nothing: no signal to a pid that may be reused, no aborted', async () => {
  const run = startOneShot({ files: [], args: () => ['-e', ''], stdin: undefined }, await base())
  const outcome = await run.done
  assert.doesNotThrow(() => run.kill())
  assert.equal(outcome.aborted, false)
})

test('a spec’s env reaches the child on top of the daemon’s; without one the child gets the daemon’s as is', async () => {
  const script = 'process.stdout.write(`${process.env.FX_ONESHOT_PROBE ?? "none"}|${process.env.PATH ? "path" : "nopath"}`)'
  const withEnv = await runOneShot({ ...nodeSpec(script), env: { FX_ONESHOT_PROBE: 'own' } }, await base())
  assert.equal(withEnv.stdout, 'own|path')
  const without = await runOneShot(nodeSpec(script), await base())
  assert.equal(without.stdout, 'none|path')
})
