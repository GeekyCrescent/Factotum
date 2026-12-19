import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DriverChoice } from '@factotum/core'
import { checkModels, CLAUDE_ALIASES, resolveEffort, resolveModel } from './models.ts'

const CLAUDE: DriverChoice = { name: 'claude' }
const CODEX: DriverChoice = {
  name: 'codex',
  models: { haiku: 'gpt-5.6-luna', sonnet: 'gpt-6.1-sol', 'opus[1m]': 'gpt-6.3-astra' },
  efforts: { low: 'low', high: 'xhigh' },
}

test('resolveModel with Claude is the identity, whatever the name and whatever the map', () => {
  for (const name of ['haiku', 'opus[1m]', 'fable', 'claude-sonnet-5-5', 'gpt-6.1-sol']) {
    assert.deepEqual(resolveModel(CLAUDE, name), { ok: true, model: name })
  }
  // A map on a claude choice is ignored, not applied.
  assert.deepEqual(resolveModel({ name: 'claude', models: { haiku: 'gpt-5.6-luna' } }, 'haiku'), { ok: true, model: 'haiku' })
})

test('resolveModel with Codex: a mapped alias becomes its Codex name', () => {
  assert.deepEqual(resolveModel(CODEX, 'haiku'), { ok: true, model: 'gpt-5.6-luna' })
  assert.deepEqual(resolveModel(CODEX, 'opus[1m]'), { ok: true, model: 'gpt-6.3-astra' })
})

test('resolveModel with Codex: a Claude alias without a mapping is refused, naming the alias and driver.models', () => {
  for (const alias of ['opus', 'fable', 'opusplan', 'default', 'sonnet[1m]', 'claude-haiku-5-5']) {
    const resolved = resolveModel(CODEX, alias)
    assert.equal(resolved.ok, false, alias)
    assert.match(resolved.ok ? '' : resolved.reason, new RegExp(`${alias.replace(/[[\]]/g, '\\$&')}.*driver\\.models`))
  }
  // No map at all is the same as an empty one.
  assert.equal(resolveModel({ name: 'codex' }, 'haiku').ok, false)
})

test('resolveModel with Codex: a name that is not a Claude alias goes through as written (criterion 15)', () => {
  assert.deepEqual(resolveModel(CODEX, 'gpt-6.2-sol'), { ok: true, model: 'gpt-6.2-sol' })
  assert.deepEqual(resolveModel({ name: 'codex' }, 'gpt-5.6-luna'), { ok: true, model: 'gpt-5.6-luna' })
})

test('CLAUDE_ALIASES knows the aliases and the full names, and nothing else', () => {
  for (const name of ['haiku', 'sonnet', 'opus', 'fable', 'opusplan', 'default', 'opus[1m]', 'claude-opus-5-5']) {
    assert.equal(CLAUDE_ALIASES.test(name), true, name)
  }
  for (const name of ['gpt-6.1-sol', 'haikus', 'xhaiku', 'opus[2m]', '']) {
    assert.equal(CLAUDE_ALIASES.test(name), false, name)
  }
})

test('resolveEffort with Claude is the identity, absent included', () => {
  assert.deepEqual(resolveEffort(CLAUDE, 'max'), { ok: true, effort: 'max' })
  assert.deepEqual(resolveEffort(CLAUDE, undefined), { ok: true })
})

test('resolveEffort with Codex: mapped, absent, and unmapped (S5: degrades like a model)', () => {
  assert.deepEqual(resolveEffort(CODEX, 'high'), { ok: true, effort: 'xhigh' })
  assert.deepEqual(resolveEffort(CODEX, undefined), { ok: true })
  const unmapped = resolveEffort(CODEX, 'medium')
  assert.equal(unmapped.ok, false)
  assert.match(unmapped.ok ? '' : unmapped.reason, /medium.*driver\.efforts/)
})

test('checkModels: every use resolves → ok; with Claude always ok', () => {
  const uses = [
    { where: 'titles', model: 'haiku', effort: 'low' },
    { where: 'models[0]', model: 'gpt-6.2-sol' },
  ]
  assert.deepEqual(checkModels(CODEX, uses), { ok: true })
  assert.deepEqual(checkModels(CLAUDE, [{ where: 'x', model: 'opus', effort: 'nonsense' }]), { ok: true })
})

test('checkModels: the first use that does not resolve names where it is used (criterion 14)', () => {
  const model = checkModels(CODEX, [
    { where: 'titles', model: 'haiku', effort: 'low' },
    { where: 'models[1]', model: 'fable' },
  ])
  assert.equal(model.ok, false)
  assert.match(model.ok ? '' : model.reason, /^models\[1\]: fable .*driver\.models/)
  const effort = checkModels(CODEX, [{ where: 'titles', model: 'haiku', effort: 'max' }])
  assert.match(effort.ok ? '' : effort.reason, /^titles: effort max .*driver\.efforts/)
})
