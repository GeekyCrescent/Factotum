import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { bridgePath, gateFlags, shellWord } from './gate.ts'

test('both hooks by -c: PreToolUse with the window and onFailure=block, Stop with 15 s and no onFailure', () => {
  const [flag, value] = gateFlags('/usr/local/bin/node', '/opt/f/gate-bridge.js')
  assert.equal(flag, '-c')
  assert.equal(
    value,
    `hooks={PreToolUse=[{matcher="*", hooks=[{type="command", command="'/usr/local/bin/node' '/opt/f/gate-bridge.js' pre", timeout=3600, onFailure="block"}]}], ` +
      `Stop=[{hooks=[{type="command", command="'/usr/local/bin/node' '/opt/f/gate-bridge.js' stop", timeout=15}]}]}`,
  )
})

test('a path with spaces or quotes stays one word, and the TOML string stays one string', () => {
  assert.equal(shellWord("/a b/it's"), `'/a b/it'\\''s'`)
  const [, value] = gateFlags('/n o/node', '/x"y/bridge.js')
  assert.ok(value!.includes(`command="'/n o/node' '/x\\"y/bridge.js' pre"`), value)
})

test('the bridge is next to this file and exists: .ts from the sources, .js from dist', () => {
  assert.ok(existsSync(bridgePath()), bridgePath())
  assert.equal(bridgePath('file:///opt/f/dist/drivers/codex/gate.js'), '/opt/f/dist/drivers/codex/gate-bridge.js')
})
