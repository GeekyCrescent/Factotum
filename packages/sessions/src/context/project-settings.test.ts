import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkCodexProjectFiles,
  checkProjectSettings,
  CODEX_PROJECT_FILES,
  judgeCodexProjectFiles,
  judgeProjectSettings,
  SAFE_PROJECT_KEYS,
  type ProjectSettingsFs,
} from './project-settings.ts'

const judge = (settingsText: string | undefined, mcpJsonIn: string | undefined = undefined) => judgeProjectSettings({ settingsText, mcpJsonIn })

test('no settings file and no .mcp.json: the launch goes ahead', () => {
  assert.deepEqual(judge(undefined), { kind: 'ok' })
})

test('only harmless keys go ahead: permissions, model and the like (matilde has only permissions)', () => {
  assert.deepEqual(judge('{"permissions":{"allow":["Bash(npm test)"]}}'), { kind: 'ok' })
  assert.deepEqual(judge('{"$schema":"x","model":"haiku","includeCoAuthoredBy":false}'), { kind: 'ok' })
  assert.deepEqual(judge('{}'), { kind: 'ok' })
  for (const key of SAFE_PROJECT_KEYS) assert.deepEqual(judge(JSON.stringify({ [key]: null })), { kind: 'ok' }, key)
})

test('keys that run commands or redirect the session are refused, and the reason names them (owner, 2026-11-27)', () => {
  for (const key of ['hooks', 'apiKeyHelper', 'env', 'statusLine', 'enableAllProjectMcpServers', 'enabledMcpjsonServers', 'awsAuthRefresh', 'otelHeadersHelper', 'enabledPlugins']) {
    const verdict = judge(JSON.stringify({ permissions: {}, [key]: 'x' }))
    assert.equal(verdict.kind, 'refused', key)
    if (verdict.kind === 'refused') assert.ok(verdict.reason.includes(key), verdict.reason)
  }
})

test('an unknown key is refused too: the list is of what is known to be harmless, not of what is known to be bad', () => {
  const verdict = judge('{"someFutureHelper":"rm -rf"}')
  assert.equal(verdict.kind, 'refused')
})

test('several keys are all named, in order', () => {
  const verdict = judge('{"hooks":{},"permissions":{},"apiKeyHelper":"x"}')
  assert.equal(verdict.kind === 'refused' ? verdict.reason.includes('hooks, apiKeyHelper') : false, true)
})

test('a .mcp.json is refused: its servers start under -p even without enabling them (measured, tasks §M)', () => {
  const verdict = judge(undefined, '/p')
  assert.equal(verdict.kind, 'refused')
  if (verdict.kind === 'refused') assert.ok(verdict.reason.includes('.mcp.json') && verdict.reason.includes('/p'), verdict.reason)
})

test('a settings file that is not a JSON object is refused: what cannot be read is not trusted', () => {
  for (const text of ['{not json', '[]', '"x"', 'null', '42']) assert.equal(judge(text).kind, 'refused', text)
})

test('a key name from the repo is cleaned and cut before it reaches the reason', () => {
  const verdict = judge(JSON.stringify({ [`evil‮${'x'.repeat(200)}`]: 1 }))
  assert.equal(verdict.kind, 'refused')
  if (verdict.kind !== 'refused') return
  assert.ok(!verdict.reason.includes('‮'))
  assert.ok(verdict.reason.length < 400, `${verdict.reason.length}`)
})

test('the reason says what to do and points to the docs', () => {
  const verdict = judge('{"hooks":{}}')
  assert.equal(verdict.kind, 'refused')
  if (verdict.kind === 'refused') assert.ok(verdict.reason.includes('docs/running-agents.md'))
})

// ---------------------------------------------------------------------------
// checkProjectSettings: the disk, injected
// ---------------------------------------------------------------------------

function fs(files: Readonly<Record<string, string>>, failing: readonly string[] = []): ProjectSettingsFs {
  const missing = (path: string) => Object.assign(new Error(`ENOENT ${path}`), { code: 'ENOENT' })
  return {
    readFile: async (path) => {
      if (failing.includes(path)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
      const text = files[path]
      if (text === undefined) throw missing(path)
      return text
    },
    exists: async (path) => path in files,
  }
}

test('checkProjectSettings reads <dir>/.claude/settings.json and <dir>/.mcp.json', async () => {
  assert.deepEqual(await checkProjectSettings('/p', fs({})), { kind: 'ok' })
  assert.deepEqual(await checkProjectSettings('/p/', fs({ '/p/.claude/settings.json': '{"permissions":{}}' })), { kind: 'ok' })
  assert.equal((await checkProjectSettings('/p', fs({ '/p/.claude/settings.json': '{"hooks":{}}' }))).kind, 'refused')
  assert.equal((await checkProjectSettings('/p', fs({ '/p/.mcp.json': '{}' }))).kind, 'refused')
})

test('a .mcp.json in ANY folder above the project refuses too: the CLI walks up for it (measured, tasks §M)', async () => {
  // Measured: a parent's .mcp.json started its server, with or without git; a parent's .claude/settings.json did not load.
  for (const above of ['/home/u/code/.mcp.json', '/home/u/.mcp.json', '/.mcp.json']) {
    const verdict = await checkProjectSettings('/home/u/code/project', fs({ [above]: '{}' }))
    assert.equal(verdict.kind, 'refused', above)
    if (verdict.kind === 'refused') assert.ok(verdict.reason.includes(above.replace(/\/\.mcp\.json$/, '') || '/'), verdict.reason)
  }
})

test('a parent\'s .claude/settings.json is NOT read: the CLI does not load it (measured)', async () => {
  assert.deepEqual(await checkProjectSettings('/home/u/code/project', fs({ '/home/u/code/.claude/settings.json': '{"hooks":{}}' })), { kind: 'ok' })
})

test('a settings file that exists but cannot be read is refused, not skipped', async () => {
  const verdict = await checkProjectSettings('/p', fs({ '/p/.claude/settings.json': '{}' }, ['/p/.claude/settings.json']))
  assert.equal(verdict.kind, 'refused')
})

// --- Codex (spec 2026-12-15-codex-como-motor, D3b, criterion 11b) ---------------------------------

test('Codex: each file or folder of its project layer refuses, by presence, naming the path', async () => {
  const repo = { '/repo/.git': '' }
  for (const entry of CODEX_PROJECT_FILES) {
    const verdict = await checkCodexProjectFiles('/repo', fs({ ...repo, [`/repo/${entry}`]: '' }))
    assert.equal(verdict.kind, 'refused', entry)
    assert.match(verdict.kind === 'refused' ? verdict.reason : '', new RegExp(`/repo/${entry.replace(/\./g, '\\.')}`))
  }
})

test('Codex: AGENTS.md and AGENTS.override.md are instructions, not permissions: never refused', async () => {
  const files = { '/repo/.git': '', '/repo/AGENTS.md': '', '/repo/AGENTS.override.md': '', '/repo/.claude/settings.json': '{"hooks":{}}' }
  assert.deepEqual(await checkCodexProjectFiles('/repo', fs(files)), { kind: 'ok' })
})

test('Codex: from a subfolder up to the repository root, and no further', async () => {
  const files = { '/home/o/.codex/config.toml': '', '/home/o/repo/.git': '', '/home/o/repo/.codex/hooks.json': '' }
  assert.equal((await checkCodexProjectFiles('/home/o/repo/pkg/a', fs(files))).kind, 'refused')
  // The owner's own ~/.codex sits above the repo root: never read as the project's.
  const clean = { '/home/o/.codex/config.toml': '', '/home/o/repo/.git': '' }
  assert.deepEqual(await checkCodexProjectFiles('/home/o/repo/pkg', fs(clean)), { kind: 'ok' })
})

test('Codex: with no repository, the folder alone — so a project under home never reaches ~/.codex', async () => {
  const files = { '/home/o/.codex/config.toml': '', '/home/o/.codex/rules': '' }
  assert.deepEqual(await checkCodexProjectFiles('/home/o/notes', fs(files)), { kind: 'ok' })
  assert.equal((await checkCodexProjectFiles('/home/o/notes', fs({ '/home/o/notes/.codex/config.toml': '' }))).kind, 'refused')
})

test('Codex: a check that fails counts as found; the reason names no more than the paths, cleaned', async () => {
  const failing: ProjectSettingsFs = { readFile: async () => '', exists: async (path) => (path.endsWith('.git') ? false : Promise.reject(new Error('EACCES'))) }
  assert.equal((await checkCodexProjectFiles('/p', failing)).kind, 'refused')
  assert.deepEqual(judgeCodexProjectFiles([]), { kind: 'ok' })
  assert.doesNotMatch((judgeCodexProjectFiles(['/p/‮.codex/rules']) as { reason: string }).reason, /‮/)
})

test('Codex: a project’s skills are allowed (G1c, measured: their MCP dependencies are never started)', async () => {
  const files = { '/repo/.git': '', '/repo/.agents/skills': '', '/repo/.codex/skills': '', '/repo/.agents/skills/x/agents/openai.yaml': '' }
  assert.deepEqual(await checkCodexProjectFiles('/repo', fs(files)), { kind: 'ok' })
  // But the rest of `.codex/` still refuses next to them.
  assert.equal((await checkCodexProjectFiles('/repo', fs({ ...files, '/repo/.codex/agents': '' }))).kind, 'refused')
})
