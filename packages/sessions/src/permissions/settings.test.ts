import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ASK_ANSWER_MARGIN_SECONDS, ASK_TIMEOUT_SECONDS, HOOK_TIMEOUT_SECONDS, hookSettings, serializeSettings, STOP_HOOK_PATH, STOP_HOOK_TIMEOUT_SECONDS } from './settings.ts'

test('factotum gives up on an ask STRICTLY BEFORE the CLI does (criterion 18)', () => {
  // Measured (spec §0.32): when the CLI's own timeout fires first, the agent is told a generic
  // "you haven't granted it yet". The margin is what lets the log say instead that nobody answered.
  assert.ok(ASK_TIMEOUT_SECONDS < HOOK_TIMEOUT_SECONDS)
  assert.ok(ASK_ANSWER_MARGIN_SECONDS > 0, 'a negative margin would compile')
  assert.equal(ASK_TIMEOUT_SECONDS, HOOK_TIMEOUT_SECONDS - ASK_ANSWER_MARGIN_SECONDS)
})

test('the ask window is the owner’s hour, and no longer than what the CLI was measured to wait', () => {
  assert.equal(HOOK_TIMEOUT_SECONDS, 3600)
})

test('a project cannot switch the gate off: the session settings say disableAllHooks false (spec 2026-11-27, crit. 2)', () => {
  // Measured (tasks §M, A1): with `--setting-sources user,project`, a repo's `disableAllHooks: true`
  // stopped the hook from being called at all — no gate, nothing in the log. `--settings` outranks
  // the project, and with `false` here the gate came back in every combination measured.
  assert.equal(hookSettings('http://127.0.0.1:7877').disableAllHooks, false)
})

test('the serialized file carries disableAllHooks false explicitly, not by omission', () => {
  const written = JSON.parse(serializeSettings(hookSettings('http://127.0.0.1:7877'))) as Record<string, unknown>
  assert.equal(written['disableAllHooks'], false)
})

test('the settings file carries that timeout to the CLI', () => {
  const hook = hookSettings('http://127.0.0.1:7877').hooks.PreToolUse[0]?.hooks[0]
  assert.equal(hook?.timeout, HOOK_TIMEOUT_SECONDS)
})

test('every session carries the Stop hook, http, to the same base as the gate (spec 2026-11-27, D6)', () => {
  // `http` measured to work for Stop, and to fail open on a 500, a timeout or a closed port (tasks §M A2).
  const settings = hookSettings('http://127.0.0.1:7877/')
  assert.deepEqual(settings.hooks.Stop, [
    { hooks: [{ type: 'http', url: 'http://127.0.0.1:7877/modules/sessions/hooks/stop', timeout: STOP_HOOK_TIMEOUT_SECONDS }] },
  ])
  assert.equal(STOP_HOOK_PATH, 'hooks/stop')
  assert.equal(STOP_HOOK_TIMEOUT_SECONDS, 10)
})

test('the Stop hook has no matcher: Stop has no tool to match', () => {
  const [group] = hookSettings('http://h').hooks.Stop
  assert.equal(Object.keys(group ?? {}).includes('matcher'), false)
})

test('the hook allowlist is pinned to this daemon, so a project cannot switch the gate off with it (spec 2026-11-27, G2)', () => {
  // Measured (tasks §M, G2): a repo's `allowedHttpHookUrls` (empty, or another host) stopped the gate's hook
  // from being called, nothing in the log. Pinned here, in `--settings`, the gate came back in every variant.
  assert.deepEqual(hookSettings('http://127.0.0.1:7877/').allowedHttpHookUrls, ['http://127.0.0.1:7877/modules/sessions/*'])
})

test('every hook the settings declare is covered by that allowlist', () => {
  const settings = hookSettings('https://host.ts.net')
  const [pattern] = settings.allowedHttpHookUrls
  const prefix = (pattern ?? '').replace(/\*$/, '')
  const urls = [...settings.hooks.PreToolUse, ...settings.hooks.Stop].flatMap((group) => group.hooks.map((hook) => hook.url))
  assert.equal(urls.length, 2)
  for (const url of urls) assert.ok(url.startsWith(prefix), url)
})
