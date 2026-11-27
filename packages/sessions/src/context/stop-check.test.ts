import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALLOWED_DOC_NAMES, decideStop, IGNORED_DIRS, isDocumentPath, isProjectDocument, listedDocuments, MAX_LISTED, parseStopPayload } from './stop-check.ts'
import type { HubMatch } from './hubs.ts'

const PROJECT = '/tmp/p'
const REAL = '/private/tmp/p'
const DIRS = [PROJECT, REAL]
const VAULT = '/v'
const HUB: HubMatch = { kind: 'hub', hubPath: '/v/01-projects/p/p.md' }

const decide = (overrides: Partial<Parameters<typeof decideStop>[0]> = {}) =>
  decideStop({ writes: [], projectDirs: DIRS, vaultRoots: [VAULT], hub: HUB, blocked: false, stopHookActive: false, ...overrides })

// ---------------------------------------------------------------------------
// What counts as a project document (crit. 12, 14)
// ---------------------------------------------------------------------------

test('a .md inside the project is a document, also through its real path, any case of the extension', () => {
  assert.equal(isProjectDocument('/tmp/p/docs/x.md', DIRS), true)
  assert.equal(isProjectDocument('/private/tmp/p/notes/y.MD', DIRS), true)
  assert.equal(isProjectDocument('/tmp/p/decision.md', DIRS), true)
})

test('code, other formats and paths outside the project are not documents', () => {
  assert.equal(isProjectDocument('/tmp/p/src/x.ts', DIRS), false)
  assert.equal(isProjectDocument('/tmp/p/notes.txt', DIRS), false)
  assert.equal(isProjectDocument('/tmp/other/x.md', DIRS), false)
  assert.equal(isProjectDocument('/tmp/p-sibling/x.md', DIRS), false)
})

test('every allowed name is allowed, at the root and deeper (crit. 14)', () => {
  const names = ['README.md', 'readme.md', 'README.es.md', 'CHANGELOG.md', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'LICENSE.md', 'CONTRIBUTING.md', 'SKILL.md']
  assert.equal(ALLOWED_DOC_NAMES.length, 8)
  for (const name of names) {
    assert.equal(isProjectDocument(`/tmp/p/${name}`, DIRS), false, name)
    assert.equal(isProjectDocument(`/tmp/p/packages/a/${name}`, DIRS), false, `deep ${name}`)
  }
})

test('everything under .claude, node_modules, dist or .git is ignored, at any depth (crit. 14)', () => {
  assert.deepEqual([...IGNORED_DIRS], ['.claude', 'node_modules', 'dist', '.git'])
  for (const dir of IGNORED_DIRS) {
    assert.equal(isProjectDocument(`/tmp/p/${dir}/x.md`, DIRS), false, dir)
    assert.equal(isProjectDocument(`/tmp/p/packages/a/${dir}/deep/x.md`, DIRS), false, `deep ${dir}`)
  }
  assert.equal(isProjectDocument('/tmp/p/distribution/x.md', DIRS), true, 'a prefix of an ignored name is not ignored')
})

// ---------------------------------------------------------------------------
// The decision (crit. 12, 13, 15)
// ---------------------------------------------------------------------------

test('a document in the repo and nothing in the vault: block, naming the file and the hub (crit. 12)', () => {
  const decision = decide({ writes: ['/tmp/p/docs/x.md', '/tmp/p/src/a.ts'] })
  assert.equal(decision.kind, 'block')
  if (decision.kind !== 'block') return
  assert.deepEqual(decision.documents, ['docs/x.md'])
  assert.equal(
    decision.reason,
    "You wrote documents in the project folder: docs/x.md. Documents and decisions belong in the owner's vault: /v/01-projects/p/p.md. Move or summarise them there (use /decision), then finish. If they are documentation the code itself needs, just finish.",
  )
})

test('without a hub, the reason carries the no-hub line instead (crit. 7, 12)', () => {
  const decision = decide({ writes: ['/tmp/p/docs/x.md'], hub: { kind: 'none', reason: 'no-hub' } })
  assert.equal(decision.kind, 'block')
  if (decision.kind !== 'block') return
  assert.ok(decision.reason.includes("This project has no hub in the owner's vault (no-hub). If it should have one, suggest /nuevo-proyecto."))
  assert.ok(decision.reason.includes('If they are documentation the code itself needs, just finish.'))
})

test('the reason lists at most 5 paths and "and N more" (crit. 12)', () => {
  const writes = Array.from({ length: 8 }, (_, i) => `/tmp/p/docs/d${i}.md`)
  const decision = decide({ writes })
  assert.equal(decision.kind, 'block')
  if (decision.kind !== 'block') return
  assert.equal(MAX_LISTED, 5)
  assert.equal(decision.documents.length, 8)
  assert.ok(decision.reason.includes('docs/d0.md, docs/d1.md, docs/d2.md, docs/d3.md, docs/d4.md and 3 more.'))
  assert.ok(!decision.reason.includes('d5.md'))
})

test('listedDocuments: up to five, then "and N more"', () => {
  assert.equal(listedDocuments(['a.md']), 'a.md')
  assert.equal(listedDocuments(['a', 'b', 'c', 'd', 'e']), 'a, b, c, d, e')
  assert.equal(listedDocuments(['a', 'b', 'c', 'd', 'e', 'f']), 'a, b, c, d, e and 1 more')
})

test('paths through the real path are listed relative to it', () => {
  const decision = decide({ writes: ['/private/tmp/p/docs/x.md'] })
  assert.equal(decision.kind === 'block' ? decision.documents[0] : undefined, 'docs/x.md')
})

test('once per turn: stop_hook_active, or already blocked, passes (crit. 13)', () => {
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md'], stopHookActive: true }), { kind: 'pass' })
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md'], blocked: true }), { kind: 'pass' })
})

test('what does nothing: code only, no writes, a write in the vault, a session in the vault, no vault (crit. 15)', () => {
  assert.deepEqual(decide({ writes: ['/tmp/p/src/a.ts'] }), { kind: 'pass' })
  assert.deepEqual(decide({ writes: [] }), { kind: 'pass' })
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md', '/v/01-projects/p/decisiones/x.md'] }), { kind: 'pass' })
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md'], hub: { kind: 'vault' } }), { kind: 'pass' })
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md'], vaultRoots: [] }), { kind: 'pass' })
})

test('a vault that could not be read this turn (no match) passes: never block on a failure (crit. 16)', () => {
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md'], hub: undefined }), { kind: 'pass' })
})

test('a write to the vault root itself counts as the vault, a sibling does not', () => {
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md', '/v/x.md'] }), { kind: 'pass' })
  assert.equal(decide({ writes: ['/tmp/p/docs/x.md', '/v-old/x.md'] }).kind, 'block')
})

// ---------------------------------------------------------------------------
// The payload (fields measured in tasks §M A2)
// ---------------------------------------------------------------------------

test('parseStopPayload reads session_id and stop_hook_active, and lets every other field through', () => {
  const payload = { session_id: 's1', stop_hook_active: true, cwd: '/x', transcript_path: '/t', last_assistant_message: 'secret' }
  assert.deepEqual(parseStopPayload(payload), { sessionId: 's1', stopHookActive: true })
  assert.deepEqual(parseStopPayload({ session_id: 's1' }), { sessionId: 's1', stopHookActive: false })
})

test('parseStopPayload: what cannot be read is undefined (crit. 16)', () => {
  for (const bad of [undefined, null, 'x', 42, {}, { session_id: '' }, { session_id: 3 }, { session_id: 's', stop_hook_active: 'yes' }]) {
    assert.equal(parseStopPayload(bad), undefined, JSON.stringify(bad))
  }
})

// ---------------------------------------------------------------------------
// From the review (tasks §M, G2)
// ---------------------------------------------------------------------------

test('a write through the vault\'s resolved path counts as the vault', () => {
  assert.deepEqual(decide({ writes: ['/tmp/p/docs/x.md', '/private/v/01-projects/p/decisiones/x.md'], vaultRoots: ['/v', '/private/v'] }), { kind: 'pass' })
})

test('isDocumentPath: what the turn keeps is .md, any case', () => {
  assert.equal(isDocumentPath('/a/b.md'), true)
  assert.equal(isDocumentPath('/a/b.MD'), true)
  assert.equal(isDocumentPath('/a/b.ts'), false)
  assert.equal(isDocumentPath('/a/md'), false)
})

test('a file name with control or bidi characters is cleaned before it reaches the reason or the log', () => {
  const decision = decide({ writes: ['/tmp/p/docs/evil\u202Egnp.md', '/tmp/p/docs/line\nbreak.md'] })
  assert.equal(decision.kind, 'block')
  if (decision.kind !== 'block') return
  assert.ok(!/[\u0000-\u001F\u202E]/.test(decision.reason), decision.reason)
  assert.ok(!/[\u0000-\u001F\u202E]/.test(listedDocuments(decision.documents)))
})
