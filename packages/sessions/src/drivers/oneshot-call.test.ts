import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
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
  assert.deepEqual(await readdir(dir), [])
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
  assert.deepEqual(await readdir(dir), [], 'and removed after')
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
