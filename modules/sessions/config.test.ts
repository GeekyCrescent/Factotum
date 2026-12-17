import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionsConfigSchema } from './config.ts'

test('the dictation block passes through WHOLE, uninterpreted, whatever it holds (spec 2026-10-03, D3)', () => {
  const block = { apiKeyFile: 42, vocabularly: ['typo'], anything: { nested: true } }
  const parsed = sessionsConfigSchema.safeParse({ dictation: block })
  assert.equal(parsed.success, true)
  if (parsed.success) assert.deepEqual(parsed.data.dictation, block)
})

test('models: absent is none, a list of label and model passes, a name the CLI could misread is refused', () => {
  assert.deepEqual(sessionsConfigSchema.parse({}).models, [])
  const models = [
    { label: 'Opus', model: 'opus[1m]' },
    { label: 'Fable', model: 'fable' },
  ]
  assert.deepEqual(sessionsConfigSchema.parse({ models }).models, models)
  for (const model of ['', '-x', 'Opus', 'a b']) {
    assert.equal(sessionsConfigSchema.safeParse({ models: [{ label: 'X', model }] }).success, false, model)
  }
  assert.equal(sessionsConfigSchema.safeParse({ models: [{ label: '', model: 'fable' }] }).success, false)
  // Two entries for one model would be two options that do the same thing.
  assert.equal(sessionsConfigSchema.safeParse({ models: [...models, { label: 'Again', model: 'fable' }] }).success, false)
})

test('a fragment without dictation parses as it always did', () => {
  const parsed = sessionsConfigSchema.safeParse({})
  assert.equal(parsed.success, true)
  if (parsed.success) {
    assert.equal(parsed.data.dictation, undefined)
    assert.deepEqual(parsed.data.sites, [])
  }
})

test('sessions.vault passes through WHOLE, uninterpreted: a bad value must not take the module down (spec 2026-11-27, crit. 21)', () => {
  for (const vault of ['/abs/path', 'relative', 42, { root: '/x' }]) {
    const parsed = sessionsConfigSchema.safeParse({ vault })
    assert.equal(parsed.success, true, String(vault))
    if (parsed.success) assert.deepEqual(parsed.data.vault, vault)
  }
  assert.equal(sessionsConfigSchema.parse({}).vault, undefined)
})

test('denyCommands: absent stays absent (the four defaults), [] and a list validate, a blank rule does not (D5b)', () => {
  assert.equal(sessionsConfigSchema.parse({}).denyCommands, undefined)
  assert.deepEqual(sessionsConfigSchema.parse({ denyCommands: [] }).denyCommands, [])
  assert.deepEqual(sessionsConfigSchema.parse({ denyCommands: ['git push -f'] }).denyCommands, ['git push -f'])
  assert.equal(sessionsConfigSchema.safeParse({ denyCommands: [''] }).success, false)
  assert.equal(sessionsConfigSchema.safeParse({ denyCommands: 'git push -f' }).success, false)
})
