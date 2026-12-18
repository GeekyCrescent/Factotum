import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentInstructions, codexAnnounced, parseAgent, slashToSkill } from './announce.ts'

async function home(): Promise<{ home: string; codexHome: string; site: string }> {
  const root = await mkdtemp(join(tmpdir(), 'factotum-announce-'))
  const home = join(root, 'home')
  const codexHome = join(home, '.codex')
  const site = join(root, 'site')
  for (const dir of [join(codexHome, 'skills', 'create-spec'), join(codexHome, 'skills', 'no-skill-md'), join(home, '.agents', 'skills', 'capturar'), join(home, '.claude', 'agents'), join(site, '.claude', 'agents')]) {
    await mkdir(dir, { recursive: true })
  }
  await writeFile(join(codexHome, 'skills', 'create-spec', 'SKILL.md'), '---\nname: create-spec\n---\nbody')
  await writeFile(join(home, '.agents', 'skills', 'capturar', 'SKILL.md'), '---\nname: capturar\n---\nbody')
  await writeFile(join(home, '.claude', 'agents', 'code-reviewer.md'), '---\nname: code-reviewer\nmodel: sonnet\ntools: [Read]\n---\nYou review code.\n')
  await writeFile(join(home, '.claude', 'agents', 'notes.txt'), 'not an agent')
  await writeFile(join(site, '.claude', 'agents', 'code-reviewer.md'), '---\nmodel: inherit\n---\nThe project’s own reviewer.')
  return { home, codexHome, site }
}

test('the «/» list on Codex: skills with a SKILL.md in both user folders, agents from their .md files', async () => {
  const where = await home()
  assert.deepEqual(await codexAnnounced(where), { skills: ['create-spec', 'capturar'], agents: ['code-reviewer'] })
  assert.deepEqual(await codexAnnounced({ home: '/nonexistent', codexHome: '/nonexistent/.codex' }), { skills: [], agents: [] })
})

test('an agent as instructions: the project’s file first, then the owner’s; its model unless inherit; a plugin’s is unknown', async () => {
  const where = await home()
  assert.deepEqual(await agentInstructions('code-reviewer', where), { instructions: 'The project’s own reviewer.', model: undefined })
  assert.deepEqual(await agentInstructions('code-reviewer', { ...where, site: '/nonexistent' }), { instructions: 'You review code.', model: 'sonnet' })
  assert.equal(await agentInstructions('ecc:planner', where), undefined)
  assert.equal(await agentInstructions('missing', where), undefined)
  assert.equal(await agentInstructions('../../etc/passwd', where), undefined)
})

test('parseAgent: no frontmatter is all instructions; a quoted model is read', () => {
  assert.deepEqual(parseAgent('Just do it.'), { instructions: 'Just do it.', model: undefined })
  assert.deepEqual(parseAgent('---\nmodel: "opus"\n---\nx'), { instructions: 'x', model: 'opus' })
})

test('slashToSkill: /name of a skill on this host becomes $name; a path or an unknown name stays', () => {
  const skills = ['create-spec', 'capturar']
  assert.equal(slashToSkill('/create-spec un brief', skills), '$create-spec un brief')
  assert.equal(slashToSkill('/capturar', skills), '$capturar')
  assert.equal(slashToSkill('/tmp/x falla', skills), '/tmp/x falla')
  assert.equal(slashToSkill('/review esto', skills), '/review esto')
  assert.equal(slashToSkill('mira /create-spec', skills), 'mira /create-spec')
})
