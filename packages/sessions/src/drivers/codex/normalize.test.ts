import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { previewOf } from '../../permissions/preview.ts'
import { preToolUsePayloadSchema } from '../../permissions/payload.ts'
import { normalizeCodex, parsePatch, type CanonicalCall } from './normalize.ts'

const SID = '01a27e00-0000-7000-8000-000000000001'
const payloads = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'hook-payloads-0.177.4.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Record<string, unknown>)
const byTool = (name: string, n = 0) => payloads.filter((p) => p['tool_name'] === name)[n]!

function calls(raw: unknown): readonly CanonicalCall[] {
  const result = normalizeCodex(raw, SID)
  assert.equal(result.ok, true, JSON.stringify(result))
  return result.ok ? result.calls : []
}

test('a real apply_patch (A4): one call per file, each a payload the gate already accepts, with factotum’s session', () => {
  const out = calls(byTool('apply_patch'))
  assert.deepEqual(
    out.map((c) => [c.op, c.payload.tool_name, (c.payload.tool_input as { file_path: string }).file_path]),
    [
      ['add', 'Write', 'nuevo.txt'],
      // A move removes its source: `move-from`, not a plain update (security review, 2026-12-19).
      ['move-from', 'Edit', 'editar.txt'],
      ['move', 'Write', 'movido.txt'],
      ['delete', 'Write', 'leer.txt'],
    ],
  )
  for (const call of out) {
    assert.equal(preToolUsePayloadSchema.safeParse(call.payload).success, true)
    assert.equal(call.payload.session_id, SID)
    assert.equal(call.payload.cwd, '/private/tmp/codex-probe/repo')
  }
  const edit = out[1]!.payload.tool_input as { old_string: string; new_string: string }
  assert.deepEqual([edit.old_string, edit.new_string], ['original', 'movido'])
})

test('the preview has text for every op but delete (E2)', () => {
  const out = calls(byTool('apply_patch'))
  for (const call of out) {
    const preview = previewOf(call.payload.tool_name, call.payload.tool_input)
    if (call.op === 'delete') assert.equal(preview?.total ?? 0, 0)
    else assert.ok((preview?.total ?? 0) > 0, call.op)
  }
})

test('a patch through the shell: the Bash passes with its patch judged; the extracted one keeps the cd’s cwd', () => {
  const shell = calls(byTool('Bash', 1))
  // The Bash, and its patch judged too, against the cd's folder (review of block E).
  assert.deepEqual(shell.map((c) => c.payload.tool_name), ['Bash', 'Write'])
  assert.equal(shell[1]?.payload.cwd, '/private/tmp/codex-probe/repo/sub')
  const extracted = calls(byTool('apply_patch', 1))
  assert.equal(extracted[0]?.payload.cwd, '/private/tmp/codex-probe/repo/sub')
})

test('a shell that RUNS apply_patch with a patch nobody can read is refused; one that only names it is not', () => {
  const run = (command: string) => normalizeCodex({ tool_name: 'Bash', tool_input: { command }, cwd: '/r', tool_use_id: 't' }, SID)
  for (const command of ["apply_patch <<'EOF'\nnot a patch\nEOF", 'cd sub && apply_patch < patch.txt', 'true; apply_patch']) {
    assert.equal(run(command).ok, false, command)
  }
  for (const command of ['cat apply_patch.md', 'echo hola', 'grep -r applypatch .', 'ls apply_patch_notes']) {
    assert.equal(run(command).ok, true, command)
  }
})

test('Bash, MCP and the rest go through as one call, input untouched', () => {
  assert.deepEqual(calls(byTool('Bash'))[0]?.payload.tool_input, { command: 'echo hola' })
  const mcp = calls(byTool('mcp__probe__probe_write'))[0]!
  assert.equal(mcp.payload.tool_name, 'mcp__probe__probe_write')
  assert.equal(mcp.op, undefined)
})

test('what cannot be placed is refused: no tool, a relative cwd, no id, a patch that does not parse', () => {
  const ok = { tool_name: 'Bash', tool_input: { command: 'x' }, cwd: '/r', tool_use_id: 't' }
  for (const raw of [null, 'x', { ...ok, tool_name: '' }, { ...ok, cwd: 'r' }, { ...ok, tool_use_id: undefined }, payloads.at(-1)]) {
    assert.equal(normalizeCodex(raw, SID).ok, false, JSON.stringify(raw))
  }
  for (const command of ['', 'no markers', '*** Begin Patch\n*** End Patch', '*** Begin Patch\nstray\n*** Add File: a\n+a\n*** End Patch', 42]) {
    assert.equal(normalizeCodex({ ...ok, tool_name: 'apply_patch', tool_input: { command } }, SID).ok, false, String(command))
  }
})

test('parsePatch: CRLF, @@ hunks and *** End of File, and an empty Add file', () => {
  const parsed = parsePatch('*** Begin Patch\r\n*** Update File: a\r\n@@ fn\r\n ctx\r\n-x\r\n+y\r\n*** End of File\r\n*** Add File: b\r\n*** End Patch')
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.ok ? parsed.files.map((f) => [f.op, f.path, f.removed, f.added]) : [], [
    ['update', 'a', 'x', 'y'],
    ['add', 'b', '', ''],
  ])
})

// --- The security review of block E: patches Codex could read differently ---------------------------

test('REFUSED: an indented header or Move line, which Codex may read as a header (review E, HIGH-1)', () => {
  for (const body of [
    ['*** Add File: a.txt', '+x', '  *** Add File: /etc/evil', '+y'],
    ['*** Add File: a.txt', '+x', '\t*** Delete File: /Users/x/important'],
    ['*** Update File: a', '@@', '-a', '+b', '  *** Move to: /etc/moved'],
  ]) {
    assert.equal(parsePatch(['*** Begin Patch', ...body, '*** End Patch'].join('\n')).ok, false, body.join(' | '))
  }
})

test('REFUSED: a second End Patch, a context line that looks like one, a second Begin (review E, HIGH-2)', () => {
  for (const text of [
    '*** Begin Patch\n*** Update File: a.txt\n@@\n *** End Patch\n*** Add File: /etc/evil\n+y\n*** End Patch',
    '*** Begin Patch\n*** Add File: a\n+a\n*** End Patch\n*** Add File: /etc/evil\n+y\n*** End Patch',
    '*** Begin Patch\n*** Begin Patch\n*** Add File: a\n+a\n*** End Patch',
  ]) {
    assert.equal(parsePatch(text).ok, false, text)
  }
})

test('REFUSED: a line whose shape its file does not take (Add: only +; Delete: nothing; Update: @@, space, +, -)', () => {
  for (const body of [
    ['*** Add File: a', 'x'],
    ['*** Delete File: a', '+x'],
    ['*** Update File: a', '@@', '?x'],
    ['*** Update File: a', '*** Something Else'],
  ]) {
    assert.equal(parsePatch(['*** Begin Patch', ...body, '*** End Patch'].join('\n')).ok, false, body.join(' | '))
  }
})

test('a patch through the shell that parses is ALSO judged by its paths, against the cd’s folder (review E, MEDIUM-5)', () => {
  const run = (command: string) => normalizeCodex({ tool_name: 'Bash', tool_input: { command }, cwd: '/r', tool_use_id: 't' }, SID)
  const outside = run(`true; apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: /etc/x\n+x\n*** End Patch\nEOF`)
  assert.equal(outside.ok, true)
  const files = outside.ok ? outside.calls.map((c) => [c.payload.tool_name, (c.payload.tool_input as { file_path?: string }).file_path, c.payload.cwd]) : []
  assert.deepEqual(files, [
    ['Bash', undefined, '/r'],
    ['Write', '/etc/x', '/r'],
  ])
  const cd = run(`cd sub && apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: y.txt\n+y\n*** End Patch\nEOF`)
  assert.equal(cd.ok ? cd.calls[1]?.payload.cwd : '', '/r/sub')
})
