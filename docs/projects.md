# Projects

The **Proyectos** tab shows where each of your projects stands, read straight from the project hubs of
an Obsidian vault. It is **read only**: Obsidian is the only place you edit, and factotum never writes a
byte to the vault.

It reads on every request — open the tab or come back to it and you see the hubs as they are on disk.
There is no cache and no file watcher.

## Switching it on

Each host reads its own vault, so the block goes in each host's `config.json`:

```json
{
  "modules": {
    "projects": {
      "enabled": true,
      "vault": "~/Obsidian/Personal",
      "projectsDir": "01-projects",
      "obsidianVault": "Personal"
    }
  }
}
```

| Key | Default | What it is |
|---|---|---|
| `vault` | none — required | The vault folder on **this** host, absolute or `~/…` |
| `projectsDir` | `01-projects` | One folder name inside the vault that holds one folder per project |
| `obsidianVault` | the vault folder's name | The vault's name in Obsidian on the device you open links from, for «Abrir en Obsidian» |

Without `vault`, or with a vault that has no `projectsDir`, the module is switched off with a reason that
names the key; the rest of the daemon runs as usual (ADR-0004). A `projectsDir` that starts with a dot
(`..`) is refused by the schema.

## What it reads

A project is `<projectsDir>/<name>/<name>.md` whose frontmatter has `type: project` and
`status: active`. A folder without that file, a hub without frontmatter, or a hub that is a link out of
the vault is not a project. From each hub it reads:

- the frontmatter: `title` (up to the first « — »), `domain` (`day-job` → Trabajo, `university` → Uni,
  anything else → Personal) and `estado:` (the date of the status block);
- the status block, `> [!info] Estado — <date>`, for «Dónde retomo» and «Bloqueado por»;
- the `## Línea del tiempo` section: fronts (`###`), milestones (`- [x] YYYY-MM-DD …`), the NOW (the
  first open step that is not `#espera`), waits (`Person — what #espera`), conditioned blocks
  (`#### <condition>`), the roadmap (`#### Hoja de ruta`, with `Sin fecha: …` apart);
- for a step that links to a spec folder (`[[specs/<spec>/…]]`), the spec's phase from its files:
  `en escritura`, `listo · 0/N`, `en curso · k/N`, `cerrado`, `cerrado · m sueltas`. Boxes that write
  or close the spec itself (`Z2. Escribir summary.md con /close-spec`) are not counted.

The format is defined in the author's vault (spec `2026-12-04-linea-del-tiempo`); this module follows it
and never changes it.

## What it never does

- Write to the vault, or anywhere outside what the kernel gives it.
- Read outside the vault: hubs, spec folders and `tasks.md` are resolved to their real paths and must
  stay inside.
- Fail the whole list because of one hub. A hub it cannot open, or one over 1 MiB, shows with its
  problem in words; a line that does not follow the format is shown as it is, never dropped.
- Invent a state: a hub with no status block and no timeline says «sin registrar».
