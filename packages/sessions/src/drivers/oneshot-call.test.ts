import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DriverChoice, Timers } from '@factotum/core'
import { runOneShotCall } from './oneshot-call.ts'
import type { OneShotInput } from './types.ts'

const FAKE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'fake-codex.mjs')
const CODEX: DriverChoice = { name: 'codex', models: { haiku: 'gpt-5.6-luna' }, efforts: { low: 'low' } }
const timers: Timers = {
  setInterval: (fn, ms) => {
    const h = setInterval(fn, ms)
    h.unref()
    return { [Symbol.dispose]: () => clearInterval(h) }
  },
  setTimeout: (fn, ms) => {
    const h = setTimeout(fn, ms)
    h.unref()
    return { [Symbol.dispose]: () => clearTimeout(h) }
  },
}
const INPUT: OneShotInput = { model: 'haiku', effort: 'low', prompt: '{"items":[]}', promptVia: 'stdin', output: { kind: 'schema', schema: '{"type":"object"}' } }

async function cwd(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'factotum-oneshot-call-'))
}

test('codex: the model mapped, the files written into a folder of its own and removed, the value parsed, the time measured', async () => {
  const dir = await cwd()
  const outcome = await runOneShotCall(CODEX, INPUT, { cwd: dir, timers, timeoutMs: 10_000, bin: FAKE })
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  if (outcome.ok) {
    assert.deepEqual(outcome.value, { items: [] })
    assert.equal(outcome.usage.model, 'gpt-5.6-luna')
    assert.equal(outcome.usage.inputTokens, 4127)
    assert.ok(outcome.usage.ms >= 0)
  }
  const [seen] = (await readFile(join(dir, '.fake-codex.oneshot'), 'utf8').catch(() => '')).split('\n').filter(Boolean)
  // The fake runs IN the call's folder, so its record went with it: the folder is gone, nothing is left.
  assert.equal(seen, undefined)
  // Only Codex's own home stays (block I: fixed, cleaned daily); the call's folder is gone.
  assert.deepEqual(await readdir(dir), ['codex-home'])
})

test('codex: what the CLI saw — the instructions and the schema — was written into the call’s own folder', async () => {
  const dir = await cwd()
  const log = join(await cwd(), 'seen.jsonl')
  process.env['FAKE_CODEX_LOG'] = log
  try {
    const outcome = await runOneShotCall(CODEX, INPUT, { cwd: dir, timers, timeoutMs: 10_000, bin: FAKE })
    assert.equal(outcome.ok, true)
  } finally {
    delete process.env['FAKE_CODEX_LOG']
  }
  const seen = JSON.parse((await readFile(log, 'utf8')).trim()) as { instructions: string; schema: string; cwd: string }
  assert.match(seen.instructions, /Answer only with the JSON/)
  assert.equal(seen.schema, '{"type":"object"}')
  assert.ok(seen.cwd.includes(`${dir.split('/').pop()}/oneshot-`), seen.cwd)
  assert.deepEqual(await readdir(dir), ['codex-home'], 'the call’s folder removed after; Codex’s home stays')
})

test('codex: an alias with no mapping never reaches the CLI; a limit pauses (kind limit), in our words', async () => {
  const dir = await cwd()
  const unmapped = await runOneShotCall(CODEX, { ...INPUT, model: 'opus[1m]' }, { cwd: dir, timers, timeoutMs: 10_000, bin: FAKE })
  assert.deepEqual(unmapped, { ok: false, kind: 'failed', reason: 'opus[1m] has no equivalent in driver.models for codex' })
  const limited = await runOneShotCall(CODEX, { ...INPUT, prompt: 'limit' }, { cwd: dir, timers, timeoutMs: 10_000, bin: FAKE })
  assert.deepEqual(limited, { ok: false, kind: 'limit', reason: 'codex hit its usage limit' })
})

test('claude has no classify here: its packages keep reading its JSON themselves (a programming error to ask)', async () => {
  await assert.rejects(runOneShotCall({ name: 'claude' }, INPUT, { cwd: await cwd(), timers, timeoutMs: 1000 }), /read by their own package/)
})

test('a failure tells the LOG what Codex said, cut and cleaned; the reason stays ours', async () => {
  const warns: string[] = []
  const log = { info: () => undefined, warn: (m: string) => void warns.push(m), error: () => undefined }
  const limited = await runOneShotCall(CODEX, { ...INPUT, prompt: 'limit' }, { cwd: await cwd(), timers, timeoutMs: 10_000, bin: FAKE, log })
  assert.equal(limited.ok ? '' : limited.reason, 'codex hit its usage limit')
  assert.equal(warns.length, 1)
  assert.match(warns[0]!, /codex one-shot call failed \(codex hit its usage limit\): You've hit your usage limit\./)
})

test('block I1: a Codex one-shot call runs with a CODEX_HOME of its own, the owner’s login linked, not their AGENTS.md', async () => {
  // Arrange: the owner's home, with a login and the rules a one-shot call must not load.
  const owner = await mkdtemp(join(tmpdir(), 'fx-owner-codex-'))
  await writeFile(join(owner, 'auth.json'), '{"synthetic":true}', { mode: 0o600 })
  await writeFile(join(owner, 'AGENTS.md'), 'rules')
  const dir = await cwd()
  const log = join(await cwd(), 'seen.jsonl')
  const before = process.env['CODEX_HOME']
  process.env['CODEX_HOME'] = owner
  process.env['FAKE_CODEX_LOG'] = log
  try {
    // Act
    const outcome = await runOneShotCall(CODEX, INPUT, { cwd: dir, timers, timeoutMs: 10_000, bin: FAKE })

    // Assert
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    const [seen] = (await readFile(log, 'utf8')).split('\n').filter(Boolean)
    const codexHome = (JSON.parse(seen!) as { codexHome: string | null }).codexHome
    assert.ok(codexHome !== null && codexHome !== owner, `the call ran with ${String(codexHome)}`)
    assert.equal(await readlink(join(codexHome, 'auth.json')), join(owner, 'auth.json'))
    await assert.rejects(readFile(join(codexHome, 'AGENTS.md')))
  } finally {
    delete process.env['FAKE_CODEX_LOG']
    if (before === undefined) delete process.env['CODEX_HOME']
    else process.env['CODEX_HOME'] = before
  }
})

test('block I1: when the home cannot be used (a real auth.json in it), the call does NOT run — never with the owner’s home', async () => {
  const owner = await mkdtemp(join(tmpdir(), 'fx-owner-codex-'))
  await writeFile(join(owner, 'auth.json'), '{"synthetic":true}', { mode: 0o600 })
  const firstLog = join(await cwd(), 'first.jsonl')
  const log = join(await cwd(), 'seen.jsonl')
  // ONE module folder for both calls: its home is `<cwd>/codex-home`.
  const run = await cwd()
  const warned: string[] = []
  const before = process.env['CODEX_HOME']
  process.env['CODEX_HOME'] = owner
  let home = ''
  try {
    // A first call, to learn the home; then a REAL file where the link was.
    process.env['FAKE_CODEX_LOG'] = firstLog
    assert.equal((await runOneShotCall(CODEX, INPUT, { cwd: run, timers, timeoutMs: 10_000, bin: FAKE })).ok, true)
    home = (JSON.parse((await readFile(firstLog, 'utf8')).trim()) as { codexHome: string }).codexHome
    assert.equal(home, join(run, 'codex-home'), 'the home is inside the module’s folder, not in tmp')
    await rm(join(home, 'auth.json'))
    await writeFile(join(home, 'auth.json'), '{"refreshed":true}')

    process.env['FAKE_CODEX_LOG'] = log
    const outcome = await runOneShotCall(CODEX, INPUT, {
      cwd: run,
      timers,
      timeoutMs: 10_000,
      bin: FAKE,
      log: { info: () => undefined, warn: (message: string) => warned.push(message), error: () => undefined } as never,
    })

    assert.deepEqual(outcome.ok ? 'ran' : [outcome.kind, /is a file, not the link/.test(outcome.reason)], ['failed', true])
    await assert.rejects(readFile(log, 'utf8'), 'the CLI was never spawned')
    assert.ok(warned.some((message) => message.includes('not started')), warned.join('\n'))
    assert.equal(await readFile(join(home, 'auth.json'), 'utf8'), '{"refreshed":true}', 'and the file is left as it was')
  } finally {
    // The file out, so the driver's home is usable again by whatever runs after in this process.
    if (home !== '') await rm(join(home, 'auth.json'), { force: true })
    delete process.env['FAKE_CODEX_LOG']
    if (before === undefined) delete process.env['CODEX_HOME']
    else process.env['CODEX_HOME'] = before
  }
})
