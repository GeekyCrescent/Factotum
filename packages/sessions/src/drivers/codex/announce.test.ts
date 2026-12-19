import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentInstructions, codexAnnounced, parseAgent, parseSkillsList, slashToSkill } from './announce.ts'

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

// --- Block I2: the names Codex itself gives (plugin skills carry their plugin) ---------------------------

/** The shape `skills/list` answered on codex-cli 0.177.4 (measured 2026-12-19), with synthetic paths. */
const SKILLS_LIST = {
  id: 2,
  result: {
    data: [
      {
        cwd: '/tmp/x',
        skills: [
          { name: 'superpowers:brainstorming', path: '/v/superpowers/skills/brainstorming/SKILL.md', scope: 'user', enabled: true, pluginId: null },
          { name: 'capturar', path: '/h/.claude/skills/capturar/SKILL.md', scope: 'user', enabled: true, pluginId: null },
          { name: 'skill-creator', path: '/h/.codex/skills/.system/skill-creator/SKILL.md', scope: 'system', enabled: true, pluginId: null },
          { name: 'turned-off', path: '/h/.codex/skills/turned-off/SKILL.md', scope: 'user', enabled: false, pluginId: null },
          { name: '../not a name', path: '/x', scope: 'user', enabled: true },
        ],
        errors: [],
      },
    ],
  },
}

test('parseSkillsList: the enabled skills by the name Codex invokes them with; an error or no data is a reason', () => {
  assert.deepEqual(parseSkillsList(SKILLS_LIST), { ok: true, skills: ['superpowers:brainstorming', 'capturar', 'skill-creator'] })
  assert.equal(parseSkillsList({ id: 2, error: { code: -32601, message: 'no such method' } }).ok, false)
  assert.equal(parseSkillsList({ id: 2, result: {} }).ok, false)
  assert.equal(parseSkillsList(null).ok, false)
})

test('codexAnnounced: Codex’s own list when it answers; the disk when it does not, with the reason (I2)', async () => {
  const where = await home()
  const asked = await codexAnnounced({ ...where, listed: async () => ({ ok: true, skills: ['superpowers:brainstorming'] }) })
  assert.deepEqual(asked, { skills: ['superpowers:brainstorming'], agents: ['code-reviewer'] })
  const fellBack = await codexAnnounced({ ...where, listed: async () => ({ ok: false, reason: 'no answer' }) })
  assert.deepEqual(fellBack, { skills: ['create-spec', 'capturar'], agents: ['code-reviewer'], fallback: 'no answer' })
})

test('slashToSkill (I2): /name of a plugin skill becomes $plugin:name; the exact name wins; two plugins with it stay as typed', () => {
  assert.equal(slashToSkill('/brainstorming una idea', ['superpowers:brainstorming']), '$superpowers:brainstorming una idea')
  assert.equal(slashToSkill('/superpowers:brainstorming', ['superpowers:brainstorming']), '$superpowers:brainstorming')
  assert.equal(slashToSkill('/brainstorming', ['brainstorming', 'superpowers:brainstorming']), '$brainstorming')
  assert.equal(slashToSkill('/review x', ['a:review', 'b:review']), '/review x')
})
