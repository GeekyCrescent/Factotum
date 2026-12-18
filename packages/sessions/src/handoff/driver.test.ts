/**
 * The handoff between hosts of different CLIs (spec 2026-12-15-codex-como-motor, D8; tasks G2): off on a Codex
 * host, and a conversation of the other CLI is refused by the host that receives it, before it is installed.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { build, deliver, fakePeer, makeHost, prepareBody, targetScenario } from '../test-handoff.ts'
import { createHandoff, CODEX_OFF } from './index.ts'

const reasonOf = (wire: { kind: string; handoff?: { reason?: string } }) => (wire.kind === 'conflict' ? wire.handoff?.reason : wire.kind)

test('a Codex host offers no handoff: preview and start are refused with the reason', async () => {
  const codex = await makeHost({ name: 'mac', projects: [], env: { HOME: tmpdir() }, peers: fakePeer('omarchy', { route: undefined, reachable: true }), driver: 'codex' })
  const api = createHandoff(codex.host)
  for (const wire of [api.startPreview({ to: 'omarchy' }), await api.start({ to: 'omarchy' })]) {
    assert.equal(reasonOf(wire), 'driver')
    assert.match(JSON.stringify(wire), new RegExp(CODEX_OFF.slice(0, 40)))
  }
})

test('the host that receives refuses a conversation of the other CLI, before installing it', async () => {
  const sc = await targetScenario()
  // The source kept a Codex conversation from before; the target runs Claude.
  await sc.source.host.store.patchMeta(sc.sessions[0]!.id, (meta) => ({ ...meta, driver: 'codex' }))
  assert.equal((await sc.t.prepare(sc.hid, sc.siteId, await prepareBody(sc))).kind, 'ok')
  const refused = await deliver(sc, await build(sc))
  assert.equal(reasonOf(refused), 'other-driver')
  assert.match(JSON.stringify(refused), /runs on codex, and this host runs claude/)
})
