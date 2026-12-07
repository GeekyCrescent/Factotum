/**
 * What `GET /projects` carries (design D2). The client reads these same types: this file imports
 * nothing, so a `.ts` of the client may import it without pulling a `.tsx` into `node --test`.
 */

export type Area = 'trabajo' | 'uni' | 'personal'

/** A milestone: `- [x] 2026-11-28 text`. `date` is `null` when the line carries none (S10). */
export interface Done {
  readonly date: string | null
  readonly text: string
  readonly children: readonly string[]
}

/** An open step. `spec` is the phase of the spec it links to, already in words, or `null`. */
export interface Item {
  readonly text: string
  readonly spec: string | null
  readonly children: readonly string[]
}

/** `- [ ] Person — what #espera`. `person` is `null` when the line has no « — ». */
export interface Waiting {
  readonly person: string | null
  readonly what: string
  readonly spec: string | null
  readonly children: readonly string[]
}

/** A `#### <condition>` that is not «Hoja de ruta»: what cannot start until something happens. */
export interface Group {
  readonly label: string
  readonly items: readonly Item[]
}

export interface Front {
  readonly id: string
  readonly label: string
  /** In the hub's order, the oldest first. */
  readonly done: readonly Done[]
  /** The first open step of the front that is not waiting on anybody, or `null`. */
  readonly now: Item | null
  readonly waiting: readonly Waiting[]
  readonly groups: readonly Group[]
  /** The open steps after the NOW, and every line that does not follow the format (never dropped). */
  readonly next: readonly Item[]
  /** «Hoja de ruta», numbered. */
  readonly roadmap: readonly Item[]
  /** «Sin fecha: …» from the roadmap, without the prefix and without a number. */
  readonly undated: readonly Item[]
}

export interface Project {
  readonly slug: string
  readonly name: string
  readonly area: Area
  readonly domain: string | null
  /** `estado:` of the frontmatter, else the status block's date, else `null`. */
  readonly statusDate: string | null
  readonly retomo: string | null
  readonly blockedBy: string | null
  /** `false`: the hub has no «## Línea del tiempo» yet. */
  readonly formatted: boolean
  readonly fronts: readonly Front[]
  /** The hub inside the vault, without `.md`: what `obsidian://open` takes. */
  readonly file: string
  /** Why the hub could not be read whole, in words; `null` when it was. */
  readonly problem: string | null
}

export interface ProjectsView {
  readonly obsidianVault: string
  readonly projects: readonly Project[]
}
