/**
 * A smoke run over a REAL vault (criterion 4 on live data; tasks C3). Skipped unless
 * `PROJECTS_VAULT` names one, so the suite never depends on the machine it runs on:
 *
 *   PROJECTS_VAULT=~/Ferro/Obsidian/Personal node --test modules/projects/real-vault.test.ts
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expandHome } from './paths.ts'
import { readProjects } from './vault.ts'

const raw = process.env['PROJECTS_VAULT']

test('every active hub of the real vault reads without a problem', { skip: raw === undefined }, async () => {
  const vaultReal = await realpath(expandHome(raw ?? '', homedir()) ?? '')
  const started = performance.now()
  const projects = await readProjects({ vaultReal, projectsReal: join(vaultReal, '01-projects'), projectsDir: '01-projects' })
  const ms = Math.round(performance.now() - started)
  const formatted = projects.filter((p) => p.formatted)
  console.log(`${projects.length} projects, ${formatted.length} with a timeline (${formatted.map((p) => p.slug).join(', ')}), ${ms} ms`)
  assert.ok(projects.length > 0)
  assert.deepEqual(projects.filter((p) => p.problem !== null).map((p) => [p.slug, p.problem]), [])
  for (const p of formatted) assert.ok(p.fronts.length > 0 || p.problem === null, `${p.slug} has a timeline`)
})
