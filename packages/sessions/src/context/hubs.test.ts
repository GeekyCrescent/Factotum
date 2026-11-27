import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homeRelative, matchHub, readHubEntries, workDirOf, type HubEntry, type HubFs } from './hubs.ts'

// ---------------------------------------------------------------------------
// workDirOf: only the `work-dir:` key of the frontmatter, no YAML dependency
// ---------------------------------------------------------------------------

test('workDirOf reads the bare value', () => {
  assert.equal(workDirOf('---\ntitle: x\nwork-dir: ~/Ferro/BWR/Projects/Matilde\n---\n# body'), '~/Ferro/BWR/Projects/Matilde')
})

test('workDirOf strips double and single quotes', () => {
  assert.equal(workDirOf('---\nwork-dir: "~/A/B"\n---\n'), '~/A/B')
  assert.equal(workDirOf("---\nwork-dir: '/Users/u/A'\n---\n"), '/Users/u/A')
})

test('workDirOf reads CRLF frontmatter and trims trailing spaces', () => {
  assert.equal(workDirOf('---\r\nwork-dir: ~/A/B   \r\n---\r\n'), '~/A/B')
})

test('workDirOf is undefined without frontmatter, without the key, or with an empty value', () => {
  assert.equal(workDirOf('# just a note\nwork-dir: ~/A'), undefined)
  assert.equal(workDirOf('---\ntitle: x\n---\nwork-dir: ~/A'), undefined, 'the body does not count')
  assert.equal(workDirOf('---\nwork-dir:\n---\n'), undefined)
  assert.equal(workDirOf('---\nwork-dir: ""\n---\n'), undefined)
  assert.equal(workDirOf('---\ntitle: never closed\nwork-dir: ~/A\n'), undefined)
})

// ---------------------------------------------------------------------------
// homeRelative
// ---------------------------------------------------------------------------

test('homeRelative maps ~/, /Users/<u>/ and /home/<u>/ to the same tail (crit. 4)', () => {
  assert.equal(homeRelative('~/Ferro/BWR/Projects/Matilde', '/Users/ferro'), 'Ferro/BWR/Projects/Matilde')
  assert.equal(homeRelative('/Users/ferro/Ferro/BWR/Projects/Matilde', '/home/ferro'), 'Ferro/BWR/Projects/Matilde')
  assert.equal(homeRelative('/home/ferro/Ferro/BWR/Projects/Matilde', '/Users/ferro'), 'Ferro/BWR/Projects/Matilde')
})

test('homeRelative accepts the given home even when it is somewhere else', () => {
  assert.equal(homeRelative('/var/homes/ana/code/x', '/var/homes/ana'), 'code/x')
})

test('homeRelative drops trailing slashes', () => {
  assert.equal(homeRelative('~/A/B/', '/Users/u'), 'A/B')
  assert.equal(homeRelative('/Users/u/A/B//', '/Users/u'), 'A/B')
})

test('homeRelative is undefined for any other shape', () => {
  assert.equal(homeRelative('/opt/code/x', '/Users/u'), undefined)
  assert.equal(homeRelative('~ferro/x', '/Users/u'), undefined)
  assert.equal(homeRelative('relative/path', '/Users/u'), undefined)
  assert.equal(homeRelative('~/', '/Users/u'), undefined, 'the home itself is not a project')
  assert.equal(homeRelative('/Users/u', '/Users/u'), undefined)
  assert.equal(homeRelative('/Users/', '/Users/u'), undefined)
})

// ---------------------------------------------------------------------------
// matchHub: vault, then the path relative to the home, then a unique name
// ---------------------------------------------------------------------------

const VAULT_MAC = '/Users/ferro/Ferro/Obsidian/Personal'
const hub = (name: string, workDir: string): HubEntry => ({ hubPath: `${VAULT_MAC}/01-projects/${name}/${name}.md`, workDir })
const ENTRIES: readonly HubEntry[] = [
  hub('matilde-kizuna', '~/Ferro/BWR/Projects/Matilde'),
  hub('factotum', '/Users/ferro/Ferro/Personal/Factotum'),
  hub('jarvis', '/Users/ferro/Ferro/Personal/Jarvis'),
  hub('fondo-mexico', '~/Ferro/BWR/Projects/FondoMexico'),
]
const match = (cwd: string, home = '/Users/ferro', entries = ENTRIES, vaultRoot = VAULT_MAC) => matchHub({ cwd, home, vaultRoots: [vaultRoot], entries })

test('the same hub from the Mac and from omarchy, by the path relative to the home (crit. 4)', () => {
  const expected = { kind: 'hub', hubPath: `${VAULT_MAC}/01-projects/matilde-kizuna/matilde-kizuna.md` }
  assert.deepEqual(match('/Users/ferro/Ferro/BWR/Projects/Matilde'), expected)
  assert.deepEqual(match('/home/ferro/Ferro/BWR/Projects/Matilde', '/home/ferro', ENTRIES, '/home/ferro/Ferro/Obsidian'), expected)
})

test('an absolute Mac path in the hub is treated like ~/ (crit. 4)', () => {
  assert.deepEqual(match('/Users/ferro/Ferro/Personal/Jarvis'), { kind: 'hub', hubPath: `${VAULT_MAC}/01-projects/jarvis/jarvis.md` })
  assert.deepEqual(match('/home/ferro/Ferro/Personal/Jarvis/', '/home/ferro'), { kind: 'hub', hubPath: `${VAULT_MAC}/01-projects/jarvis/jarvis.md` })
})

test('a repo in another place on this host is found by its unique folder name, any case (crit. 5)', () => {
  // omarchy keeps Factotum at ~/Ferro/Factotum, not ~/Ferro/Personal/Factotum.
  assert.deepEqual(match('/home/ferro/Ferro/factotum', '/home/ferro'), { kind: 'hub', hubPath: `${VAULT_MAC}/01-projects/factotum/factotum.md` })
})

test('two hubs with the same path are ambiguous (crit. 5)', () => {
  const twice = [...ENTRIES, hub('matilde-old', '/Users/ferro/Ferro/BWR/Projects/Matilde/')]
  assert.deepEqual(match('/Users/ferro/Ferro/BWR/Projects/Matilde', '/Users/ferro', twice), { kind: 'none', reason: 'ambiguous' })
})

test('two hubs with the same folder name and no path match are ambiguous (crit. 5)', () => {
  const twice = [...ENTRIES, hub('factotum-fork', '~/Other/FACTOTUM')]
  assert.deepEqual(match('/home/ferro/Ferro/Factotum', '/home/ferro', twice), { kind: 'none', reason: 'ambiguous' })
})

test('a path match wins over name candidates', () => {
  const withNamesake = [...ENTRIES, hub('matilde-copy', '~/Elsewhere/Matilde')]
  assert.deepEqual(match('/Users/ferro/Ferro/BWR/Projects/Matilde', '/Users/ferro', withNamesake), {
    kind: 'hub',
    hubPath: `${VAULT_MAC}/01-projects/matilde-kizuna/matilde-kizuna.md`,
  })
})

test('a folder inside the vault is the vault, whatever the hubs say (crit. 7)', () => {
  assert.deepEqual(match(VAULT_MAC), { kind: 'vault' })
  assert.deepEqual(match(`${VAULT_MAC}/01-projects/factotum`), { kind: 'vault' })
  assert.deepEqual(match(`${VAULT_MAC}/`), { kind: 'vault' })
})

test('a sibling that only shares the prefix is not the vault', () => {
  assert.deepEqual(match(`${VAULT_MAC}-old`), { kind: 'none', reason: 'no-hub' })
})

test('no match at all is no-hub (crit. 7)', () => {
  assert.deepEqual(match('/tmp/cableado-a1'), { kind: 'none', reason: 'no-hub' })
  assert.deepEqual(match('/Users/ferro/Ferro/BWR/Projects/Unknown'), { kind: 'none', reason: 'no-hub' })
  assert.deepEqual(match('/Users/ferro/x', '/Users/ferro', []), { kind: 'none', reason: 'no-hub' })
})

test('a hub whose work-dir is neither ~/ nor a home path can still match by name', () => {
  const odd = [hub('odd', '/opt/code/Widget')]
  assert.deepEqual(match('/Users/ferro/src/widget', '/Users/ferro', odd), { kind: 'hub', hubPath: `${VAULT_MAC}/01-projects/odd/odd.md` })
})

// ---------------------------------------------------------------------------
// readHubEntries: `<projectsDir>/<x>/<x>.md`, with the I/O injected
// ---------------------------------------------------------------------------

interface FakeDir {
  readonly [name: string]: string | FakeDir
}

function fakeFs(tree: FakeDir, failures: { readonly list?: boolean; readonly read?: readonly string[] } = {}): HubFs {
  const at = (path: string): string | FakeDir | undefined => {
    const parts = path.split('/').filter((p) => p !== '')
    let node: string | FakeDir | undefined = tree
    for (const part of parts) {
      if (node === undefined || typeof node === 'string') return undefined
      node = node[part]
    }
    return node
  }
  return {
    readdir: async (path) => {
      if (failures.list === true) throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
      const node = at(path)
      if (node === undefined || typeof node === 'string') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return Object.entries(node).map(([name, child]) => ({ name, isDirectory: () => typeof child !== 'string' }))
    },
    readFile: async (path) => {
      if (failures.read?.includes(path) === true) throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
      const node = at(path)
      if (typeof node !== 'string') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return node
    },
  }
}

const TREE: FakeDir = {
  v: {
    '01-projects': {
      factotum: { 'factotum.md': '---\nwork-dir: /Users/ferro/Ferro/Personal/Factotum\n---\n', specs: {} },
      matilde: { 'matilde.md': '---\nwork-dir: "~/Ferro/BWR/Projects/Matilde"\n---\n' },
      'no-workdir': { 'no-workdir.md': '---\ntitle: x\n---\n' },
      'no-hub-file': { 'other.md': '---\nwork-dir: ~/X\n---\n' },
      'loose-note.md': '---\nwork-dir: ~/Loose\n---\n',
    },
  },
}

test('readHubEntries reads <x>/<x>.md with a work-dir, and skips the rest', async () => {
  const entries = await readHubEntries('/v/01-projects', fakeFs(TREE))
  assert.deepEqual(
    [...(entries ?? [])].sort((a, b) => a.hubPath.localeCompare(b.hubPath)),
    [
      { hubPath: '/v/01-projects/factotum/factotum.md', workDir: '/Users/ferro/Ferro/Personal/Factotum' },
      { hubPath: '/v/01-projects/matilde/matilde.md', workDir: '~/Ferro/BWR/Projects/Matilde' },
    ],
  )
})

test('readHubEntries accepts a trailing slash on the directory', async () => {
  const entries = await readHubEntries('/v/01-projects/', fakeFs(TREE))
  assert.equal(entries?.length, 2)
  assert.ok(entries?.every((e) => !e.hubPath.includes('//')))
})

test('a hub that cannot be read is skipped, the others still count', async () => {
  const entries = await readHubEntries('/v/01-projects', fakeFs(TREE, { read: ['/v/01-projects/matilde/matilde.md'] }))
  assert.deepEqual(entries?.map((e) => e.hubPath), ['/v/01-projects/factotum/factotum.md'])
})

test('a projects directory that cannot be listed is undefined, not an empty list (crit. 10)', async () => {
  assert.equal(await readHubEntries('/v/01-projects', fakeFs(TREE, { list: true })), undefined)
  assert.equal(await readHubEntries('/missing', fakeFs(TREE)), undefined)
})

test('an empty projects directory is an empty list', async () => {
  assert.deepEqual(await readHubEntries('/v/01-projects/factotum/specs', fakeFs(TREE)), [])
})

// ---------------------------------------------------------------------------
// From the review (tasks §M, G2)
// ---------------------------------------------------------------------------

test('a folder INSIDE a hub\'s work-dir finds that hub, the deepest one winning', () => {
  assert.deepEqual(match('/Users/ferro/Ferro/BWR/Projects/Matilde/packages/api'), {
    kind: 'hub',
    hubPath: `${VAULT_MAC}/01-projects/matilde-kizuna/matilde-kizuna.md`,
  })
  const nested = [...ENTRIES, hub('matilde-api', '~/Ferro/BWR/Projects/Matilde/packages/api')]
  assert.deepEqual(match('/Users/ferro/Ferro/BWR/Projects/Matilde/packages/api/src', '/Users/ferro', nested), {
    kind: 'hub',
    hubPath: `${VAULT_MAC}/01-projects/matilde-api/matilde-api.md`,
  })
})

test('the vault is recognised by any of its roots: the configured one and the resolved one', () => {
  const vault = matchHub({ cwd: '/private/vault/01-projects', home: '/Users/u', vaultRoots: ['/vault', '/private/vault'], entries: ENTRIES })
  assert.deepEqual(vault, { kind: 'vault' })
})

test('workDirOf survives a BOM, a closing fence with trailing spaces, and NFD text', () => {
  assert.equal(workDirOf('\uFEFF---\nwork-dir: ~/A\n---\n'), '~/A')
  assert.equal(workDirOf('---\nwork-dir: ~/A\n---   \n# x'), '~/A')
  assert.equal(workDirOf('---\nwork-dir: ~/Cami\u006F\u0301n\n---\n'), '~/Camión')
})

test('a name match compares NFC to NFC', () => {
  const entries = [hub('cancion', '~/Code/Canci\u00F3n')]
  assert.equal(matchHub({ cwd: '/Users/u/x/Cancio\u0301n', home: '/Users/u', vaultRoots: ['/v'], entries }).kind, 'hub')
})
